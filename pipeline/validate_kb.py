#!/usr/bin/env python3
"""Schema, referential integrity, and anti-esoteric validator for Phase 0 JSON files.

Validates individual playlist sets (``pipeline/sets/*.json``) as well as the
merged master knowledge base (``pipeline/yoga_knowledge_base.json``) strictly
against ``DATA_CONTRACT.md`` and the project rules in ``CLAUDE.md``.

Exit codes:
    0: All validated files passed without errors.
    1: One or more validation errors (or missing/unreadable input files).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

SCHEMA_VERSION = "1.0.0"

ALLOWED_CATEGORIES: frozenset[str] = frozenset(
    {"asana", "pranayama", "bandha", "warmup", "relaxation"}
)

ALLOWED_GOALS: frozenset[str] = frozenset(
    {
        "stress_relief",
        "sleep",
        "core_stability",
        "mobility",
        "male_stamina",
        "general_wellbeing",
    }
)

SNAKE_CASE_RE = re.compile(r"^[a-z0-9]+(?:_[a-z0-9]+)*$")
BREATH_RATIO_RE = re.compile(r"^(\d+)-(\d+)-(\d+)(?:-(\d+))?$")

# Strictly aligned with CLAUDE.md: purely anatomical, breath-physiological, no esoterics.
# Note: "\bprana\b" intentionally does NOT match "pranayama", and "Nadi Shodhana"
# as a historical Sanskrit name is allowed while esoteric "Energiekanäle" etc. are blocked.
ESOTERIC_BLACKLIST_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("chakra/chakren", re.compile(r"chakr(?:a|en)", re.IGNORECASE)),
    ("prana", re.compile(r"\bprana\b|prana(?:fluss|energie|k(?:ö|oe)rper|kraft)", re.IGNORECASE)),
    ("energiekanal", re.compile(r"energiekan(?:a|ä|ae)l", re.IGNORECASE)),
    ("lebensenergie", re.compile(r"lebensenergie", re.IGNORECASE)),
    ("energiefluss", re.compile(r"energiefluss", re.IGNORECASE)),
    ("energiekörper", re.compile(r"energiek(?:ö|oe)rper", re.IGNORECASE)),
    ("energiezentrum", re.compile(r"energiezentr(?:um|en)", re.IGNORECASE)),
    ("mantra", re.compile(r"mantr(?:a|as|en)", re.IGNORECASE)),
    ("kundalini", re.compile(r"kundalini", re.IGNORECASE)),
    ("feinstofflich", re.compile(r"feinstofflich", re.IGNORECASE)),
    ("aura", re.compile(r"\baura\b", re.IGNORECASE)),
    ("astral", re.compile(r"astral", re.IGNORECASE)),
    ("erleuchtung", re.compile(r"erleucht(?:ung|et)", re.IGNORECASE)),
    ("spirituell", re.compile(r"spiritu(?:ell|alit)", re.IGNORECASE)),
    ("kosmisch", re.compile(r"kosmisch", re.IGNORECASE)),
    ("drittes auge", re.compile(r"drittes\s+auge", re.IGNORECASE)),
    ("karma", re.compile(r"\bkarma\b", re.IGNORECASE)),
    ("meridian", re.compile(r"meridian", re.IGNORECASE)),
    ("lichtkörper", re.compile(r"lichtk(?:ö|oe)rper", re.IGNORECASE)),
    ("universelle energie", re.compile(r"universelle\s+energie", re.IGNORECASE)),
)

REQUIRED_ROOT_KEYS: tuple[str, ...] = (
    "schema_version",
    "exercises",
    "progressions",
    "course_templates",
)

REQUIRED_EXERCISE_KEYS: tuple[str, ...] = (
    "exercise_id",
    "name_de",
    "name_sanskrit",
    "category",
    "goals",
    "target_areas",
    "difficulty",
    "contraindications",
    "anatomical_cues",
    "audio_asset_key",
)

REQUIRED_PROGRESSION_KEYS: tuple[str, ...] = (
    "exercise_id",
    "week_number",
    "duration_seconds",
    "breath_ratio",
)

REQUIRED_COURSE_TEMPLATE_KEYS: tuple[str, ...] = (
    "template_id",
    "week_number",
    "session_focus",
    "exercise_ids",
)


def _is_strict_int(value: Any) -> bool:
    """Return True if value is an int and not a bool."""
    return isinstance(value, int) and not isinstance(value, bool)


def _is_non_empty_str(value: Any) -> bool:
    """Return True if value is a non-empty, non-whitespace-only string."""
    return isinstance(value, str) and bool(value.strip())


def find_esoteric_terms(text: str) -> list[str]:
    """Return all matched blacklist labels found in the given text."""
    matches: list[str] = []
    for label, pattern in ESOTERIC_BLACKLIST_PATTERNS:
        if pattern.search(text):
            matches.append(label)
    return matches


def is_valid_breath_ratio(value: Any) -> bool:
    """Validate breath_ratio according to DATA_CONTRACT.md.

    Allowed: None or "<inhale>-<hold_in>-<exhale>" or
    "<inhale>-<hold_in>-<exhale>-<hold_out>" with inhale > 0 and exhale > 0.
    """
    if value is None:
        return True
    if not isinstance(value, str):
        return False
    match = BREATH_RATIO_RE.fullmatch(value)
    if not match:
        return False
    inhale = int(match.group(1))
    exhale = int(match.group(3))
    return inhale > 0 and exhale > 0


def _check_esoteric_field(text: str, field_path: str, errors: list[str]) -> None:
    hits = find_esoteric_terms(text)
    for hit in hits:
        errors.append(
            f"{field_path}: Esoterik-Begriff gefunden ('{hit}') in Text: {text!r}"
        )


def validate_knowledge_base(data: Any) -> list[str]:
    """Validate a parsed knowledge base (or single playlist set) dictionary.

    Returns a list of human-readable error strings. An empty list means valid.
    """
    errors: list[str] = []

    if not isinstance(data, dict):
        return ["Root-Element muss ein JSON-Objekt (dict) sein."]

    for key in REQUIRED_ROOT_KEYS:
        if key not in data:
            errors.append(f"Pflichtfeld auf Root-Ebene fehlt: '{key}'")

    if "schema_version" in data:
        if data["schema_version"] != SCHEMA_VERSION:
            errors.append(
                f"schema_version muss '{SCHEMA_VERSION}' sein, erhalten: {data['schema_version']!r}"
            )

    exercises = data.get("exercises")
    progressions = data.get("progressions")
    course_templates = data.get("course_templates")

    seen_exercise_ids: set[str] = set()

    # 1. Validate exercises
    if "exercises" in data:
        if not isinstance(exercises, list):
            errors.append("Feld 'exercises' muss eine Liste sein.")
        elif len(exercises) == 0:
            errors.append("Feld 'exercises' darf nicht leer sein.")
        else:
            for idx, ex in enumerate(exercises):
                prefix = f"exercises[{idx}]"
                if not isinstance(ex, dict):
                    errors.append(f"{prefix}: Muss ein JSON-Objekt sein.")
                    continue

                for req_key in REQUIRED_EXERCISE_KEYS:
                    if req_key not in ex:
                        errors.append(f"{prefix}: Pflichtfeld fehlt: '{req_key}'")

                ex_id = ex.get("exercise_id")
                if "exercise_id" in ex:
                    if not _is_non_empty_str(ex_id) or not SNAKE_CASE_RE.fullmatch(ex_id):
                        errors.append(
                            f"{prefix}.exercise_id: Ungültige snake_case ID: {ex_id!r}"
                        )
                    elif ex_id in seen_exercise_ids:
                        errors.append(
                            f"{prefix}.exercise_id: Doppelte exercise_id '{ex_id}'"
                        )
                    else:
                        seen_exercise_ids.add(ex_id)

                if "name_de" in ex:
                    if not _is_non_empty_str(ex["name_de"]):
                        errors.append(f"{prefix}.name_de: Muss ein nicht-leerer String sein.")
                    else:
                        _check_esoteric_field(ex["name_de"], f"{prefix}.name_de", errors)

                if "name_sanskrit" in ex:
                    ns = ex["name_sanskrit"]
                    if ns is not None and not isinstance(ns, str):
                        errors.append(
                            f"{prefix}.name_sanskrit: Muss ein String oder null sein."
                        )
                    elif isinstance(ns, str) and ns.strip():
                        _check_esoteric_field(ns, f"{prefix}.name_sanskrit", errors)

                if "category" in ex:
                    cat = ex["category"]
                    if not isinstance(cat, str) or cat not in ALLOWED_CATEGORIES:
                        errors.append(
                            f"{prefix}.category: Ungültiger Wert {cat!r}. "
                            f"Erlaubt: {sorted(ALLOWED_CATEGORIES)}"
                        )

                if "goals" in ex:
                    goals = ex["goals"]
                    if not isinstance(goals, list) or len(goals) == 0:
                        errors.append(f"{prefix}.goals: Muss eine nicht-leere Liste sein.")
                    else:
                        seen_goals: set[str] = set()
                        for g_idx, goal in enumerate(goals):
                            if not isinstance(goal, str) or goal not in ALLOWED_GOALS:
                                errors.append(
                                    f"{prefix}.goals[{g_idx}]: Ungültiger Wert {goal!r}. "
                                    f"Erlaubt: {sorted(ALLOWED_GOALS)}"
                                )
                            elif goal in seen_goals:
                                errors.append(
                                    f"{prefix}.goals[{g_idx}]: Doppeltes Ziel '{goal}'"
                                )
                            else:
                                seen_goals.add(goal)

                if "target_areas" in ex:
                    areas = ex["target_areas"]
                    if not isinstance(areas, list) or len(areas) == 0:
                        errors.append(
                            f"{prefix}.target_areas: Muss eine nicht-leere Liste sein."
                        )
                    else:
                        for a_idx, area in enumerate(areas):
                            if not _is_non_empty_str(area):
                                errors.append(
                                    f"{prefix}.target_areas[{a_idx}]: Muss ein nicht-leerer String sein."
                                )
                            else:
                                _check_esoteric_field(
                                    area, f"{prefix}.target_areas[{a_idx}]", errors
                                )

                if "difficulty" in ex:
                    diff = ex["difficulty"]
                    if not _is_strict_int(diff) or not (1 <= diff <= 5):
                        errors.append(
                            f"{prefix}.difficulty: Muss eine Ganzzahl von 1 bis 5 sein, erhalten: {diff!r}"
                        )

                if "contraindications" in ex:
                    contras = ex["contraindications"]
                    if not isinstance(contras, list):
                        errors.append(
                            f"{prefix}.contraindications: Muss eine Liste sein."
                        )
                    else:
                        for c_idx, contra in enumerate(contras):
                            if not _is_non_empty_str(contra):
                                errors.append(
                                    f"{prefix}.contraindications[{c_idx}]: Muss ein nicht-leerer String sein."
                                )
                            else:
                                _check_esoteric_field(
                                    contra, f"{prefix}.contraindications[{c_idx}]", errors
                                )

                if "anatomical_cues" in ex:
                    cues = ex["anatomical_cues"]
                    if not isinstance(cues, list) or len(cues) == 0:
                        errors.append(
                            f"{prefix}.anatomical_cues: Muss eine nicht-leere Liste sein."
                        )
                    else:
                        for cue_idx, cue in enumerate(cues):
                            if not _is_non_empty_str(cue):
                                errors.append(
                                    f"{prefix}.anatomical_cues[{cue_idx}]: Muss ein nicht-leerer String sein."
                                )
                            else:
                                _check_esoteric_field(
                                    cue, f"{prefix}.anatomical_cues[{cue_idx}]", errors
                                )

                if "audio_asset_key" in ex:
                    aak = ex["audio_asset_key"]
                    if not _is_non_empty_str(aak) or not SNAKE_CASE_RE.fullmatch(aak):
                        errors.append(
                            f"{prefix}.audio_asset_key: Ungültiger snake_case Key: {aak!r}"
                        )

                if "animation_asset_key" in ex and ex["animation_asset_key"] is not None:
                    ank = ex["animation_asset_key"]
                    if not _is_non_empty_str(ank) or not SNAKE_CASE_RE.fullmatch(ank):
                        errors.append(
                            f"{prefix}.animation_asset_key: Ungültiger snake_case Key: {ank!r}"
                        )

    # 2. Validate progressions
    if "progressions" in data:
        if not isinstance(progressions, list):
            errors.append("Feld 'progressions' muss eine Liste sein.")
        else:
            seen_prog_keys: set[tuple[str, int]] = set()
            for idx, prog in enumerate(progressions):
                prefix = f"progressions[{idx}]"
                if not isinstance(prog, dict):
                    errors.append(f"{prefix}: Muss ein JSON-Objekt sein.")
                    continue

                for req_key in REQUIRED_PROGRESSION_KEYS:
                    if req_key not in prog:
                        errors.append(f"{prefix}: Pflichtfeld fehlt: '{req_key}'")

                p_ex_id = prog.get("exercise_id")
                if "exercise_id" in prog:
                    if not _is_non_empty_str(p_ex_id):
                        errors.append(
                            f"{prefix}.exercise_id: Muss ein nicht-leerer String sein."
                        )
                    elif p_ex_id not in seen_exercise_ids:
                        errors.append(
                            f"{prefix}.exercise_id: Referenzierte Übung '{p_ex_id}' "
                            f"existiert nicht in 'exercises'."
                        )

                week = prog.get("week_number")
                if "week_number" in prog:
                    if not _is_strict_int(week) or week < 1:
                        errors.append(
                            f"{prefix}.week_number: Muss eine Ganzzahl >= 1 sein, erhalten: {week!r}"
                        )

                if (
                    isinstance(p_ex_id, str)
                    and _is_strict_int(week)
                    and p_ex_id in seen_exercise_ids
                ):
                    prog_key = (p_ex_id, week)
                    if prog_key in seen_prog_keys:
                        errors.append(
                            f"{prefix}: Doppelte Progression für ({p_ex_id!r}, Woche {week})"
                        )
                    else:
                        seen_prog_keys.add(prog_key)

                if "duration_seconds" in prog:
                    dur = prog["duration_seconds"]
                    if not _is_strict_int(dur) or dur <= 0:
                        errors.append(
                            f"{prefix}.duration_seconds: Muss eine Ganzzahl > 0 sein, erhalten: {dur!r}"
                        )

                if "breath_ratio" in prog:
                    ratio = prog["breath_ratio"]
                    if not is_valid_breath_ratio(ratio):
                        errors.append(
                            f"{prefix}.breath_ratio: Ungültiges Atemverhältnis {ratio!r} "
                            "(erwartet 'ein-halten-aus', 'ein-halten-aus-leer' mit ein>0 & aus>0, oder null)."
                        )

    # 3. Validate course_templates
    if "course_templates" in data:
        if not isinstance(course_templates, list):
            errors.append("Feld 'course_templates' muss eine Liste sein.")
        else:
            seen_template_ids: set[str] = set()
            for idx, tmpl in enumerate(course_templates):
                prefix = f"course_templates[{idx}]"
                if not isinstance(tmpl, dict):
                    errors.append(f"{prefix}: Muss ein JSON-Objekt sein.")
                    continue

                for req_key in REQUIRED_COURSE_TEMPLATE_KEYS:
                    if req_key not in tmpl:
                        errors.append(f"{prefix}: Pflichtfeld fehlt: '{req_key}'")

                t_id = tmpl.get("template_id")
                if "template_id" in tmpl:
                    if not _is_non_empty_str(t_id) or not SNAKE_CASE_RE.fullmatch(t_id):
                        errors.append(
                            f"{prefix}.template_id: Ungültige snake_case ID: {t_id!r}"
                        )
                    elif t_id in seen_template_ids:
                        errors.append(
                            f"{prefix}.template_id: Doppelte template_id '{t_id}'"
                        )
                    else:
                        seen_template_ids.add(t_id)

                if "week_number" in tmpl:
                    t_week = tmpl["week_number"]
                    if not _is_strict_int(t_week) or t_week < 1:
                        errors.append(
                            f"{prefix}.week_number: Muss eine Ganzzahl >= 1 sein, erhalten: {t_week!r}"
                        )

                if "session_focus" in tmpl:
                    focus = tmpl["session_focus"]
                    if not _is_non_empty_str(focus):
                        errors.append(
                            f"{prefix}.session_focus: Muss ein nicht-leerer String sein."
                        )
                    else:
                        _check_esoteric_field(focus, f"{prefix}.session_focus", errors)

                if "exercise_ids" in tmpl:
                    ex_ids = tmpl["exercise_ids"]
                    if not isinstance(ex_ids, list) or len(ex_ids) == 0:
                        errors.append(
                            f"{prefix}.exercise_ids: Muss eine nicht-leere Liste sein."
                        )
                    else:
                        for e_idx, ref_id in enumerate(ex_ids):
                            if not _is_non_empty_str(ref_id):
                                errors.append(
                                    f"{prefix}.exercise_ids[{e_idx}]: Muss ein nicht-leerer String sein."
                                )
                            elif ref_id not in seen_exercise_ids:
                                errors.append(
                                    f"{prefix}.exercise_ids[{e_idx}]: Referenzierte Übung "
                                    f"'{ref_id}' existiert nicht in 'exercises'."
                                )

    return errors


def validate_file(path: Path) -> list[str]:
    """Load and validate a single JSON file. Returns a list of error strings."""
    if not path.exists():
        return [f"Datei nicht gefunden: {path}"]
    if not path.is_file():
        return [f"Pfad ist keine reguläre Datei: {path}"]
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        return [f"Datei konnte nicht gelesen werden ({path}): {exc}"]

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        return [f"Ungültiges JSON in {path}: {exc}"]

    return validate_knowledge_base(data)


def discover_default_targets(pipeline_dir: Path) -> list[Path]:
    """Collect default JSON files to validate: sets/*.json and yoga_knowledge_base.json."""
    targets: list[Path] = []
    sets_dir = pipeline_dir / "sets"
    if sets_dir.is_dir():
        targets.extend(sorted(sets_dir.glob("*.json")))
    master_file = pipeline_dir / "yoga_knowledge_base.json"
    if master_file.is_file():
        targets.append(master_file)
    return targets


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Prüft Einzel-Sets (pipeline/sets/*.json) und/oder "
            "pipeline/yoga_knowledge_base.json gegen DATA_CONTRACT.md."
        )
    )
    parser.add_argument(
        "paths",
        nargs="*",
        type=Path,
        help=(
            "Pfade zu JSON-Dateien oder Verzeichnissen. "
            "Ohne Angabe werden pipeline/sets/*.json und pipeline/yoga_knowledge_base.json geprüft."
        ),
    )
    return parser


def resolve_input_paths(raw_paths: list[Path], pipeline_dir: Path) -> list[Path]:
    """Expand directories into sorted *.json files or fall back to default targets."""
    if not raw_paths:
        return discover_default_targets(pipeline_dir)

    resolved: list[Path] = []
    for p in raw_paths:
        if p.is_dir():
            resolved.extend(sorted(p.glob("*.json")))
        else:
            resolved.append(p)
    return resolved


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    pipeline_dir = Path(__file__).resolve().parent

    targets = resolve_input_paths(args.paths, pipeline_dir)
    if not targets:
        print(
            "Fehler: Keine JSON-Dateien zur Validierung gefunden.",
            file=sys.stderr,
        )
        return 1

    has_errors = False
    for target in targets:
        errors = validate_file(target)
        if errors:
            has_errors = True
            print(f"[FAIL] {target} ({len(errors)} Fehler):", file=sys.stderr)
            for err in errors:
                print(f"  - {err}", file=sys.stderr)
        else:
            print(f"[OK]   {target}")

    return 1 if has_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
