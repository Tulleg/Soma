#!/usr/bin/env python3
"""Offline Vector Exercise Animation Generator (Phase 0 / P4.4).

Reads `pipeline/yoga_knowledge_base.json` and generates one compact, strictly
validated 2D keyframe JSON file per `exercise_id` under
`apps/mobile/assets/animations/<exercise_id>.json`, plus a statically-typed
Expo/Metro manifest at `apps/mobile/assets/animations/animationManifest.ts`.

Each animation JSON defines 2–4 calm movement phases (`keyframes`) with
normalized 2D anatomical landmarks in `[0.0, 1.0]`:
- `head`, `neck`, `chest`, `pelvis`
- `left_shoulder`, `right_shoulder`, `left_elbow`, `right_elbow`, `left_hand`, `right_hand`
- `left_knee`, `right_knee`, `left_foot`, `right_foot`

Plus optional focus overlays rendered in `accent-warm`:
- `breathing_diaphragm` (Pranayama / diaphragm breathing)
- `pelvic_floor_contract` (Bandha / pelvic floor activation)
- `pelvic_floor_relax` (Reverse Kegels / pelvic floor release)

Providers:
- `--provider heuristic` (default): deterministic offline generator matching
  `exercise_id` and `category` to anatomically plausible posture archetypes.
- `--provider cli`: invokes a local AI CLI (configurable via `--cli-cmd` or
  `YOGA_LLM_CLI`, supporting `{prompt}` / `{prompt_file}` / stdin) to generate
  custom keyframes, validated strictly before writing.

Idempotent: existing valid JSON files are skipped unless `--force` is passed.
"""

from __future__ import annotations

import argparse
import copy
import json
import math
import os
import re
import shlex
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

try:
    from pipeline.validate_kb import ALLOWED_CATEGORIES, find_esoteric_terms
except ImportError:
    from validate_kb import ALLOWED_CATEGORIES, find_esoteric_terms

# ---------------------------------------------------------------------------
# Constants & Schema Definitions
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_KB_PATH = REPO_ROOT / "pipeline" / "yoga_knowledge_base.json"
DEFAULT_ANIMATIONS_DIR = REPO_ROOT / "apps" / "mobile" / "assets" / "animations"
DEFAULT_CLI_CMD = "claude -p"

ANIMATION_SCHEMA_VERSION = "1.0.0"
VALID_PROVIDERS: tuple[str, ...] = ("heuristic", "cli")
VALID_ASSET_KEY_RE = re.compile(r"^[a-z0-9]+(?:_[a-z0-9]+)*$")
JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL | re.IGNORECASE)

REQUIRED_JOINTS: tuple[str, ...] = (
    "head",
    "neck",
    "chest",
    "pelvis",
    "left_shoulder",
    "right_shoulder",
    "left_elbow",
    "right_elbow",
    "left_hand",
    "right_hand",
    "left_knee",
    "right_knee",
    "left_foot",
    "right_foot",
)

ALLOWED_FOCUS_OVERLAYS: frozenset[str] = frozenset(
    {
        "breathing_diaphragm",
        "pelvic_floor_contract",
        "pelvic_floor_relax",
    }
)

MIN_KEYFRAMES = 2
MAX_KEYFRAMES = 4
MIN_LOOP_DURATION_MS = 2000
MAX_LOOP_DURATION_MS = 12000


@dataclass
class AnimationGenerationSummary:
    """Diagnostics for a vector exercise animation generation run."""

    generated: int = 0
    skipped: int = 0
    total_exercises: int = 0
    manifest_path: Path | None = None
    generated_files: list[Path] = field(default_factory=list)
    skipped_files: list[Path] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Coordinate & Keyframe Helpers
# ---------------------------------------------------------------------------


def _clamp01(value: float) -> float:
    return round(max(0.0, min(1.0, float(value))), 3)


def _pose(
    *,
    head: tuple[float, float],
    neck: tuple[float, float],
    chest: tuple[float, float],
    pelvis: tuple[float, float],
    left_shoulder: tuple[float, float],
    right_shoulder: tuple[float, float],
    left_elbow: tuple[float, float],
    right_elbow: tuple[float, float],
    left_hand: tuple[float, float],
    right_hand: tuple[float, float],
    left_knee: tuple[float, float],
    right_knee: tuple[float, float],
    left_foot: tuple[float, float],
    right_foot: tuple[float, float],
) -> dict[str, list[float]]:
    raw = {
        "head": head,
        "neck": neck,
        "chest": chest,
        "pelvis": pelvis,
        "left_shoulder": left_shoulder,
        "right_shoulder": right_shoulder,
        "left_elbow": left_elbow,
        "right_elbow": right_elbow,
        "left_hand": left_hand,
        "right_hand": right_hand,
        "left_knee": left_knee,
        "right_knee": right_knee,
        "left_foot": left_foot,
        "right_foot": right_foot,
    }
    return {k: [_clamp01(v[0]), _clamp01(v[1])] for k, v in raw.items()}


def _shift_pose(
    base: Mapping[str, Sequence[float]],
    offsets: Mapping[str, tuple[float, float]],
) -> dict[str, list[float]]:
    result: dict[str, list[float]] = {}
    for joint in REQUIRED_JOINTS:
        bx, by = base[joint][0], base[joint][1]
        dx, dy = offsets.get(joint, (0.0, 0.0))
        result[joint] = [_clamp01(bx + dx), _clamp01(by + dy)]
    return result


def _kf(
    label: str,
    joints: dict[str, list[float]],
    *,
    focus_overlay: str | None = None,
    focus_intensity: float = 0.0,
) -> dict[str, Any]:
    return {
        "label": label,
        "focus_overlay": focus_overlay,
        "focus_intensity": _clamp01(focus_intensity),
        "joints": copy.deepcopy(joints),
    }


# ---------------------------------------------------------------------------
# Base Anatomical Posture Library (Normalized 2D Coordinates 0..1)
# ---------------------------------------------------------------------------

# 1) Upright cross-legged seated pose (front view) — Pranayama & Bandha
POSE_SEATED_CROSS = _pose(
    head=(0.50, 0.21),
    neck=(0.50, 0.30),
    chest=(0.50, 0.43),
    pelvis=(0.50, 0.63),
    left_shoulder=(0.39, 0.34),
    right_shoulder=(0.61, 0.34),
    left_elbow=(0.33, 0.49),
    right_elbow=(0.67, 0.49),
    left_hand=(0.34, 0.62),
    right_hand=(0.66, 0.62),
    left_knee=(0.32, 0.72),
    right_knee=(0.68, 0.72),
    left_foot=(0.56, 0.76),
    right_foot=(0.44, 0.76),
)

# 2) Seated on chair (front view) — Office Yoga & Chair mobility
POSE_SEATED_CHAIR = _pose(
    head=(0.50, 0.18),
    neck=(0.50, 0.27),
    chest=(0.50, 0.40),
    pelvis=(0.50, 0.56),
    left_shoulder=(0.40, 0.31),
    right_shoulder=(0.60, 0.31),
    left_elbow=(0.35, 0.46),
    right_elbow=(0.65, 0.46),
    left_hand=(0.38, 0.56),
    right_hand=(0.62, 0.56),
    left_knee=(0.39, 0.64),
    right_knee=(0.61, 0.64),
    left_foot=(0.39, 0.84),
    right_foot=(0.61, 0.84),
)

# 3) Standing upright (Tadasana, front view)
POSE_STANDING = _pose(
    head=(0.50, 0.14),
    neck=(0.50, 0.22),
    chest=(0.50, 0.34),
    pelvis=(0.50, 0.50),
    left_shoulder=(0.41, 0.25),
    right_shoulder=(0.59, 0.25),
    left_elbow=(0.37, 0.39),
    right_elbow=(0.63, 0.39),
    left_hand=(0.36, 0.52),
    right_hand=(0.64, 0.52),
    left_knee=(0.45, 0.68),
    right_knee=(0.55, 0.68),
    left_foot=(0.44, 0.86),
    right_foot=(0.56, 0.86),
)

# 4) Supine flat (Shavasana, side view, head left -> feet right)
POSE_SUPINE_FLAT = _pose(
    head=(0.16, 0.74),
    neck=(0.23, 0.77),
    chest=(0.35, 0.76),
    pelvis=(0.50, 0.77),
    left_shoulder=(0.27, 0.76),
    right_shoulder=(0.29, 0.79),
    left_elbow=(0.39, 0.80),
    right_elbow=(0.41, 0.82),
    left_hand=(0.51, 0.81),
    right_hand=(0.53, 0.83),
    left_knee=(0.68, 0.77),
    right_knee=(0.70, 0.79),
    left_foot=(0.86, 0.78),
    right_foot=(0.88, 0.80),
)

# 5) Supine with bent knees (Hook-lying, side view)
POSE_SUPINE_BENT = _pose(
    head=(0.17, 0.74),
    neck=(0.24, 0.77),
    chest=(0.36, 0.76),
    pelvis=(0.51, 0.77),
    left_shoulder=(0.28, 0.76),
    right_shoulder=(0.30, 0.79),
    left_elbow=(0.40, 0.80),
    right_elbow=(0.42, 0.82),
    left_hand=(0.52, 0.80),
    right_hand=(0.54, 0.82),
    left_knee=(0.67, 0.57),
    right_knee=(0.70, 0.59),
    left_foot=(0.75, 0.80),
    right_foot=(0.78, 0.80),
)

# 6) Tabletop / All-fours (side view, head left -> hips right)
POSE_TABLETOP = _pose(
    head=(0.22, 0.44),
    neck=(0.30, 0.47),
    chest=(0.42, 0.49),
    pelvis=(0.60, 0.49),
    left_shoulder=(0.34, 0.49),
    right_shoulder=(0.36, 0.51),
    left_elbow=(0.34, 0.65),
    right_elbow=(0.36, 0.66),
    left_hand=(0.34, 0.80),
    right_hand=(0.36, 0.81),
    left_knee=(0.62, 0.79),
    right_knee=(0.65, 0.80),
    left_foot=(0.78, 0.80),
    right_foot=(0.80, 0.81),
)

# 7) Prone on mat (side view, head left -> feet right)
POSE_PRONE = _pose(
    head=(0.20, 0.74),
    neck=(0.27, 0.77),
    chest=(0.37, 0.78),
    pelvis=(0.53, 0.79),
    left_shoulder=(0.30, 0.77),
    right_shoulder=(0.32, 0.79),
    left_elbow=(0.36, 0.73),
    right_elbow=(0.38, 0.75),
    left_hand=(0.28, 0.80),
    right_hand=(0.30, 0.81),
    left_knee=(0.70, 0.80),
    right_knee=(0.72, 0.81),
    left_foot=(0.86, 0.81),
    right_foot=(0.88, 0.82),
)


# ---------------------------------------------------------------------------
# Heuristic Archetype Builders (Deterministic Offline Coverage for all 100+)
# ---------------------------------------------------------------------------


def _build_pranayama_seated(exercise_id: str) -> tuple[list[dict[str, Any]], str, int]:
    """Calm seated breath expansion loop (with special hand cues for Nadi Shodhana / Bhramari)."""
    inhale = _shift_pose(
        POSE_SEATED_CROSS,
        {
            "head": (0.0, -0.02),
            "neck": (0.0, -0.015),
            "chest": (0.0, -0.02),
            "left_shoulder": (-0.015, -0.015),
            "right_shoulder": (0.015, -0.015),
        },
    )
    exhale = _shift_pose(
        POSE_SEATED_CROSS,
        {
            "chest": (0.0, 0.01),
            "left_shoulder": (0.005, 0.01),
            "right_shoulder": (-0.005, 0.01),
        },
    )

    if "nadi_shodhana" in exercise_id:
        hand_nose_in = _shift_pose(
            inhale,
            {
                "right_elbow": (-0.08, -0.09),
                "right_hand": (-0.14, -0.39),
            },
        )
        hand_nose_ex = _shift_pose(
            exhale,
            {
                "right_elbow": (-0.07, -0.08),
                "right_hand": (-0.13, -0.38),
            },
        )
        return (
            [
                _kf("Ausgangsposition", POSE_SEATED_CROSS, focus_overlay="breathing_diaphragm", focus_intensity=0.25),
                _kf("Links einatmen", hand_nose_in, focus_overlay="breathing_diaphragm", focus_intensity=0.95),
                _kf("Rechts ausatmen", hand_nose_ex, focus_overlay="breathing_diaphragm", focus_intensity=0.35),
            ],
            "breathing_diaphragm",
            5600,
        )

    if "bhramari" in exercise_id:
        ears_in = _shift_pose(
            inhale,
            {
                "left_elbow": (-0.05, -0.14),
                "right_elbow": (0.05, -0.14),
                "left_hand": (0.09, -0.40),
                "right_hand": (-0.09, -0.40),
            },
        )
        ears_hum = _shift_pose(
            exhale,
            {
                "left_elbow": (-0.04, -0.13),
                "right_elbow": (0.04, -0.13),
                "left_hand": (0.09, -0.39),
                "right_hand": (-0.09, -0.39),
            },
        )
        return (
            [
                _kf("Aufrichtung", POSE_SEATED_CROSS, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
                _kf("Ruhig einatmen", ears_in, focus_overlay="breathing_diaphragm", focus_intensity=0.95),
                _kf("Summend ausatmen", ears_hum, focus_overlay="breathing_diaphragm", focus_intensity=0.4),
            ],
            "breathing_diaphragm",
            5400,
        )

    if "kapalabhati" in exercise_id:
        pulse = _shift_pose(
            POSE_SEATED_CROSS,
            {
                "chest": (0.0, 0.02),
                "pelvis": (0.0, -0.01),
            },
        )
        return (
            [
                _kf("Passives Einatmen", inhale, focus_overlay="breathing_diaphragm", focus_intensity=0.8),
                _kf("Aktiver Ausatem-Impuls", pulse, focus_overlay="breathing_diaphragm", focus_intensity=0.35),
                _kf("Bauchdecke lösen", POSE_SEATED_CROSS, focus_overlay="breathing_diaphragm", focus_intensity=0.55),
            ],
            "breathing_diaphragm",
            3600,
        )

    if "liegend" in exercise_id:
        supine_in = _shift_pose(
            POSE_SUPINE_BENT,
            {
                "chest": (0.0, -0.03),
                "pelvis": (0.0, -0.01),
            },
        )
        supine_ex = _shift_pose(
            POSE_SUPINE_BENT,
            {
                "chest": (0.0, 0.015),
                "pelvis": (0.0, 0.01),
            },
        )
        return (
            [
                _kf("Rückenlage", POSE_SUPINE_BENT, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
                _kf("Ruhig einatmen", supine_in, focus_overlay="breathing_diaphragm", focus_intensity=0.9),
                _kf("Langes Ausatmen", supine_ex, focus_overlay="pelvic_floor_relax", focus_intensity=0.75),
            ],
            "breathing_diaphragm",
            6000,
        )

    return (
        [
            _kf("Ausgangsposition", POSE_SEATED_CROSS, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
            _kf("Zwerchfell-Einatmung", inhale, focus_overlay="breathing_diaphragm", focus_intensity=0.95),
            _kf("Ruhige Ausatmung", exhale, focus_overlay="breathing_diaphragm", focus_intensity=0.25),
        ],
        "breathing_diaphragm",
        5400,
    )


def _build_bandha(exercise_id: str) -> tuple[list[dict[str, Any]], str, int]:
    """Pelvic floor & core lock animations with explicit contract/relax overlays."""
    engaged = _shift_pose(
        POSE_SEATED_CROSS,
        {
            "head": (0.0, -0.015),
            "neck": (0.0, -0.01),
            "chest": (0.0, -0.015),
            "pelvis": (0.0, -0.025),
        },
    )
    released = _shift_pose(
        POSE_SEATED_CROSS,
        {
            "chest": (0.0, 0.01),
            "pelvis": (0.0, 0.015),
            "left_knee": (-0.015, 0.01),
            "right_knee": (0.015, 0.01),
        },
    )

    if "reverse_kegel" in exercise_id:
        return (
            [
                _kf("Ruhiger Sitz", POSE_SEATED_CROSS, focus_overlay="pelvic_floor_relax", focus_intensity=0.3),
                _kf("Beckenboden weiten", released, focus_overlay="pelvic_floor_relax", focus_intensity=0.95),
                _kf("Spannungsfrei ruhen", POSE_SEATED_CROSS, focus_overlay="pelvic_floor_relax", focus_intensity=0.45),
            ],
            "pelvic_floor_relax",
            5600,
        )

    if "uddiyana" in exercise_id:
        hollow = _shift_pose(
            POSE_SEATED_CROSS,
            {
                "head": (0.0, 0.03),
                "neck": (0.0, 0.02),
                "chest": (0.0, -0.025),
                "pelvis": (0.0, -0.015),
                "left_shoulder": (0.0, -0.02),
                "right_shoulder": (0.0, -0.02),
            },
        )
        return (
            [
                _kf("Ausgangsposition", POSE_SEATED_CROSS, focus_overlay="breathing_diaphragm", focus_intensity=0.25),
                _kf("Bauchdecke einziehen", hollow, focus_overlay="breathing_diaphragm", focus_intensity=0.95),
                _kf("Sanft lösen", released, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
            ],
            "breathing_diaphragm",
            5600,
        )

    if "synergie" in exercise_id or "atem_kopplung" in exercise_id:
        return (
            [
                _kf("Einatmen & weiten", released, focus_overlay="pelvic_floor_relax", focus_intensity=0.85),
                _kf("Ausatmen & anheben", engaged, focus_overlay="pelvic_floor_contract", focus_intensity=0.95),
                _kf("Vollständig lösen", POSE_SEATED_CROSS, focus_overlay="pelvic_floor_relax", focus_intensity=0.5),
            ],
            "pelvic_floor_contract",
            5800,
        )

    if "ashwini" in exercise_id or "intervall" in exercise_id:
        return (
            [
                _kf("Neutraler Sitz", POSE_SEATED_CROSS, focus_overlay="pelvic_floor_relax", focus_intensity=0.25),
                _kf("Kurze Kontraktion", engaged, focus_overlay="pelvic_floor_contract", focus_intensity=0.95),
                _kf("Bewusstes Loslassen", released, focus_overlay="pelvic_floor_relax", focus_intensity=0.85),
            ],
            "pelvic_floor_contract",
            4400,
        )

    return (
        [
            _kf("Ausgangsposition", POSE_SEATED_CROSS, focus_overlay="pelvic_floor_relax", focus_intensity=0.25),
            _kf("Beckenboden aktivieren", engaged, focus_overlay="pelvic_floor_contract", focus_intensity=0.95),
            _kf("Bewusst entspannen", released, focus_overlay="pelvic_floor_relax", focus_intensity=0.8),
        ],
        "pelvic_floor_contract",
        5200,
    )


def _build_asana_or_warmup(exercise_id: str, category: str) -> tuple[list[dict[str, Any]], str | None, int]:
    """Anatomically tailored heuristic poses for every asana, warmup, and relaxation."""
    eid = exercise_id.lower()

    # --- Specific iconic asanas ---
    if "malasana" in eid:
        squat = _pose(
            head=(0.50, 0.34),
            neck=(0.50, 0.42),
            chest=(0.50, 0.53),
            pelvis=(0.50, 0.69),
            left_shoulder=(0.41, 0.45),
            right_shoulder=(0.59, 0.45),
            left_elbow=(0.38, 0.59),
            right_elbow=(0.62, 0.59),
            left_hand=(0.48, 0.54),
            right_hand=(0.52, 0.54),
            left_knee=(0.32, 0.62),
            right_knee=(0.68, 0.62),
            left_foot=(0.36, 0.85),
            right_foot=(0.64, 0.85),
        )
        squat_deep = _shift_pose(
            squat,
            {
                "head": (0.0, 0.025),
                "neck": (0.0, 0.025),
                "chest": (0.0, 0.025),
                "pelvis": (0.0, 0.035),
                "left_knee": (-0.02, 0.015),
                "right_knee": (0.02, 0.015),
            },
        )
        return (
            [
                _kf("Stand vorbereiten", POSE_STANDING, focus_overlay="pelvic_floor_relax", focus_intensity=0.2),
                _kf("Tiefe Hocke", squat, focus_overlay="pelvic_floor_relax", focus_intensity=0.7),
                _kf("Beckenraum weiten", squat_deep, focus_overlay="pelvic_floor_relax", focus_intensity=0.95),
            ],
            "pelvic_floor_relax",
            5200,
        )

    if "setu_bandhasana" in eid:
        bridge = _pose(
            head=(0.17, 0.75),
            neck=(0.24, 0.76),
            chest=(0.36, 0.66),
            pelvis=(0.52, 0.54),
            left_shoulder=(0.28, 0.76),
            right_shoulder=(0.30, 0.78),
            left_elbow=(0.40, 0.79),
            right_elbow=(0.42, 0.81),
            left_hand=(0.53, 0.80),
            right_hand=(0.55, 0.81),
            left_knee=(0.69, 0.54),
            right_knee=(0.72, 0.56),
            left_foot=(0.75, 0.80),
            right_foot=(0.78, 0.80),
        )
        return (
            [
                _kf("Rückenlage", POSE_SUPINE_BENT, focus_overlay="pelvic_floor_relax", focus_intensity=0.25),
                _kf("Becken heben", bridge, focus_overlay="pelvic_floor_contract", focus_intensity=0.9),
                _kf("Wirbelweise senken", POSE_SUPINE_BENT, focus_overlay="pelvic_floor_relax", focus_intensity=0.5),
            ],
            "pelvic_floor_contract",
            5000,
        )

    if "supta_baddha_konasana" in eid:
        butterfly_start = _pose(
            head=(0.50, 0.17),
            neck=(0.50, 0.25),
            chest=(0.50, 0.38),
            pelvis=(0.50, 0.54),
            left_shoulder=(0.39, 0.29),
            right_shoulder=(0.61, 0.29),
            left_elbow=(0.30, 0.42),
            right_elbow=(0.70, 0.42),
            left_hand=(0.28, 0.56),
            right_hand=(0.72, 0.56),
            left_knee=(0.39, 0.67),
            right_knee=(0.61, 0.67),
            left_foot=(0.48, 0.82),
            right_foot=(0.52, 0.82),
        )
        butterfly_open = _shift_pose(
            butterfly_start,
            {
                "left_knee": (-0.09, 0.02),
                "right_knee": (0.09, 0.02),
                "left_hand": (-0.03, 0.01),
                "right_hand": (0.03, 0.01),
            },
        )
        return (
            [
                _kf("Rückenlage (Draufsicht)", butterfly_start, focus_overlay="pelvic_floor_relax", focus_intensity=0.3),
                _kf("Knie sinken öffnen", butterfly_open, focus_overlay="pelvic_floor_relax", focus_intensity=0.95),
                _kf("Ruhig halten", butterfly_open, focus_overlay="pelvic_floor_relax", focus_intensity=0.75),
            ],
            "pelvic_floor_relax",
            5600,
        )

    if "ananda_balasana" in eid:
        happy_baby = _pose(
            head=(0.17, 0.74),
            neck=(0.24, 0.77),
            chest=(0.37, 0.76),
            pelvis=(0.54, 0.76),
            left_shoulder=(0.29, 0.76),
            right_shoulder=(0.31, 0.78),
            left_elbow=(0.43, 0.64),
            right_elbow=(0.46, 0.66),
            left_hand=(0.55, 0.45),
            right_hand=(0.59, 0.47),
            left_knee=(0.51, 0.58),
            right_knee=(0.56, 0.61),
            left_foot=(0.55, 0.43),
            right_foot=(0.60, 0.45),
        )
        happy_baby_deep = _shift_pose(
            happy_baby,
            {
                "left_knee": (-0.03, 0.04),
                "right_knee": (-0.03, 0.04),
                "left_hand": (-0.02, 0.03),
                "right_hand": (-0.02, 0.03),
                "left_foot": (-0.02, 0.03),
                "right_foot": (-0.02, 0.03),
            },
        )
        return (
            [
                _kf("Ausgangsposition", POSE_SUPINE_BENT, focus_overlay="pelvic_floor_relax", focus_intensity=0.25),
                _kf("Füße greifen", happy_baby, focus_overlay="pelvic_floor_relax", focus_intensity=0.75),
                _kf("Knie sanft ziehen", happy_baby_deep, focus_overlay="pelvic_floor_relax", focus_intensity=0.95),
            ],
            "pelvic_floor_relax",
            5400,
        )

    if "apanasana" in eid or "pavanamuktasana" in eid or "rueckendehnung_gekreuzte_beine" in eid:
        single_leg = "einbeinig" in eid
        hug = _pose(
            head=(0.17, 0.74),
            neck=(0.24, 0.77),
            chest=(0.36, 0.76),
            pelvis=(0.52, 0.76),
            left_shoulder=(0.28, 0.76),
            right_shoulder=(0.30, 0.78),
            left_elbow=(0.38, 0.67),
            right_elbow=(0.40, 0.69),
            left_hand=(0.46, 0.56),
            right_hand=(0.48, 0.58),
            left_knee=(0.47, 0.55),
            right_knee=(0.70, 0.78) if single_leg else (0.50, 0.57),
            left_foot=(0.58, 0.62),
            right_foot=(0.86, 0.79) if single_leg else (0.61, 0.64),
        )
        return (
            [
                _kf("Rückenlage", POSE_SUPINE_FLAT if single_leg else POSE_SUPINE_BENT, focus_overlay="pelvic_floor_relax", focus_intensity=0.25),
                _kf("Knie zur Brust", hug, focus_overlay="pelvic_floor_relax", focus_intensity=0.85),
                _kf("Sanft lösen", POSE_SUPINE_BENT, focus_overlay="pelvic_floor_relax", focus_intensity=0.4),
            ],
            "pelvic_floor_relax",
            5000,
        )

    if "krokodilsdrehung" in eid:
        twist = _shift_pose(
            POSE_SUPINE_BENT,
            {
                "left_hand": (-0.22, -0.05),
                "right_hand": (-0.20, -0.07),
                "left_knee": (0.04, 0.14),
                "right_knee": (0.06, 0.16),
                "pelvis": (0.01, -0.02),
            },
        )
        return (
            [
                _kf("Rückenlage", POSE_SUPINE_BENT, focus_overlay=None, focus_intensity=0.0),
                _kf("Sanfte Drehung", twist, focus_overlay="breathing_diaphragm", focus_intensity=0.65),
                _kf("Zurück zur Mitte", POSE_SUPINE_BENT, focus_overlay=None, focus_intensity=0.0),
            ],
            "breathing_diaphragm",
            5400,
        )

    if "beinheben" in eid:
        legs_up = _pose(
            head=(0.17, 0.74),
            neck=(0.24, 0.77),
            chest=(0.36, 0.76),
            pelvis=(0.52, 0.77),
            left_shoulder=(0.28, 0.76),
            right_shoulder=(0.30, 0.78),
            left_elbow=(0.40, 0.80),
            right_elbow=(0.42, 0.82),
            left_hand=(0.53, 0.81),
            right_hand=(0.55, 0.82),
            left_knee=(0.53, 0.56),
            right_knee=(0.56, 0.57),
            left_foot=(0.53, 0.34),
            right_foot=(0.56, 0.35),
        )
        return (
            [
                _kf("Rückenlage", POSE_SUPINE_FLAT),
                _kf("Beine kontrolliert heben", legs_up),
                _kf("Langsam absenken", POSE_SUPINE_FLAT),
            ],
            None,
            4800,
        )

    if "beckenkippung" in eid:
        tilt_up = _shift_pose(POSE_SUPINE_BENT, {"pelvis": (-0.01, -0.05), "chest": (0.0, -0.02)})
        tilt_down = _shift_pose(POSE_SUPINE_BENT, {"pelvis": (0.01, 0.02)})
        return (
            [
                _kf("Neutrales Becken", POSE_SUPINE_BENT, focus_overlay="pelvic_floor_relax", focus_intensity=0.3),
                _kf("Becken kippen & rollen", tilt_up, focus_overlay="pelvic_floor_contract", focus_intensity=0.8),
                _kf("Lendenwirbelsäule lösen", tilt_down, focus_overlay="pelvic_floor_relax", focus_intensity=0.6),
            ],
            "pelvic_floor_contract",
            5000,
        )

    if "unterstuetzter_fisch" in eid:
        fish = _shift_pose(
            POSE_SUPINE_FLAT,
            {
                "head": (-0.01, 0.04),
                "neck": (0.0, -0.02),
                "chest": (0.0, -0.09),
                "left_shoulder": (0.0, -0.02),
                "right_shoulder": (0.0, -0.02),
            },
        )
        return (
            [
                _kf("Rückenlage", POSE_SUPINE_FLAT, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
                _kf("Brustkorb öffnen", fish, focus_overlay="breathing_diaphragm", focus_intensity=0.9),
                _kf("Ruhig atmen", fish, focus_overlay="breathing_diaphragm", focus_intensity=0.6),
            ],
            "breathing_diaphragm",
            5600,
        )

    if "schulterstand" in eid:
        stand = _pose(
            head=(0.25, 0.78),
            neck=(0.33, 0.77),
            chest=(0.42, 0.67),
            pelvis=(0.48, 0.53),
            left_shoulder=(0.35, 0.76),
            right_shoulder=(0.37, 0.78),
            left_elbow=(0.44, 0.77),
            right_elbow=(0.46, 0.79),
            left_hand=(0.47, 0.58),
            right_hand=(0.49, 0.59),
            left_knee=(0.50, 0.35),
            right_knee=(0.53, 0.36),
            left_foot=(0.52, 0.16),
            right_foot=(0.55, 0.17),
        )
        return (
            [
                _kf("Rückenlage", POSE_SUPINE_BENT),
                _kf("Beine senkrecht anheben", stand),
                _kf("Kontrolliert abrollen", POSE_SUPINE_BENT),
            ],
            None,
            5600,
        )

    if "konstruktive_ruheposition" in eid:
        rest_9090 = _pose(
            head=(0.16, 0.75),
            neck=(0.23, 0.78),
            chest=(0.35, 0.77),
            pelvis=(0.50, 0.78),
            left_shoulder=(0.27, 0.77),
            right_shoulder=(0.29, 0.79),
            left_elbow=(0.38, 0.80),
            right_elbow=(0.40, 0.82),
            left_hand=(0.49, 0.81),
            right_hand=(0.51, 0.83),
            left_knee=(0.56, 0.55),
            right_knee=(0.59, 0.57),
            left_foot=(0.79, 0.56),
            right_foot=(0.82, 0.58),
        )
        rest_inhale = _shift_pose(rest_9090, {"chest": (0.0, -0.025)})
        return (
            [
                _kf("90/90-Lagerung", rest_9090, focus_overlay="pelvic_floor_relax", focus_intensity=0.45),
                _kf("Tief einatmen", rest_inhale, focus_overlay="breathing_diaphragm", focus_intensity=0.85),
                _kf("Becken lösen", rest_9090, focus_overlay="pelvic_floor_relax", focus_intensity=0.9),
            ],
            "pelvic_floor_relax",
            6000,
        )

    if "bhujangasana" in eid:
        cobra = _pose(
            head=(0.23, 0.44),
            neck=(0.28, 0.52),
            chest=(0.36, 0.61),
            pelvis=(0.53, 0.78),
            left_shoulder=(0.31, 0.56),
            right_shoulder=(0.34, 0.58),
            left_elbow=(0.35, 0.70),
            right_elbow=(0.38, 0.72),
            left_hand=(0.32, 0.80),
            right_hand=(0.35, 0.81),
            left_knee=(0.70, 0.80),
            right_knee=(0.72, 0.81),
            left_foot=(0.86, 0.81),
            right_foot=(0.88, 0.82),
        )
        return (
            [
                _kf("Bauchlage", POSE_PRONE),
                _kf("Brustkorb anheben", cobra, focus_overlay="breathing_diaphragm", focus_intensity=0.7),
                _kf("Sanft absenken", POSE_PRONE),
            ],
            "breathing_diaphragm",
            5000,
        )

    if "eka_pada_adho_mukha_svanasana" in eid:
        downdog = _pose(
            head=(0.32, 0.56),
            neck=(0.36, 0.51),
            chest=(0.43, 0.43),
            pelvis=(0.53, 0.30),
            left_shoulder=(0.38, 0.50),
            right_shoulder=(0.40, 0.52),
            left_elbow=(0.29, 0.65),
            right_elbow=(0.31, 0.66),
            left_hand=(0.20, 0.80),
            right_hand=(0.22, 0.81),
            left_knee=(0.66, 0.55),
            right_knee=(0.69, 0.56),
            left_foot=(0.78, 0.80),
            right_foot=(0.81, 0.81),
        )
        three_leg = _shift_pose(
            downdog,
            {
                "right_knee": (0.04, -0.33),
                "right_foot": (0.08, -0.66),
            },
        )
        return (
            [
                _kf("Herabschauender Hund", downdog),
                _kf("Bein nach oben strecken", three_leg),
                _kf("Kontrolliert absetzen", downdog),
            ],
            None,
            4800,
        )

    if "adho_mukha_svanasana" in eid:
        downdog = _pose(
            head=(0.32, 0.56),
            neck=(0.36, 0.51),
            chest=(0.43, 0.43),
            pelvis=(0.53, 0.30),
            left_shoulder=(0.38, 0.50),
            right_shoulder=(0.40, 0.52),
            left_elbow=(0.29, 0.65),
            right_elbow=(0.31, 0.66),
            left_hand=(0.20, 0.80),
            right_hand=(0.22, 0.81),
            left_knee=(0.66, 0.55),
            right_knee=(0.69, 0.56),
            left_foot=(0.78, 0.80),
            right_foot=(0.81, 0.81),
        )
        return (
            [
                _kf("Vierfüßlerstand", POSE_TABLETOP),
                _kf("Becken nach oben schieben", downdog),
                _kf("Rücken strecken", _shift_pose(downdog, {"pelvis": (0.01, -0.02)})),
            ],
            None,
            5000,
        )

    if "katze_kuh" in eid:
        cow = _shift_pose(
            POSE_TABLETOP,
            {
                "head": (-0.01, -0.05),
                "neck": (0.0, -0.02),
                "chest": (0.0, 0.05),
                "pelvis": (0.0, -0.03),
            },
        )
        cat = _shift_pose(
            POSE_TABLETOP,
            {
                "head": (0.02, 0.09),
                "neck": (0.01, 0.03),
                "chest": (0.0, -0.07),
                "pelvis": (0.0, 0.03),
            },
        )
        return (
            [
                _kf("Neutraler Vierfüßler", POSE_TABLETOP),
                _kf("Kuh (Brustkorb öffnen)", cow, focus_overlay="breathing_diaphragm", focus_intensity=0.75),
                _kf("Katze (Rücken runden)", cat, focus_overlay="breathing_diaphragm", focus_intensity=0.45),
            ],
            "breathing_diaphragm",
            4800,
        )

    if "vierfuessler_diagonale" in eid:
        extend = _pose(
            head=(0.23, 0.44),
            neck=(0.31, 0.47),
            chest=(0.43, 0.48),
            pelvis=(0.60, 0.48),
            left_shoulder=(0.35, 0.48),
            right_shoulder=(0.37, 0.50),
            left_elbow=(0.22, 0.45),
            right_elbow=(0.37, 0.65),
            left_hand=(0.10, 0.43),
            right_hand=(0.37, 0.80),
            left_knee=(0.62, 0.79),
            right_knee=(0.76, 0.47),
            left_foot=(0.77, 0.80),
            right_foot=(0.91, 0.46),
        )
        return (
            [
                _kf("Vierfüßlerstand", POSE_TABLETOP),
                _kf("Diagonal strecken", extend),
                _kf("Stabil zurückkehren", POSE_TABLETOP),
            ],
            None,
            4800,
        )

    if "balasana" in eid:
        child = _pose(
            head=(0.34, 0.75),
            neck=(0.41, 0.72),
            chest=(0.50, 0.67),
            pelvis=(0.66, 0.69),
            left_shoulder=(0.43, 0.71),
            right_shoulder=(0.45, 0.73),
            left_elbow=(0.28, 0.76),
            right_elbow=(0.30, 0.78),
            left_hand=(0.14, 0.79),
            right_hand=(0.16, 0.80),
            left_knee=(0.56, 0.79),
            right_knee=(0.59, 0.80),
            left_foot=(0.78, 0.80),
            right_foot=(0.80, 0.81),
        )
        child_breath = _shift_pose(child, {"chest": (0.0, -0.025)})
        return (
            [
                _kf("Vierfüßlerstand", POSE_TABLETOP, focus_overlay="breathing_diaphragm", focus_intensity=0.25),
                _kf("Becken zu den Fersen", child, focus_overlay="breathing_diaphragm", focus_intensity=0.55),
                _kf("Ruhige Rückenatmung", child_breath, focus_overlay="breathing_diaphragm", focus_intensity=0.9),
            ],
            "breathing_diaphragm",
            5600,
        )

    if "delphin" in eid:
        dolphin = _pose(
            head=(0.30, 0.69),
            neck=(0.35, 0.62),
            chest=(0.43, 0.49),
            pelvis=(0.54, 0.32),
            left_shoulder=(0.37, 0.61),
            right_shoulder=(0.39, 0.63),
            left_elbow=(0.33, 0.79),
            right_elbow=(0.35, 0.80),
            left_hand=(0.21, 0.80),
            right_hand=(0.23, 0.81),
            left_knee=(0.66, 0.56),
            right_knee=(0.69, 0.57),
            left_foot=(0.78, 0.80),
            right_foot=(0.81, 0.81),
        )
        return (
            [
                _kf("Unterarmstütz", _shift_pose(POSE_TABLETOP, {"left_elbow": (-0.02, 0.14), "right_elbow": (-0.02, 0.14), "left_hand": (-0.12, 0.0), "right_hand": (-0.12, 0.0)})),
                _kf("Becken anheben", dolphin),
                _kf("Stabil halten", _shift_pose(dolphin, {"pelvis": (-0.01, -0.02)})),
            ],
            None,
            5000,
        )

    if "kopfstand" in eid:
        prep = _pose(
            head=(0.48, 0.80),
            neck=(0.49, 0.73),
            chest=(0.51, 0.61),
            pelvis=(0.53, 0.47),
            left_shoulder=(0.44, 0.71),
            right_shoulder=(0.55, 0.71),
            left_elbow=(0.38, 0.80),
            right_elbow=(0.61, 0.80),
            left_hand=(0.45, 0.81),
            right_hand=(0.52, 0.81),
            left_knee=(0.62, 0.55),
            right_knee=(0.65, 0.57),
            left_foot=(0.60, 0.72),
            right_foot=(0.63, 0.73),
        )
        inverted = _pose(
            head=(0.50, 0.81),
            neck=(0.50, 0.74),
            chest=(0.50, 0.62),
            pelvis=(0.50, 0.47),
            left_shoulder=(0.43, 0.72),
            right_shoulder=(0.57, 0.72),
            left_elbow=(0.38, 0.81),
            right_elbow=(0.62, 0.81),
            left_hand=(0.47, 0.82),
            right_hand=(0.53, 0.82),
            left_knee=(0.48, 0.30),
            right_knee=(0.52, 0.30),
            left_foot=(0.48, 0.14),
            right_foot=(0.52, 0.14),
        )
        return (
            [
                _kf("Vorbereitung", prep),
                _kf("Senkrechte Ausrichtung", inverted),
                _kf("Kontrolliert lösen", prep),
            ],
            None,
            5600,
        )

    if "paschimottanasana" in eid:
        sit_long = _pose(
            head=(0.30, 0.36),
            neck=(0.30, 0.44),
            chest=(0.31, 0.58),
            pelvis=(0.32, 0.76),
            left_shoulder=(0.30, 0.47),
            right_shoulder=(0.33, 0.48),
            left_elbow=(0.36, 0.62),
            right_elbow=(0.38, 0.63),
            left_hand=(0.42, 0.75),
            right_hand=(0.44, 0.76),
            left_knee=(0.56, 0.77),
            right_knee=(0.58, 0.78),
            left_foot=(0.80, 0.77),
            right_foot=(0.82, 0.78),
        )
        fold = _pose(
            head=(0.58, 0.60),
            neck=(0.52, 0.63),
            chest=(0.44, 0.68),
            pelvis=(0.32, 0.76),
            left_shoulder=(0.51, 0.65),
            right_shoulder=(0.53, 0.67),
            left_elbow=(0.64, 0.69),
            right_elbow=(0.66, 0.71),
            left_hand=(0.78, 0.74),
            right_hand=(0.80, 0.75),
            left_knee=(0.56, 0.77),
            right_knee=(0.58, 0.78),
            left_foot=(0.80, 0.77),
            right_foot=(0.82, 0.78),
        )
        return (
            [
                _kf("Langsitz", sit_long),
                _kf("Vorwärtsbeuge", fold),
                _kf("Aufrichten", sit_long),
            ],
            None,
            5200,
        )

    if "utkatasana" in eid:
        chair = _pose(
            head=(0.44, 0.24),
            neck=(0.46, 0.32),
            chest=(0.50, 0.44),
            pelvis=(0.58, 0.59),
            left_shoulder=(0.47, 0.35),
            right_shoulder=(0.49, 0.37),
            left_elbow=(0.36, 0.24),
            right_elbow=(0.38, 0.26),
            left_hand=(0.27, 0.14),
            right_hand=(0.29, 0.16),
            left_knee=(0.43, 0.68),
            right_knee=(0.46, 0.69),
            left_foot=(0.49, 0.86),
            right_foot=(0.52, 0.86),
        )
        return (
            [
                _kf("Stand", POSE_STANDING),
                _kf("Stuhlstellung", chair),
                _kf("Zurück in den Stand", POSE_STANDING),
            ],
            None,
            4800,
        )

    if "uttanasana" in eid:
        fold = _pose(
            head=(0.40, 0.64),
            neck=(0.42, 0.57),
            chest=(0.46, 0.49),
            pelvis=(0.54, 0.44),
            left_shoulder=(0.42, 0.56),
            right_shoulder=(0.44, 0.58),
            left_elbow=(0.40, 0.68),
            right_elbow=(0.42, 0.69),
            left_hand=(0.42, 0.80),
            right_hand=(0.44, 0.81),
            left_knee=(0.51, 0.66),
            right_knee=(0.54, 0.67),
            left_foot=(0.52, 0.86),
            right_foot=(0.55, 0.86),
        )
        return (
            [
                _kf("Aufrichtung", POSE_STANDING),
                _kf("Vorwärtsbeuge", fold),
                _kf("Langsam aufrollen", POSE_STANDING),
            ],
            None,
            5000,
        )

    if "virabhadrasana" in eid:
        lunge = _pose(
            head=(0.48, 0.21),
            neck=(0.48, 0.29),
            chest=(0.49, 0.42),
            pelvis=(0.50, 0.57),
            left_shoulder=(0.47, 0.32),
            right_shoulder=(0.51, 0.34),
            left_elbow=(0.43, 0.20),
            right_elbow=(0.53, 0.21),
            left_hand=(0.40, 0.09),
            right_hand=(0.55, 0.10),
            left_knee=(0.34, 0.66),
            right_knee=(0.64, 0.72),
            left_foot=(0.33, 0.86),
            right_foot=(0.76, 0.86),
        )
        return (
            [
                _kf("Ausgangsstand", POSE_STANDING),
                _kf("Ausfallschritt & Brustöffnung", lunge, focus_overlay="breathing_diaphragm", focus_intensity=0.75),
                _kf("Stabil halten", _shift_pose(lunge, {"chest": (-0.01, -0.02)})),
            ],
            "breathing_diaphragm",
            5200,
        )

    if "vrikshasana" in eid:
        tree = _pose(
            head=(0.50, 0.15),
            neck=(0.50, 0.23),
            chest=(0.50, 0.35),
            pelvis=(0.50, 0.51),
            left_shoulder=(0.41, 0.26),
            right_shoulder=(0.59, 0.26),
            left_elbow=(0.36, 0.17),
            right_elbow=(0.64, 0.17),
            left_hand=(0.48, 0.08),
            right_hand=(0.52, 0.08),
            left_knee=(0.47, 0.68),
            right_knee=(0.66, 0.61),
            left_foot=(0.47, 0.86),
            right_foot=(0.50, 0.66),
        )
        return (
            [
                _kf("Berghaltung", POSE_STANDING),
                _kf("Balance im Baum", tree),
                _kf("Ruhig zentrieren", _shift_pose(tree, {"head": (0.0, -0.01)})),
            ],
            None,
            5200,
        )

    if "sonnengruss" in eid:
        reach_up = _shift_pose(
            POSE_STANDING,
            {
                "left_elbow": (0.02, -0.22),
                "right_elbow": (-0.02, -0.22),
                "left_hand": (0.08, -0.44),
                "right_hand": (-0.08, -0.44),
            },
        )
        fold = _pose(
            head=(0.42, 0.62),
            neck=(0.44, 0.56),
            chest=(0.47, 0.48),
            pelvis=(0.54, 0.44),
            left_shoulder=(0.44, 0.55),
            right_shoulder=(0.46, 0.57),
            left_elbow=(0.42, 0.68),
            right_elbow=(0.44, 0.69),
            left_hand=(0.43, 0.80),
            right_hand=(0.45, 0.81),
            left_knee=(0.52, 0.66),
            right_knee=(0.55, 0.67),
            left_foot=(0.53, 0.86),
            right_foot=(0.56, 0.86),
        )
        return (
            [
                _kf("Berghaltung", POSE_STANDING),
                _kf("Streckung nach oben", reach_up),
                _kf("Vorwärtsbeuge", fold),
                _kf("Aufrichtung", POSE_STANDING),
            ],
            None,
            5800,
        )

    if "tadasana" in eid or "zehenspitzen" in eid:
        lift = _shift_pose(
            POSE_STANDING,
            {
                "head": (0.0, -0.04),
                "neck": (0.0, -0.04),
                "chest": (0.0, -0.04),
                "pelvis": (0.0, -0.04),
                "left_shoulder": (0.0, -0.04),
                "right_shoulder": (0.0, -0.04),
                "left_elbow": (0.02, -0.24),
                "right_elbow": (-0.02, -0.24),
                "left_hand": (0.08, -0.46),
                "right_hand": (-0.08, -0.46),
                "left_knee": (0.0, -0.03),
                "right_knee": (0.0, -0.03),
                "left_foot": (0.0, -0.02),
                "right_foot": (0.0, -0.02),
            },
        )
        return (
            [
                _kf("Aufrechter Stand", POSE_STANDING),
                _kf("Längung nach oben", lift),
                _kf("Geerdet sinken", POSE_STANDING),
            ],
            None,
            4800,
        )

    if "armkreisen" in eid:
        arms_wide = _shift_pose(
            POSE_STANDING,
            {
                "left_elbow": (-0.11, -0.14),
                "right_elbow": (0.11, -0.14),
                "left_hand": (-0.22, -0.27),
                "right_hand": (0.22, -0.27),
            },
        )
        arms_up = _shift_pose(
            POSE_STANDING,
            {
                "left_elbow": (0.03, -0.22),
                "right_elbow": (-0.03, -0.22),
                "left_hand": (0.08, -0.44),
                "right_hand": (-0.08, -0.44),
            },
        )
        return (
            [
                _kf("Stand", POSE_STANDING),
                _kf("Arme weit öffnen", arms_wide),
                _kf("Über Kopf kreisen", arms_up),
            ],
            None,
            4400,
        )

    if "rumpfdrehung_stehend" in eid or "drehung_stehend" in eid or "stehende_rumpfmobilisation" in eid:
        twist_left = _shift_pose(
            POSE_STANDING,
            {
                "left_shoulder": (-0.03, 0.01),
                "right_shoulder": (-0.04, 0.0),
                "left_elbow": (-0.10, -0.04),
                "right_elbow": (-0.14, -0.03),
                "left_hand": (-0.14, -0.08),
                "right_hand": (-0.24, -0.06),
            },
        )
        twist_right = _shift_pose(
            POSE_STANDING,
            {
                "left_shoulder": (0.04, 0.0),
                "right_shoulder": (0.03, 0.01),
                "left_elbow": (0.14, -0.03),
                "right_elbow": (0.10, -0.04),
                "left_hand": (0.24, -0.06),
                "right_hand": (0.14, -0.08),
            },
        )
        return (
            [
                _kf("Drehung links", twist_left),
                _kf("Mitte", POSE_STANDING),
                _kf("Drehung rechts", twist_right),
            ],
            None,
            4600,
        )

    if "gorilla_brustkorb" in eid or "agni_sara" in eid:
        open_chest = _shift_pose(
            POSE_STANDING,
            {
                "chest": (0.0, -0.02),
                "left_elbow": (-0.06, -0.04),
                "right_elbow": (0.06, -0.04),
                "left_hand": (0.08, -0.17),
                "right_hand": (-0.08, -0.17),
            },
        )
        exhale_fold = _shift_pose(
            POSE_STANDING,
            {
                "head": (0.0, 0.05),
                "neck": (0.0, 0.04),
                "chest": (0.0, 0.04),
                "left_knee": (-0.02, 0.02),
                "right_knee": (0.02, 0.02),
                "left_hand": (0.04, 0.03),
                "right_hand": (-0.04, 0.03),
            },
        )
        return (
            [
                _kf("Stand & Einatmung", open_chest, focus_overlay="breathing_diaphragm", focus_intensity=0.85),
                _kf("Aktive Ausatmung", exhale_fold, focus_overlay="breathing_diaphragm", focus_intensity=0.4),
                _kf("Aufrichten", POSE_STANDING, focus_overlay="breathing_diaphragm", focus_intensity=0.55),
            ],
            "breathing_diaphragm",
            4400,
        )

    # --- Chair / Office Yoga / Seated mobility ---
    if "vorwaertsbeuge_stuhl" in eid:
        chair_fold = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "head": (0.0, 0.30),
                "neck": (0.0, 0.25),
                "chest": (0.0, 0.16),
                "left_shoulder": (-0.02, 0.22),
                "right_shoulder": (0.02, 0.22),
                "left_elbow": (-0.01, 0.22),
                "right_elbow": (0.01, 0.22),
                "left_hand": (0.0, 0.25),
                "right_hand": (0.0, 0.25),
            },
        )
        return (
            [
                _kf("Aufrechter Sitz", POSE_SEATED_CHAIR),
                _kf("Nach vorn sinken", chair_fold),
                _kf("Wirbelweise aufrichten", POSE_SEATED_CHAIR),
            ],
            None,
            5000,
        )

    if "seitbeuge_stuhl" in eid:
        bend_left = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "head": (-0.09, 0.03),
                "neck": (-0.07, 0.02),
                "chest": (-0.04, 0.01),
                "left_shoulder": (-0.07, 0.04),
                "right_shoulder": (-0.05, -0.02),
                "right_elbow": (-0.07, -0.25),
                "right_hand": (-0.17, -0.44),
            },
        )
        bend_right = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "head": (0.09, 0.03),
                "neck": (0.07, 0.02),
                "chest": (0.04, 0.01),
                "right_shoulder": (0.07, 0.04),
                "left_shoulder": (0.05, -0.02),
                "left_elbow": (0.07, -0.25),
                "left_hand": (0.17, -0.44),
            },
        )
        return (
            [
                _kf("Seitbeuge links", bend_left),
                _kf("Aufrechte Mitte", POSE_SEATED_CHAIR),
                _kf("Seitbeuge rechts", bend_right),
            ],
            None,
            5200,
        )

    if "brustoeffnung_stuhl" in eid:
        open_chair = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "head": (0.0, -0.025),
                "chest": (0.0, -0.025),
                "left_elbow": (-0.09, -0.06),
                "right_elbow": (0.09, -0.06),
                "left_hand": (-0.15, -0.20),
                "right_hand": (0.15, -0.20),
            },
        )
        return (
            [
                _kf("Sitzposition", POSE_SEATED_CHAIR, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
                _kf("Brustkorb öffnen", open_chair, focus_overlay="breathing_diaphragm", focus_intensity=0.85),
                _kf("Entspannt zurück", POSE_SEATED_CHAIR, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
            ],
            "breathing_diaphragm",
            5000,
        )

    if "drehsitz_stuhl" in eid:
        turn_l = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "left_shoulder": (-0.03, 0.01),
                "right_shoulder": (-0.05, -0.01),
                "right_hand": (-0.20, 0.04),
                "left_hand": (-0.08, 0.01),
            },
        )
        turn_r = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "right_shoulder": (0.03, 0.01),
                "left_shoulder": (0.05, -0.01),
                "left_hand": (0.20, 0.04),
                "right_hand": (0.08, 0.01),
            },
        )
        return (
            [
                _kf("Drehung links", turn_l),
                _kf("Mitte", POSE_SEATED_CHAIR),
                _kf("Drehung rechts", turn_r),
            ],
            None,
            5200,
        )

    if "hueftoeffnung_vierer_stuhl" in eid:
        fig4 = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "right_knee": (0.07, -0.02),
                "right_foot": (-0.19, -0.21),
                "chest": (0.0, 0.04),
                "head": (0.0, 0.05),
            },
        )
        return (
            [
                _kf("Aufrechter Sitz", POSE_SEATED_CHAIR),
                _kf("Vierer-Position", fig4),
                _kf("Sanft neigen", _shift_pose(fig4, {"head": (0.0, 0.04), "chest": (0.0, 0.03)})),
            ],
            None,
            5200,
        )

    if "garudasana_arme" in eid:
        eagle_low = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "left_elbow": (0.14, -0.05),
                "right_elbow": (-0.14, -0.04),
                "left_hand": (0.12, -0.28),
                "right_hand": (-0.12, -0.28),
            },
        )
        eagle_high = _shift_pose(
            eagle_low,
            {
                "left_elbow": (0.0, -0.07),
                "right_elbow": (0.0, -0.07),
                "left_hand": (0.0, -0.08),
                "right_hand": (0.0, -0.08),
            },
        )
        return (
            [
                _kf("Arme verschränken", eagle_low),
                _kf("Ellbogen sanft heben", eagle_high),
                _kf("Schultern lösen", POSE_SEATED_CHAIR),
            ],
            None,
            4800,
        )

    if "knie_zur_brust_sitzend" in eid:
        knee_pull = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "left_knee": (0.04, -0.15),
                "left_foot": (0.04, -0.20),
                "left_hand": (0.05, -0.06),
                "right_hand": (-0.16, -0.06),
            },
        )
        return (
            [
                _kf("Sitzposition", POSE_SEATED_CHAIR),
                _kf("Knie anheben", knee_pull),
                _kf("Sanft absetzen", POSE_SEATED_CHAIR),
            ],
            None,
            4600,
        )

    if "hueftkreisen_stuhl" in eid:
        left_c = _shift_pose(POSE_SEATED_CHAIR, {"head": (-0.05, 0.02), "neck": (-0.04, 0.02), "chest": (-0.04, 0.02)})
        fwd_c = _shift_pose(POSE_SEATED_CHAIR, {"head": (0.0, 0.06), "neck": (0.0, 0.05), "chest": (0.0, 0.04)})
        right_c = _shift_pose(POSE_SEATED_CHAIR, {"head": (0.05, 0.02), "neck": (0.04, 0.02), "chest": (0.04, 0.02)})
        return (
            [
                _kf("Links kreisen", left_c),
                _kf("Vorn kreisen", fwd_c),
                _kf("Rechts kreisen", right_c),
            ],
            None,
            4600,
        )

    if "schulter" in eid or "nacken" in eid:
        base = POSE_STANDING if "stehen" in eid else POSE_SEATED_CHAIR
        if "nacken" in eid and "schulter" not in eid:
            tilt_l = _shift_pose(base, {"head": (-0.06, 0.02)})
            tilt_r = _shift_pose(base, {"head": (0.06, 0.02)})
            return (
                [
                    _kf("Neigung links", tilt_l),
                    _kf("Aufrechte Mitte", base),
                    _kf("Neigung rechts", tilt_r),
                ],
                None,
                5000,
            )
        shrug = _shift_pose(
            base,
            {
                "left_shoulder": (0.01, -0.045),
                "right_shoulder": (-0.01, -0.045),
                "left_elbow": (0.0, -0.03),
                "right_elbow": (0.0, -0.03),
            },
        )
        drop = _shift_pose(
            base,
            {
                "left_shoulder": (-0.01, 0.02),
                "right_shoulder": (0.01, 0.02),
            },
        )
        return (
            [
                _kf("Neutral", base),
                _kf("Schultern anheben", shrug),
                _kf("Bewusst sinken lassen", drop),
            ],
            None,
            4600,
        )

    if "hand" in eid or "finger" in eid:
        extend = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "left_elbow": (-0.08, -0.10),
                "right_elbow": (0.08, -0.10),
                "left_hand": (-0.18, -0.22),
                "right_hand": (0.18, -0.22),
            },
        )
        flex = _shift_pose(
            extend,
            {
                "left_hand": (0.02, -0.04),
                "right_hand": (-0.02, -0.04),
            },
        )
        return (
            [
                _kf("Sitzposition", POSE_SEATED_CHAIR),
                _kf("Arme & Hände strecken", extend),
                _kf("Handgelenke mobilisieren", flex),
            ],
            None,
            4400,
        )

    if "fussgelenk" in eid:
        foot_lift = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "left_knee": (0.0, -0.03),
                "left_foot": (-0.03, -0.12),
            },
        )
        foot_circle = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "left_knee": (0.0, -0.03),
                "left_foot": (0.03, -0.10),
            },
        )
        return (
            [
                _kf("Ausgangssitz", POSE_SEATED_CHAIR),
                _kf("Fuß anheben & strecken", foot_lift),
                _kf("Sprunggelenk kreisen", foot_circle),
            ],
            None,
            4400,
        )

    if "augen" in eid or "palmieren" in eid or "kiefer" in eid or "gesicht" in eid:
        palm = _shift_pose(
            POSE_SEATED_CHAIR,
            {
                "left_elbow": (0.03, -0.12),
                "right_elbow": (-0.03, -0.12),
                "left_hand": (0.08, -0.37),
                "right_hand": (-0.08, -0.37),
            },
        )
        return (
            [
                _kf("Ruhiger Sitz", POSE_SEATED_CHAIR, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
                _kf("Fokus & Lockerung", palm, focus_overlay="breathing_diaphragm", focus_intensity=0.75),
                _kf("Hände sanft senken", POSE_SEATED_CHAIR, focus_overlay="breathing_diaphragm", focus_intensity=0.35),
            ],
            "breathing_diaphragm",
            5200,
        )

    # --- Relaxation (lying vs seated) ---
    if category == "relaxation" or "entspannung" in eid or "pmr" in eid or "bodyscan" in eid or "autogenes" in eid:
        is_seated = "sitzen" in eid or "stuhl" in eid or "erdung" in eid or "visuelle" in eid or "mentale" in eid
        base = POSE_SEATED_CHAIR if is_seated else POSE_SUPINE_FLAT
        if is_seated:
            inhale = _shift_pose(base, {"chest": (0.0, -0.018), "head": (0.0, -0.01)})
            relax = _shift_pose(base, {"left_shoulder": (-0.01, 0.015), "right_shoulder": (0.01, 0.015)})
        else:
            inhale = _shift_pose(base, {"chest": (0.0, -0.025)})
            relax = _shift_pose(base, {"chest": (0.0, 0.01), "left_hand": (0.01, 0.005)})
        return (
            [
                _kf("Ruheposition", base, focus_overlay="breathing_diaphragm", focus_intensity=0.3),
                _kf("Ruhig einatmen", inhale, focus_overlay="breathing_diaphragm", focus_intensity=0.85),
                _kf("Spannung abgeben", relax, focus_overlay="breathing_diaphragm", focus_intensity=0.25),
            ],
            "breathing_diaphragm",
            6000,
        )

    # --- Generic fallback by category ---
    if category == "warmup":
        reach = _shift_pose(
            POSE_STANDING,
            {
                "left_elbow": (-0.05, -0.15),
                "right_elbow": (0.05, -0.15),
                "left_hand": (-0.06, -0.35),
                "right_hand": (0.06, -0.35),
            },
        )
        return (
            [
                _kf("Ausgangsposition", POSE_STANDING),
                _kf("Mobilisation", reach),
                _kf("Zurückkehren", POSE_STANDING),
            ],
            None,
            4600,
        )

    # Generic Asana fallback: upright gentle alignment
    align = _shift_pose(
        POSE_STANDING,
        {
            "head": (0.0, -0.02),
            "chest": (0.0, -0.02),
            "left_hand": (-0.04, -0.05),
            "right_hand": (0.04, -0.05),
        },
    )
    return (
        [
            _kf("Ausgangsposition", POSE_STANDING),
            _kf("Ausführung", align),
            _kf("Entspannung", POSE_STANDING),
        ],
        None,
        5000,
    )


def generate_heuristic_animation(exercise: Mapping[str, Any]) -> dict[str, Any]:
    """Deterministically generate a valid keyframe animation JSON for an exercise."""
    exercise_id = str(exercise["exercise_id"])
    category = str(exercise["category"])

    if category == "pranayama":
        keyframes, focus_overlay, loop_duration_ms = _build_pranayama_seated(exercise_id)
    elif category == "bandha":
        keyframes, focus_overlay, loop_duration_ms = _build_bandha(exercise_id)
    else:
        keyframes, focus_overlay, loop_duration_ms = _build_asana_or_warmup(
            exercise_id, category
        )

    payload: dict[str, Any] = {
        "schema_version": ANIMATION_SCHEMA_VERSION,
        "exercise_id": exercise_id,
        "category": category,
        "loop_duration_ms": loop_duration_ms,
        "focus_overlay": focus_overlay,
        "keyframes": keyframes,
    }
    errors = validate_animation_payload(payload, expected_exercise_id=exercise_id)
    if errors:
        raise RuntimeError(
            f"Heuristische Animation für {exercise_id!r} fehlgeschlagen: {'; '.join(errors)}"
        )
    return payload


# ---------------------------------------------------------------------------
# Local AI CLI Provider (`--provider cli`)
# ---------------------------------------------------------------------------


def build_cli_animation_prompt(exercise: Mapping[str, Any]) -> str:
    """Build a strict, anatomical JSON-only prompt for `--provider cli`."""
    ex_id = exercise.get("exercise_id", "")
    name_de = exercise.get("name_de", "")
    name_sanskrit = exercise.get("name_sanskrit") or ""
    category = exercise.get("category", "")
    cues = exercise.get("anatomical_cues") or []
    cues_text = "\n".join(f"- {c}" for c in cues[:4])

    return (
        "Du erzeugst eine minimalistische 2D-Vektor-Bewegungs-Animation (nur JSON, kein Markdown, keine Erklärungen).\n"
        "Rein anatomisch und nüchtern — KEINE Esoterik.\n\n"
        f"Übung: {name_de} ({name_sanskrit})\n"
        f"exercise_id: {ex_id}\n"
        f"category: {category}\n"
        f"Anatomische Hinweise:\n{cues_text}\n\n"
        "Gib EXAKT ein JSON-Objekt mit diesen Feldern zurück:\n"
        "- schema_version: \"1.0.0\"\n"
        f"- exercise_id: \"{ex_id}\"\n"
        f"- category: \"{category}\"\n"
        "- loop_duration_ms: Ganzzahl zwischen 3600 und 6400\n"
        "- focus_overlay: \"breathing_diaphragm\" | \"pelvic_floor_contract\" | \"pelvic_floor_relax\" | null\n"
        "- keyframes: Array mit 2 bis 4 Objekten:\n"
        "  - label: kurzer deutscher Phasenname (z. B. \"Ausgangsposition\", \"Ausführung\", \"Entspannung\")\n"
        "  - focus_overlay: \"breathing_diaphragm\" | \"pelvic_floor_contract\" | \"pelvic_floor_relax\" | null\n"
        "  - focus_intensity: Zahl von 0.0 bis 1.0\n"
        "  - joints: Objekt mit EXAKT diesen 14 Schlüsseln, jeder als [x, y] mit 0.0 <= x, y <= 1.0:\n"
        f"    {', '.join(REQUIRED_JOINTS)}\n"
    )


def _extract_json_object(raw_output: str) -> dict[str, Any]:
    text = raw_output.strip()
    fence_match = JSON_FENCE_RE.search(text)
    if fence_match:
        text = fence_match.group(1).strip()
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]
    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError("CLI-Ausgabe ist kein JSON-Objekt.")
    return parsed


def generate_cli_animation(
    exercise: Mapping[str, Any],
    *,
    cli_cmd: str = DEFAULT_CLI_CMD,
    timeout_sec: float = 90.0,
) -> dict[str, Any]:
    """Generate an exercise animation JSON via local AI CLI (`--provider cli`)."""
    exercise_id = str(exercise["exercise_id"])
    prompt = build_cli_animation_prompt(exercise)
    tokens = shlex.split(cli_cmd)
    if not tokens:
        raise ValueError("Leeres CLI-Kommando für --provider cli.")

    tmp_prompt_file: Path | None = None
    uses_prompt_placeholder = any("{prompt}" in tok or "{prompt_file}" in tok for tok in tokens)

    try:
        if any("{prompt_file}" in tok for tok in tokens):
            fd, tmp_name = tempfile.mkstemp(prefix="yoga_anim_prompt_", suffix=".txt")
            os.close(fd)
            tmp_prompt_file = Path(tmp_name)
            tmp_prompt_file.write_text(prompt, encoding="utf-8")

        resolved_cmd: list[str] = []
        for tok in tokens:
            if "{prompt}" in tok:
                resolved_cmd.append(tok.replace("{prompt}", prompt))
            elif "{prompt_file}" in tok and tmp_prompt_file is not None:
                resolved_cmd.append(tok.replace("{prompt_file}", str(tmp_prompt_file)))
            else:
                resolved_cmd.append(tok)

        completed = subprocess.run(
            resolved_cmd,
            input=None if uses_prompt_placeholder else prompt.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout_sec,
            check=False,
        )
    finally:
        if tmp_prompt_file is not None:
            tmp_prompt_file.unlink(missing_ok=True)

    if completed.returncode != 0:
        stderr_msg = completed.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(
            f"Animations-CLI fehlgeschlagen für {exercise_id!r} (Exit-Code {completed.returncode}): {stderr_msg}"
        )

    stdout_text = completed.stdout.decode("utf-8", errors="replace")
    try:
        payload = _extract_json_object(stdout_text)
    except (json.JSONDecodeError, ValueError) as exc:
        raise RuntimeError(
            f"Animations-CLI lieferte kein gültiges JSON für {exercise_id!r}: {exc}"
        ) from exc

    errors = validate_animation_payload(payload, expected_exercise_id=exercise_id)
    if errors:
        raise RuntimeError(
            f"Ungültige Keyframes von Animations-CLI für {exercise_id!r}: {'; '.join(errors)}"
        )

    return payload


# ---------------------------------------------------------------------------
# Strict Validation & Atomic File I/O
# ---------------------------------------------------------------------------


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def validate_animation_payload(
    data: Any,
    *,
    expected_exercise_id: str | None = None,
) -> list[str]:
    """Validate an exercise animation JSON structure and bounds strictly."""
    errors: list[str] = []

    if not isinstance(data, dict):
        return ["Animations-Datei muss ein JSON-Objekt sein."]

    if data.get("schema_version") != ANIMATION_SCHEMA_VERSION:
        errors.append(
            f"schema_version muss '{ANIMATION_SCHEMA_VERSION}' sein, erhalten: {data.get('schema_version')!r}"
        )

    ex_id = data.get("exercise_id")
    if not isinstance(ex_id, str) or not VALID_ASSET_KEY_RE.fullmatch(ex_id):
        errors.append(f"Ungültige exercise_id: {ex_id!r}")
    elif expected_exercise_id is not None and ex_id != expected_exercise_id:
        errors.append(
            f"exercise_id {ex_id!r} stimmt nicht mit erwartetem Wert {expected_exercise_id!r} überein."
        )

    category = data.get("category")
    if not isinstance(category, str) or category not in ALLOWED_CATEGORIES:
        errors.append(f"Ungültige category: {category!r}")

    loop_ms = data.get("loop_duration_ms")
    if (
        not isinstance(loop_ms, int)
        or isinstance(loop_ms, bool)
        or not (MIN_LOOP_DURATION_MS <= loop_ms <= MAX_LOOP_DURATION_MS)
    ):
        errors.append(
            f"loop_duration_ms muss eine Ganzzahl zwischen {MIN_LOOP_DURATION_MS} und {MAX_LOOP_DURATION_MS} sein."
        )

    top_overlay = data.get("focus_overlay")
    if top_overlay is not None and (
        not isinstance(top_overlay, str) or top_overlay not in ALLOWED_FOCUS_OVERLAYS
    ):
        errors.append(f"Ungültiges focus_overlay: {top_overlay!r}")

    keyframes = data.get("keyframes")
    if not isinstance(keyframes, list) or not (MIN_KEYFRAMES <= len(keyframes) <= MAX_KEYFRAMES):
        errors.append(
            f"keyframes muss eine Liste mit {MIN_KEYFRAMES} bis {MAX_KEYFRAMES} Phasen sein."
        )
        return errors

    for kf_idx, kf in enumerate(keyframes):
        prefix = f"keyframes[{kf_idx}]"
        if not isinstance(kf, dict):
            errors.append(f"{prefix}: Muss ein Objekt sein.")
            continue

        label = kf.get("label")
        if not isinstance(label, str) or not label.strip():
            errors.append(f"{prefix}.label: Muss ein nicht-leerer String sein.")
        else:
            hits = find_esoteric_terms(label)
            for hit in hits:
                errors.append(f"{prefix}.label: Esoterik-Begriff gefunden ('{hit}').")

        kf_overlay = kf.get("focus_overlay")
        if kf_overlay is not None and (
            not isinstance(kf_overlay, str) or kf_overlay not in ALLOWED_FOCUS_OVERLAYS
        ):
            errors.append(f"{prefix}.focus_overlay: Ungültiger Wert {kf_overlay!r}")

        intensity = kf.get("focus_intensity", 0.0)
        if not _is_number(intensity) or not (0.0 <= float(intensity) <= 1.0):
            errors.append(f"{prefix}.focus_intensity: Muss zwischen 0.0 und 1.0 liegen.")

        joints = kf.get("joints")
        if not isinstance(joints, dict):
            errors.append(f"{prefix}.joints: Muss ein Objekt sein.")
            continue

        for joint_name in REQUIRED_JOINTS:
            if joint_name not in joints:
                errors.append(f"{prefix}.joints.{joint_name}: Pflicht-Koordinate fehlt.")
                continue
            coord = joints[joint_name]
            if (
                not isinstance(coord, list)
                or len(coord) != 2
                or not _is_number(coord[0])
                or not _is_number(coord[1])
            ):
                errors.append(
                    f"{prefix}.joints.{joint_name}: Erwartet [x, y] mit zwei Zahlen."
                )
                continue
            x, y = float(coord[0]), float(coord[1])
            if not (0.0 <= x <= 1.0) or not (0.0 <= y <= 1.0):
                errors.append(
                    f"{prefix}.joints.{joint_name}: Koordinaten [{x}, {y}] müssen im Bereich 0.0..1.0 liegen."
                )

    return errors


def is_valid_existing_animation(path: Path, expected_exercise_id: str) -> bool:
    """Return True if `path` exists and passes strict animation schema validation."""
    if not path.is_file() or path.stat().st_size == 0:
        return False
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    return len(validate_animation_payload(parsed, expected_exercise_id=expected_exercise_id)) == 0


def write_json_atomic(output_path: Path, payload: Mapping[str, Any]) -> None:
    """Write formatted JSON atomically to `output_path`."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"

    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{output_path.stem}_",
        suffix=".json.tmp",
        dir=str(output_path.parent),
    )
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_text(rendered, encoding="utf-8")
        os.chmod(tmp_path, 0o644)
        tmp_path.replace(output_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def load_exercises_from_kb(kb_path: Path) -> list[dict[str, Any]]:
    """Load and validate exercise entries from `yoga_knowledge_base.json`."""
    if not kb_path.is_file():
        raise FileNotFoundError(f"Wissensdatenbank nicht gefunden: {kb_path}")

    raw = json.loads(kb_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("exercises"), list):
        raise ValueError(
            f"Ungültiges Wissensdatenbank-Format in {kb_path}: 'exercises'-Liste fehlt."
        )

    exercises: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, entry in enumerate(raw["exercises"]):
        if not isinstance(entry, dict):
            raise ValueError(f"Ungültiger Eintrag in exercises[{idx}]: Objekt erwartet.")
        ex_id = entry.get("animation_asset_key") or entry.get("exercise_id")
        if not isinstance(ex_id, str) or not VALID_ASSET_KEY_RE.fullmatch(ex_id):
            raise ValueError(
                f"Ungültige exercise_id/animation_asset_key in exercises[{idx}]: {ex_id!r}"
            )
        if ex_id in seen_ids:
            raise ValueError(f"Doppelter Animations-Schlüssel gefunden: {ex_id!r}")
        seen_ids.add(ex_id)
        normalized = dict(entry)
        normalized["_animation_key"] = ex_id
        exercises.append(normalized)

    return exercises


# ---------------------------------------------------------------------------
# TypeScript Manifest Generator (`animationManifest.ts`)
# ---------------------------------------------------------------------------


def render_animation_manifest_ts(animation_keys: Sequence[str]) -> str:
    """Render deterministic, strictly-typed Expo/Metro `animationManifest.ts` source."""
    sorted_keys = sorted(set(animation_keys))

    key_lines = "\n".join(f'  "{key}",' for key in sorted_keys)
    require_lines = "\n".join(
        f'  {key}: require("./{key}.json") as ExerciseAnimationData,'
        for key in sorted_keys
    )

    lines = [
        "// AUTO-GENERATED by pipeline/generate_exercise_animations.py — DO NOT EDIT MANUALLY.",
        "// Static require(...) calls allow Expo/Metro to bundle all offline vector animations.",
        "",
        "export type JointCoord = readonly [number, number];",
        "",
        "export interface AnimationJoints {",
        "  readonly head: JointCoord;",
        "  readonly neck: JointCoord;",
        "  readonly chest: JointCoord;",
        "  readonly pelvis: JointCoord;",
        "  readonly left_shoulder: JointCoord;",
        "  readonly right_shoulder: JointCoord;",
        "  readonly left_elbow: JointCoord;",
        "  readonly right_elbow: JointCoord;",
        "  readonly left_hand: JointCoord;",
        "  readonly right_hand: JointCoord;",
        "  readonly left_knee: JointCoord;",
        "  readonly right_knee: JointCoord;",
        "  readonly left_foot: JointCoord;",
        "  readonly right_foot: JointCoord;",
        "}",
        "",
        "export type AnimationFocusOverlay =",
        '  | "breathing_diaphragm"',
        '  | "pelvic_floor_contract"',
        '  | "pelvic_floor_relax";',
        "",
        "export interface ExerciseAnimationKeyframe {",
        "  readonly label: string;",
        "  readonly focus_overlay: AnimationFocusOverlay | null;",
        "  readonly focus_intensity: number;",
        "  readonly joints: AnimationJoints;",
        "}",
        "",
        "export interface ExerciseAnimationData {",
        '  readonly schema_version: "1.0.0";',
        "  readonly exercise_id: string;",
        "  readonly category: string;",
        "  readonly loop_duration_ms: number;",
        "  readonly focus_overlay: AnimationFocusOverlay | null;",
        "  readonly keyframes: readonly ExerciseAnimationKeyframe[];",
        "}",
        "",
        "export const EXERCISE_ANIMATION_KEYS = [",
        key_lines,
        "] as const;",
        "",
        "export type ExerciseAnimationKey = (typeof EXERCISE_ANIMATION_KEYS)[number];",
        "",
        "export const ANIMATION_MANIFEST: Readonly<Record<ExerciseAnimationKey, ExerciseAnimationData>> = {",
        require_lines,
        "};",
        "",
        "export function getExerciseAnimationAsset(",
        "  key: string | null | undefined",
        "): ExerciseAnimationData | null {",
        '  if (typeof key !== "string" || key.length === 0) {',
        "    return null;",
        "  }",
        "  if (Object.prototype.hasOwnProperty.call(ANIMATION_MANIFEST, key)) {",
        "    return ANIMATION_MANIFEST[key as ExerciseAnimationKey];",
        "  }",
        "  return null;",
        "}",
        "",
    ]
    return "\n".join(lines)


def write_animation_manifest(
    animations_dir: Path,
    animation_keys: Sequence[str],
) -> Path:
    """Write `animationManifest.ts` atomically into `animations_dir`."""
    animations_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = animations_dir / "animationManifest.ts"
    content = render_animation_manifest_ts(animation_keys)

    fd, tmp_name = tempfile.mkstemp(
        prefix=".animationManifest_",
        suffix=".ts.tmp",
        dir=str(animations_dir),
    )
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_text(content, encoding="utf-8")
        os.chmod(tmp_path, 0o644)
        tmp_path.replace(manifest_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    return manifest_path


# ---------------------------------------------------------------------------
# High-Level Orchestrator
# ---------------------------------------------------------------------------


def generate_exercise_animations(
    *,
    kb_path: Path = DEFAULT_KB_PATH,
    animations_dir: Path = DEFAULT_ANIMATIONS_DIR,
    provider: str = "heuristic",
    force: bool = False,
    cli_cmd: str = DEFAULT_CLI_CMD,
    custom_generator: Callable[[Mapping[str, Any]], dict[str, Any]] | None = None,
) -> AnimationGenerationSummary:
    """Generate keyframe JSONs for all exercises + `animationManifest.ts` idempotently."""
    if provider not in VALID_PROVIDERS:
        raise ValueError(
            f"Ungültiger Provider {provider!r}. Erlaubt: {', '.join(VALID_PROVIDERS)}"
        )

    exercises = load_exercises_from_kb(kb_path)
    animations_dir.mkdir(parents=True, exist_ok=True)

    summary = AnimationGenerationSummary(total_exercises=len(exercises))

    if custom_generator is not None:
        gen_fn = custom_generator
    elif provider == "heuristic":
        gen_fn = generate_heuristic_animation
    else:
        gen_fn = lambda ex: generate_cli_animation(ex, cli_cmd=cli_cmd)

    animation_keys: list[str] = []
    for exercise in sorted(exercises, key=lambda e: str(e["_animation_key"])):
        anim_key = str(exercise["_animation_key"])
        animation_keys.append(anim_key)
        output_path = animations_dir / f"{anim_key}.json"

        if not force and is_valid_existing_animation(output_path, anim_key):
            summary.skipped += 1
            summary.skipped_files.append(output_path)
            continue

        payload = gen_fn(exercise)
        errors = validate_animation_payload(payload, expected_exercise_id=anim_key)
        if errors:
            raise RuntimeError(
                f"Ungültige Animationsdaten für {anim_key!r}: {'; '.join(errors)}"
            )

        write_json_atomic(output_path, payload)
        summary.generated += 1
        summary.generated_files.append(output_path)

    summary.manifest_path = write_animation_manifest(
        animations_dir=animations_dir,
        animation_keys=animation_keys,
    )
    return summary


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Generiert minimalistische 2D-Keyframe-Bewegungs-Loops für alle Übungen aus "
            "pipeline/yoga_knowledge_base.json sowie das Expo/Metro-Manifest animationManifest.ts."
        )
    )
    parser.add_argument(
        "--kb",
        type=Path,
        default=DEFAULT_KB_PATH,
        help=f"Pfad zur Wissensdatenbank (Standard: {DEFAULT_KB_PATH})",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=DEFAULT_ANIMATIONS_DIR,
        help=f"Zielverzeichnis für Animations-JSONs und Manifest (Standard: {DEFAULT_ANIMATIONS_DIR})",
    )
    parser.add_argument(
        "--provider",
        choices=VALID_PROVIDERS,
        default="heuristic",
        help="Generator-Provider: 'heuristic' (deterministisch offline) oder 'cli' (lokale KI-CLI).",
    )
    parser.add_argument(
        "--cli-cmd",
        default=os.environ.get("YOGA_LLM_CLI", DEFAULT_CLI_CMD),
        help=(
            "Lokales KI-CLI-Kommando für --provider cli "
            "(Standard: YOGA_LLM_CLI oder 'claude -p'; unterstützt {prompt} / {prompt_file})."
        ),
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Bestehende gültige Animations-JSONs überschreiben.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        summary = generate_exercise_animations(
            kb_path=args.kb,
            animations_dir=args.out_dir,
            provider=args.provider,
            force=args.force,
            cli_cmd=args.cli_cmd,
        )
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    print(
        f"[OK] Übungs-Animationen ({args.provider}): "
        f"{summary.generated} generiert, {summary.skipped} übersprungen "
        f"(gesamt {summary.total_exercises} Übungen)."
    )
    if summary.manifest_path is not None:
        print(f"[OK] Manifest geschrieben: {summary.manifest_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
