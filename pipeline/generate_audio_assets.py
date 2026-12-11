#!/usr/bin/env python3
"""Offline Audio Asset & TTS Batch Generator (Phase 3: P3.1 & P3.3).

Generates all local offline audio assets for the mobile app (`apps/mobile/assets/audio/`):

1. **Synthesized Breath & Session Cues (P3.3)** in `apps/mobile/assets/audio/cues/`:
   Pure Python synthesis (`wave`, `math`, `struct` — zero external audio dependencies)
   producing five warm, gentle, click-free `.wav` tones with smooth Hann fade-in and
   cosine/exponential fade-out:
   - `cue_inhale.wav`      (gentle rising warm tone)
   - `cue_hold.wav`        (calm, neutral centered tone)
   - `cue_exhale.wav`      (gentle descending grounding tone)
   - `cue_transition.wav`  (warm two-note chime for exercise transitions)
   - `cue_complete.wav`    (calm warm triad completion chime)

2. **Batch TTS Voice Announcements (P3.1)** in `apps/mobile/assets/audio/voice/`:
   Reads `pipeline/yoga_knowledge_base.json` and produces concise, sober German voice
   announcements for every exercise (`audio_asset_key`) plus 4 standard breath cues
   (`voice_inhale`, `voice_hold`, `voice_exhale`, `voice_pause`).
   Supports `--provider`:
   - `piper`  (default: local offline `piper` CLI on Pop!_OS / Linux)
   - `openai` (optional via `OPENAI_API_KEY` env var — never hardcoded)
   - `mock`   (tiny valid silent `.wav` placeholders for dev/CI when Piper is not installed)

3. **TypeScript Asset Manifest** at `apps/mobile/assets/audio/audioManifest.ts`:
   Static `require(...)` map for Metro/Expo bundler with strict TypeScript types so P3.2
   (`react-native-track-player`) can load every cue and voice clip cleanly offline.

All asset generation is **idempotent & incremental**: existing non-empty `.wav` files are
skipped unless `--force` is passed.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

# ---------------------------------------------------------------------------
# Constants & Defaults
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_KB_PATH = REPO_ROOT / "pipeline" / "yoga_knowledge_base.json"
DEFAULT_AUDIO_DIR = REPO_ROOT / "apps" / "mobile" / "assets" / "audio"

CUE_SAMPLE_RATE = 44_100
MOCK_VOICE_SAMPLE_RATE = 16_000
MOCK_VOICE_DURATION_SEC = 0.08
SAMPLE_WIDTH_BYTES = 2  # 16-bit signed PCM
MAX_INT16 = 32_767

CUE_KEYS: tuple[str, ...] = (
    "cue_inhale",
    "cue_hold",
    "cue_exhale",
    "cue_transition",
    "cue_complete",
)

STANDARD_VOICE_PROMPTS: dict[str, str] = {
    "voice_inhale": "Ruhig einatmen.",
    "voice_hold": "Atem ruhig halten.",
    "voice_exhale": "Langsam ausatmen.",
    "voice_pause": "Kurze Atempause.",
}

VALID_PROVIDERS: tuple[str, ...] = ("piper", "openai", "mock")
VALID_ASSET_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9_]*$")

OPENAI_SPEECH_URL = "https://api.openai.com/v1/audio/speech"
DEFAULT_OPENAI_MODEL = "gpt-4o-mini-tts"
DEFAULT_OPENAI_VOICE = "onyx"


@dataclass
class GenerationSummary:
    """Counts and diagnostics for an audio asset generation run."""

    cues_generated: int = 0
    cues_skipped: int = 0
    voice_generated: int = 0
    voice_skipped: int = 0
    total_exercise_voices: int = 0
    total_standard_voices: int = 0
    manifest_path: Path | None = None
    generated_files: list[Path] = field(default_factory=list)
    skipped_files: list[Path] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Low-level WAV & DSP Helpers (Pure Python Stdlib)
# ---------------------------------------------------------------------------


def _hann_fade_in(index: int, fade_samples: int) -> float:
    """Smooth raised-cosine fade-in from 0.0 to 1.0."""
    if fade_samples <= 0 or index >= fade_samples:
        return 1.0
    if index <= 0:
        return 0.0
    return 0.5 * (1.0 - math.cos(math.pi * index / fade_samples))


def _hann_fade_out(index: int, total_samples: int, fade_samples: int) -> float:
    """Smooth raised-cosine fade-out from 1.0 down to exact 0.0 at final sample."""
    if total_samples <= 1:
        return 0.0
    if index >= total_samples - 1:
        return 0.0
    if fade_samples <= 0:
        return 1.0
    remaining = (total_samples - 1) - index
    if remaining >= fade_samples:
        return 1.0
    return 0.5 * (1.0 - math.cos(math.pi * remaining / fade_samples))


def _warm_overtone_sample(phase: float, harmonic2: float, harmonic3: float, decay_factor: float) -> float:
    """Blend fundamental sine with gentle, faster-decaying warm overtones."""
    # Higher harmonics fade slightly faster for a soft, organic acoustic decay.
    h2_weight = harmonic2 * (0.4 + 0.6 * decay_factor)
    h3_weight = harmonic3 * (0.2 + 0.8 * decay_factor * decay_factor)
    norm = 1.0 + harmonic2 + harmonic3
    value = (
        math.sin(phase)
        + h2_weight * math.sin(2.0 * phase)
        + h3_weight * math.sin(3.0 * phase)
    )
    return value / norm


def _render_glide_tone(
    duration_sec: float,
    start_freq: float,
    end_freq: float,
    *,
    sample_rate: int = CUE_SAMPLE_RATE,
    amplitude: float = 0.58,
    harmonic2: float = 0.22,
    harmonic3: float = 0.05,
    fade_in_sec: float = 0.035,
    fade_out_sec: float = 0.18,
    decay_rate: float = 1.8,
) -> list[float]:
    """Synthesize a warm, click-free single tone with smooth cosine frequency glide."""
    total_samples = max(2, int(round(duration_sec * sample_rate)))
    fade_in_samples = int(round(fade_in_sec * sample_rate))
    fade_out_samples = int(round(fade_out_sec * sample_rate))

    samples: list[float] = []
    phase = 0.0
    denom = max(1, total_samples - 1)

    for i in range(total_samples):
        progress = i / denom
        # Smooth S-curve (cosine) interpolation between start and end frequency
        ease = 0.5 * (1.0 - math.cos(math.pi * progress))
        freq = start_freq + (end_freq - start_freq) * ease
        phase += 2.0 * math.pi * freq / sample_rate

        decay = math.exp(-decay_rate * progress)
        env = (
            _hann_fade_in(i, fade_in_samples)
            * _hann_fade_out(i, total_samples, fade_out_samples)
            * decay
        )
        raw = _warm_overtone_sample(phase, harmonic2, harmonic3, decay)
        samples.append(amplitude * env * raw)

    # Guarantee click-free endpoints
    samples[0] = 0.0
    samples[-1] = 0.0
    return samples


def _render_note_layer(
    buffer: list[float],
    start_sec: float,
    duration_sec: float,
    freq: float,
    *,
    sample_rate: int = CUE_SAMPLE_RATE,
    amplitude: float = 0.42,
    harmonic2: float = 0.20,
    harmonic3: float = 0.04,
    fade_in_sec: float = 0.025,
    fade_out_sec: float = 0.22,
    decay_rate: float = 2.6,
) -> None:
    """Mix a single warm acoustic note additively into an existing sample buffer."""
    start_idx = max(0, int(round(start_sec * sample_rate)))
    note_samples = max(2, int(round(duration_sec * sample_rate)))
    fade_in_samples = int(round(fade_in_sec * sample_rate))
    fade_out_samples = int(round(fade_out_sec * sample_rate))
    phase_step = 2.0 * math.pi * freq / sample_rate
    denom = max(1, note_samples - 1)

    for i in range(note_samples):
        target = start_idx + i
        if target >= len(buffer):
            break
        progress = i / denom
        decay = math.exp(-decay_rate * progress)
        env = (
            _hann_fade_in(i, fade_in_samples)
            * _hann_fade_out(i, note_samples, fade_out_samples)
            * decay
        )
        phase = i * phase_step
        raw = _warm_overtone_sample(phase, harmonic2, harmonic3, decay)
        buffer[target] += amplitude * env * raw


def _soft_normalize(samples: list[float], max_peak: float = 0.72) -> list[float]:
    """Scale samples down smoothly if combined layers exceed max_peak (zero clipping)."""
    peak = max((abs(s) for s in samples), default=0.0)
    if peak > max_peak and peak > 0.0:
        scale = max_peak / peak
        samples = [s * scale for s in samples]
    if samples:
        samples[0] = 0.0
        samples[-1] = 0.0
    return samples


def synthesize_cue_samples(cue_key: str, sample_rate: int = CUE_SAMPLE_RATE) -> list[float]:
    """Synthesize normalized [-1.0, 1.0] mono float samples for one of the 5 breath cues."""
    if cue_key == "cue_inhale":
        # Warm, gently rising major third (C4 -> E4)
        return _render_glide_tone(
            duration_sec=0.55,
            start_freq=261.63,
            end_freq=329.63,
            sample_rate=sample_rate,
            amplitude=0.60,
            harmonic2=0.22,
            harmonic3=0.05,
            fade_in_sec=0.04,
            fade_out_sec=0.18,
            decay_rate=1.3,
        )

    if cue_key == "cue_hold":
        # Calm, neutral, centered acoustic pulse (D4)
        return _render_glide_tone(
            duration_sec=0.38,
            start_freq=293.66,
            end_freq=293.66,
            sample_rate=sample_rate,
            amplitude=0.55,
            harmonic2=0.16,
            harmonic3=0.03,
            fade_in_sec=0.03,
            fade_out_sec=0.16,
            decay_rate=2.0,
        )

    if cue_key == "cue_exhale":
        # Soft, grounding descending glide (E4 -> B3)
        return _render_glide_tone(
            duration_sec=0.65,
            start_freq=329.63,
            end_freq=246.94,
            sample_rate=sample_rate,
            amplitude=0.58,
            harmonic2=0.20,
            harmonic3=0.04,
            fade_in_sec=0.04,
            fade_out_sec=0.24,
            decay_rate=1.6,
        )

    if cue_key == "cue_transition":
        # Warm two-note chime (D4 -> G4) for exercise change
        total_samples = int(round(0.90 * sample_rate))
        buf = [0.0] * total_samples
        _render_note_layer(
            buf,
            start_sec=0.0,
            duration_sec=0.48,
            freq=293.66,
            sample_rate=sample_rate,
            amplitude=0.50,
            harmonic2=0.20,
            harmonic3=0.04,
            fade_in_sec=0.025,
            fade_out_sec=0.20,
            decay_rate=2.4,
        )
        _render_note_layer(
            buf,
            start_sec=0.24,
            duration_sec=0.66,
            freq=392.00,
            sample_rate=sample_rate,
            amplitude=0.54,
            harmonic2=0.22,
            harmonic3=0.04,
            fade_in_sec=0.03,
            fade_out_sec=0.26,
            decay_rate=2.1,
        )
        return _soft_normalize(buf, max_peak=0.68)

    if cue_key == "cue_complete":
        # Calm, grounded completion triad (C4 -> E4 -> G4)
        total_samples = int(round(1.30 * sample_rate))
        buf = [0.0] * total_samples
        triad = (
            (0.00, 1.15, 261.63, 0.42),
            (0.15, 1.08, 329.63, 0.40),
            (0.30, 1.00, 392.00, 0.44),
        )
        for start_sec, dur_sec, freq, amp in triad:
            _render_note_layer(
                buf,
                start_sec=start_sec,
                duration_sec=dur_sec,
                freq=freq,
                sample_rate=sample_rate,
                amplitude=amp,
                harmonic2=0.18,
                harmonic3=0.04,
                fade_in_sec=0.03,
                fade_out_sec=0.35,
                decay_rate=1.9,
            )
        return _soft_normalize(buf, max_peak=0.70)

    raise ValueError(f"Unbekannter Cue-Schlüssel: {cue_key!r}. Erlaubt: {', '.join(CUE_KEYS)}")


def write_pcm_wav(
    output_path: Path,
    samples: Sequence[float],
    sample_rate: int = CUE_SAMPLE_RATE,
) -> None:
    """Write mono 16-bit signed PCM WAV atomically to `output_path`."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pcm_values = [
        max(-MAX_INT16, min(MAX_INT16, int(round(sample * MAX_INT16))))
        for sample in samples
    ]
    pcm_bytes = struct.pack(f"<{len(pcm_values)}h", *pcm_values)

    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{output_path.stem}_",
        suffix=".wav.tmp",
        dir=str(output_path.parent),
    )
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with wave.open(str(tmp_path), "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(SAMPLE_WIDTH_BYTES)
            wav_file.setframerate(sample_rate)
            wav_file.writeframes(pcm_bytes)
        os.chmod(tmp_path, 0o644)
        tmp_path.replace(output_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def write_silent_wav(
    output_path: Path,
    duration_sec: float = MOCK_VOICE_DURATION_SEC,
    sample_rate: int = MOCK_VOICE_SAMPLE_RATE,
) -> None:
    """Write a compact valid silent mono 16-bit PCM WAV file (for `--provider mock`)."""
    num_samples = max(1, int(round(duration_sec * sample_rate)))
    write_pcm_wav(output_path, [0.0] * num_samples, sample_rate=sample_rate)


def is_valid_existing_wav(path: Path) -> bool:
    """Return True if `path` exists and is a non-empty readable WAV file."""
    if not path.is_file() or path.stat().st_size == 0:
        return False
    try:
        with wave.open(str(path), "rb") as wav_file:
            return wav_file.getnframes() > 0 and wav_file.getframerate() > 0
    except (wave.Error, OSError):
        return False


# ---------------------------------------------------------------------------
# Knowledge Base & Speech Script Helpers
# ---------------------------------------------------------------------------


def load_exercises_from_kb(kb_path: Path) -> list[dict[str, Any]]:
    """Load and validate exercises list from `yoga_knowledge_base.json`."""
    if not kb_path.is_file():
        raise FileNotFoundError(f"Wissensdatenbank nicht gefunden: {kb_path}")

    raw = json.loads(kb_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("exercises"), list):
        raise ValueError(f"Ungültiges Wissensdatenbank-Format in {kb_path}: 'exercises'-Liste fehlt.")

    exercises: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for idx, entry in enumerate(raw["exercises"]):
        if not isinstance(entry, dict):
            raise ValueError(f"Ungültiger Eintrag in exercises[{idx}]: Objekt erwartet.")
        asset_key = entry.get("audio_asset_key")
        if not isinstance(asset_key, str) or not VALID_ASSET_KEY_RE.match(asset_key):
            raise ValueError(
                f"Ungültiger audio_asset_key in exercises[{idx}]: {asset_key!r} "
                "(erwartet: snake_case aus a-z, 0-9, _)."
            )
        if asset_key in STANDARD_VOICE_PROMPTS:
            raise ValueError(
                f"Kollision: audio_asset_key {asset_key!r} überschneidet sich mit Standard-Atemansagen."
            )
        if asset_key in seen_keys:
            raise ValueError(f"Doppelter audio_asset_key gefunden: {asset_key!r}")
        seen_keys.add(asset_key)
        exercises.append(entry)

    return exercises


def build_exercise_announcement_text(exercise: Mapping[str, Any], max_cues: int = 2) -> str:
    """Build a concise, sober German spoken announcement from exercise name + key anatomical cues."""
    name_de = str(exercise.get("name_de") or "").strip()
    if not name_de:
        raise ValueError(
            f"Übung {exercise.get('exercise_id', '<unbekannt>')!r} besitzt keinen gültigen 'name_de'."
        )

    def _ensure_period(text: str) -> str:
        cleaned = re.sub(r"\s+", " ", text).strip()
        if not cleaned:
            return ""
        if cleaned[-1] not in ".!?":
            cleaned += "."
        return cleaned

    parts: list[str] = [_ensure_period(name_de)]
    cues = exercise.get("anatomical_cues")
    if isinstance(cues, list):
        added = 0
        for cue in cues:
            if added >= max_cues:
                break
            if isinstance(cue, str):
                cleaned = _ensure_period(cue)
                if cleaned:
                    parts.append(cleaned)
                    added += 1

    return " ".join(parts)


# ---------------------------------------------------------------------------
# TTS Providers (`piper`, `openai`, `mock`)
# ---------------------------------------------------------------------------


def synthesize_voice_mock(text: str, output_path: Path) -> None:
    """Create a tiny valid silent WAV placeholder for local dev/tests."""
    if not text.strip():
        raise ValueError("Leerer Ansagetext für TTS nicht zulässig.")
    write_silent_wav(output_path)


def synthesize_voice_piper(
    text: str,
    output_path: Path,
    *,
    piper_bin: str = "piper",
    piper_model: str | None = None,
) -> None:
    """Synthesize speech offline via local `piper` CLI into `output_path`."""
    if not text.strip():
        raise ValueError("Leerer Ansagetext für Piper-TTS nicht zulässig.")

    model_path = piper_model or os.environ.get("PIPER_MODEL_PATH")
    if not model_path:
        raise RuntimeError(
            "Kein Piper-Sprachmodell angegeben. Übergib --piper-model /pfad/zu/de_DE-thorsten-high.onnx "
            "oder setze die Umgebungsvariable PIPER_MODEL_PATH (oder nutze --provider mock)."
        )

    if not Path(model_path).is_file():
        raise FileNotFoundError(f"Piper-Modell-Datei nicht gefunden: {model_path}")

    resolved_bin = shutil.which(piper_bin)
    if resolved_bin is None and not Path(piper_bin).is_file():
        raise RuntimeError(
            f"Piper-CLI '{piper_bin}' wurde im PATH nicht gefunden. "
            "Installiere Piper (siehe README.md) oder nutze --provider mock."
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{output_path.stem}_",
        suffix=".wav.tmp",
        dir=str(output_path.parent),
    )
    os.close(fd)
    tmp_path = Path(tmp_name)

    cmd = [
        resolved_bin or piper_bin,
        "--model",
        str(model_path),
        "--output_file",
        str(tmp_path),
    ]
    try:
        completed = subprocess.run(
            cmd,
            input=text.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )
        if completed.returncode != 0:
            stderr_msg = completed.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(
                f"Piper-CLI fehlgeschlagen (Exit-Code {completed.returncode}): {stderr_msg}"
            )
        if not is_valid_existing_wav(tmp_path):
            raise RuntimeError(f"Piper-CLI hat keine gültige WAV-Datei erzeugt: {tmp_path}")
        os.chmod(tmp_path, 0o644)
        tmp_path.replace(output_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def synthesize_voice_openai(
    text: str,
    output_path: Path,
    *,
    api_key: str | None = None,
    model: str = DEFAULT_OPENAI_MODEL,
    voice: str = DEFAULT_OPENAI_VOICE,
    timeout_sec: float = 60.0,
) -> None:
    """Synthesize speech via OpenAI Audio Speech API using `OPENAI_API_KEY` from env."""
    if not text.strip():
        raise ValueError("Leerer Ansagetext für OpenAI-TTS nicht zulässig.")

    resolved_key = api_key if api_key is not None else os.environ.get("OPENAI_API_KEY", "").strip()
    if not resolved_key:
        raise RuntimeError(
            "Umgebungsvariable OPENAI_API_KEY ist nicht gesetzt. "
            "Setze OPENAI_API_KEY für --provider openai oder nutze lokal --provider piper / --provider mock."
        )

    payload = json.dumps(
        {
            "model": model,
            "voice": voice,
            "input": text,
            "response_format": "wav",
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        OPENAI_SPEECH_URL,
        data=payload,
        headers={
            "Authorization": f"Bearer {resolved_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{output_path.stem}_",
        suffix=".wav.tmp",
        dir=str(output_path.parent),
    )
    os.close(fd)
    tmp_path = Path(tmp_name)

    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as response:
            audio_bytes = response.read()
        tmp_path.write_bytes(audio_bytes)
        if not is_valid_existing_wav(tmp_path):
            raise RuntimeError("OpenAI-TTS lieferte keine gültige WAV-Datei zurück.")
        os.chmod(tmp_path, 0o644)
        tmp_path.replace(output_path)
    except urllib.error.HTTPError as exc:
        tmp_path.unlink(missing_ok=True)
        raise RuntimeError(f"OpenAI-TTS HTTP-Fehler {exc.code}: {exc.reason}") from exc
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


# ---------------------------------------------------------------------------
# TypeScript Manifest Generator (`audioManifest.ts`)
# ---------------------------------------------------------------------------


def render_audio_manifest_ts(
    cue_keys: Sequence[str],
    standard_voice_keys: Sequence[str],
    exercise_voice_keys: Sequence[str],
) -> str:
    """Render deterministic, strictly-typed Expo/Metro `audioManifest.ts` source."""
    sorted_cues = list(cue_keys)
    sorted_std_voices = list(standard_voice_keys)
    sorted_exercise_voices = sorted(set(exercise_voice_keys))

    def _quote_list(items: Sequence[str]) -> str:
        return "\n".join(f'  "{item}",' for item in items)

    def _require_entries(items: Sequence[str], subdir: str) -> str:
        return "\n".join(
            f'  {item}: require("./{subdir}/{item}.wav") as AudioAssetSource,'
            for item in items
        )

    lines = [
        "// AUTO-GENERATED by pipeline/generate_audio_assets.py — DO NOT EDIT MANUALLY.",
        "// Static require(...) calls allow Expo/Metro to bundle all offline audio assets.",
        "",
        "export type AudioAssetSource = number;",
        "",
        "export const CUE_AUDIO_KEYS = [",
        _quote_list(sorted_cues),
        "] as const;",
        "",
        "export type CueAudioKey = (typeof CUE_AUDIO_KEYS)[number];",
        "",
        "export const STANDARD_VOICE_KEYS = [",
        _quote_list(sorted_std_voices),
        "] as const;",
        "",
        "export type StandardVoiceKey = (typeof STANDARD_VOICE_KEYS)[number];",
        "",
        "export const EXERCISE_VOICE_KEYS = [",
        _quote_list(sorted_exercise_voices),
        "] as const;",
        "",
        "export type ExerciseVoiceKey = (typeof EXERCISE_VOICE_KEYS)[number];",
        "",
        "export type VoiceAudioKey = StandardVoiceKey | ExerciseVoiceKey;",
        "",
        "export const CUE_AUDIO_MANIFEST: Readonly<Record<CueAudioKey, AudioAssetSource>> = {",
        _require_entries(sorted_cues, "cues"),
        "};",
        "",
        "export const VOICE_AUDIO_MANIFEST: Readonly<Record<VoiceAudioKey, AudioAssetSource>> = {",
        _require_entries(sorted_std_voices, "voice"),
        _require_entries(sorted_exercise_voices, "voice"),
        "};",
        "",
        "export const AUDIO_MANIFEST = {",
        "  cues: CUE_AUDIO_MANIFEST,",
        "  voice: VOICE_AUDIO_MANIFEST,",
        "} as const;",
        "",
        "export function getCueAudioAsset(key: CueAudioKey): AudioAssetSource {",
        "  return CUE_AUDIO_MANIFEST[key];",
        "}",
        "",
        "export function getVoiceAudioAsset(key: string): AudioAssetSource | null {",
        "  if (Object.prototype.hasOwnProperty.call(VOICE_AUDIO_MANIFEST, key)) {",
        "    return VOICE_AUDIO_MANIFEST[key as VoiceAudioKey];",
        "  }",
        "  return null;",
        "}",
        "",
    ]
    return "\n".join(lines)


def write_audio_manifest(
    audio_dir: Path,
    cue_keys: Sequence[str],
    standard_voice_keys: Sequence[str],
    exercise_voice_keys: Sequence[str],
) -> Path:
    """Write `audioManifest.ts` into `audio_dir`."""
    audio_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = audio_dir / "audioManifest.ts"
    content = render_audio_manifest_ts(cue_keys, standard_voice_keys, exercise_voice_keys)
    manifest_path.write_text(content, encoding="utf-8")
    return manifest_path


# ---------------------------------------------------------------------------
# High-Level Orchestrator
# ---------------------------------------------------------------------------


def generate_audio_assets(
    *,
    kb_path: Path = DEFAULT_KB_PATH,
    audio_dir: Path = DEFAULT_AUDIO_DIR,
    provider: str = "piper",
    force: bool = False,
    piper_bin: str = "piper",
    piper_model: str | None = None,
    openai_model: str = DEFAULT_OPENAI_MODEL,
    openai_voice: str = DEFAULT_OPENAI_VOICE,
    voice_synthesizer: Callable[[str, Path], None] | None = None,
) -> GenerationSummary:
    """Generate cue WAVs, TTS voice WAVs, and `audioManifest.ts` idempotently."""
    if provider not in VALID_PROVIDERS:
        raise ValueError(
            f"Ungültiger Provider {provider!r}. Erlaubt: {', '.join(VALID_PROVIDERS)}"
        )

    exercises = load_exercises_from_kb(kb_path)
    cues_dir = audio_dir / "cues"
    voice_dir = audio_dir / "voice"
    cues_dir.mkdir(parents=True, exist_ok=True)
    voice_dir.mkdir(parents=True, exist_ok=True)

    summary = GenerationSummary(
        total_exercise_voices=len(exercises),
        total_standard_voices=len(STANDARD_VOICE_PROMPTS),
    )

    # 1. Synthesize the 5 breath & session cues (P3.3)
    for cue_key in CUE_KEYS:
        cue_path = cues_dir / f"{cue_key}.wav"
        if not force and is_valid_existing_wav(cue_path):
            summary.cues_skipped += 1
            summary.skipped_files.append(cue_path)
            continue
        samples = synthesize_cue_samples(cue_key, sample_rate=CUE_SAMPLE_RATE)
        write_pcm_wav(cue_path, samples, sample_rate=CUE_SAMPLE_RATE)
        summary.cues_generated += 1
        summary.generated_files.append(cue_path)

    # 2. Select TTS synthesizer function (P3.1)
    if voice_synthesizer is not None:
        synth_fn = voice_synthesizer
    elif provider == "mock":
        synth_fn = synthesize_voice_mock
    elif provider == "piper":
        synth_fn = lambda text, out_path: synthesize_voice_piper(
            text,
            out_path,
            piper_bin=piper_bin,
            piper_model=piper_model,
        )
    else:  # provider == "openai"
        synth_fn = lambda text, out_path: synthesize_voice_openai(
            text,
            out_path,
            model=openai_model,
            voice=openai_voice,
        )

    # 3. Generate standard breath voice cues + all exercise announcements
    voice_items: list[tuple[str, str]] = list(STANDARD_VOICE_PROMPTS.items())
    exercise_keys: list[str] = []
    for exercise in sorted(exercises, key=lambda e: str(e["audio_asset_key"])):
        asset_key = str(exercise["audio_asset_key"])
        exercise_keys.append(asset_key)
        voice_items.append((asset_key, build_exercise_announcement_text(exercise)))

    for voice_key, prompt_text in voice_items:
        voice_path = voice_dir / f"{voice_key}.wav"
        if not force and is_valid_existing_wav(voice_path):
            summary.voice_skipped += 1
            summary.skipped_files.append(voice_path)
            continue
        synth_fn(prompt_text, voice_path)
        summary.voice_generated += 1
        summary.generated_files.append(voice_path)

    # 4. Write TypeScript manifest for Expo/Metro bundler
    summary.manifest_path = write_audio_manifest(
        audio_dir=audio_dir,
        cue_keys=CUE_KEYS,
        standard_voice_keys=tuple(STANDARD_VOICE_PROMPTS.keys()),
        exercise_voice_keys=exercise_keys,
    )
    return summary


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------


def build_arg_parser() -> argparse.ArgumentParser:
    """Create CLI argument parser for `generate_audio_assets.py`."""
    parser = argparse.ArgumentParser(
        description=(
            "Generiert lokale Takt-Signale (reine Python-Synthese), "
            "Batch-TTS-Sprachansagen und das TypeScript-Manifest (audioManifest.ts)."
        )
    )
    parser.add_argument(
        "--provider",
        choices=VALID_PROVIDERS,
        default="piper",
        help="TTS-Provider für Sprachansagen (Standard: piper; Optionen: piper, openai, mock).",
    )
    parser.add_argument(
        "--kb",
        type=Path,
        default=DEFAULT_KB_PATH,
        help=f"Pfad zur Wissensdatenbank (Standard: {DEFAULT_KB_PATH}).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=DEFAULT_AUDIO_DIR,
        help=f"Zielverzeichnis für cues/, voice/ und audioManifest.ts (Standard: {DEFAULT_AUDIO_DIR}).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Überschreibt bereits vorhandene Audiodateien statt sie zu überspringen.",
    )
    parser.add_argument(
        "--piper-bin",
        default="piper",
        help="Pfad oder Name des lokalen Piper-CLI-Binaries (Standard: piper).",
    )
    parser.add_argument(
        "--piper-model",
        default=None,
        help="Pfad zur lokalen Piper-.onnx-Stimmdatei (alternativ Env-Var PIPER_MODEL_PATH).",
    )
    parser.add_argument(
        "--openai-model",
        default=DEFAULT_OPENAI_MODEL,
        help=f"OpenAI-TTS-Modell bei --provider openai (Standard: {DEFAULT_OPENAI_MODEL}).",
    )
    parser.add_argument(
        "--openai-voice",
        default=DEFAULT_OPENAI_VOICE,
        help=f"OpenAI-TTS-Stimme bei --provider openai (Standard: {DEFAULT_OPENAI_VOICE}).",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint returning exit code 0 on success, 1 on error."""
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        summary = generate_audio_assets(
            kb_path=args.kb,
            audio_dir=args.out_dir,
            provider=args.provider,
            force=args.force,
            piper_bin=args.piper_bin,
            piper_model=args.piper_model,
            openai_model=args.openai_model,
            openai_voice=args.openai_voice,
        )
    except Exception as exc:
        print(f"Fehler bei der Audio-Generierung: {exc}", file=sys.stderr)
        return 1

    print(
        f"Audio-Assets erfolgreich verarbeitet (Provider: {args.provider}):\n"
        f"  Takt-Signale (cues):  {summary.cues_generated} erzeugt, {summary.cues_skipped} übersprungen\n"
        f"  Sprach-Ansagen:       {summary.voice_generated} erzeugt, {summary.voice_skipped} übersprungen "
        f"({summary.total_standard_voices} Standard + {summary.total_exercise_voices} Übungen)\n"
        f"  Manifest geschrieben: {summary.manifest_path}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
