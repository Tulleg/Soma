"""Automated pytest QA suite for `pipeline/generate_audio_assets.py` (P3.1 & P3.3)."""

from __future__ import annotations

import io
import json
import math
import os
import re
import struct
import wave
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

import pytest

from pipeline import generate_audio_assets as gen
from pipeline import validate_kb


REPO_ROOT = Path(__file__).resolve().parent.parent.parent
REAL_KB_PATH = REPO_ROOT / "pipeline" / "yoga_knowledge_base.json"
REAL_AUDIO_DIR = REPO_ROOT / "apps" / "mobile" / "assets" / "audio"


def _read_wav_info(path: Path) -> tuple[int, int, int, int, list[int]]:
    """Return (channels, sampwidth, framerate, nframes, int16_samples) from a WAV file."""
    with wave.open(str(path), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        framerate = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)
    samples = list(struct.unpack(f"<{nframes * channels}h", raw))
    return channels, sampwidth, framerate, nframes, samples


def _make_sample_kb(exercises: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "schema_version": "1.0.0",
        "exercises": exercises,
        "progressions": [],
        "course_templates": [],
    }


def _make_wav_bytes(num_samples: int = 800, sample_rate: int = 16_000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(struct.pack(f"<{num_samples}h", *([0] * num_samples)))
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 1. Pure-Python Cue Synthesis (P3.3)
# ---------------------------------------------------------------------------


class TestCueSynthesis:
    @pytest.mark.parametrize("cue_key", gen.CUE_KEYS)
    def test_each_cue_produces_valid_wav_header_duration_and_soft_envelope(
        self, tmp_path: Path, cue_key: str
    ) -> None:
        out_path = tmp_path / f"{cue_key}.wav"
        samples = gen.synthesize_cue_samples(cue_key)
        gen.write_pcm_wav(out_path, samples)

        assert out_path.is_file()
        assert out_path.read_bytes()[:4] == b"RIFF"
        assert out_path.read_bytes()[8:12] == b"WAVE"

        channels, sampwidth, framerate, nframes, pcm = _read_wav_info(out_path)
        duration_sec = nframes / framerate

        assert channels == 1
        assert sampwidth == 2
        assert framerate == gen.CUE_SAMPLE_RATE
        assert 0.25 <= duration_sec <= 2.0

        # Non-zero acoustic signal without harsh digital clipping
        rms = math.sqrt(sum(s * s for s in pcm) / len(pcm))
        peak = max(abs(s) for s in pcm)
        assert rms > 500
        assert peak < gen.MAX_INT16

        # Click-free endpoints (smooth fade-in & fade-out to zero)
        assert pcm[0] == 0
        assert pcm[-1] == 0
        # First 5ms and last 5ms should stay well below peak amplitude
        edge_len = int(0.005 * framerate)
        assert max(abs(s) for s in pcm[:edge_len]) < peak * 0.25
        assert max(abs(s) for s in pcm[-edge_len:]) < peak * 0.25

    def test_cues_have_distinct_acoustic_profiles(self) -> None:
        rendered = {key: gen.synthesize_cue_samples(key) for key in gen.CUE_KEYS}
        # Complete chime should be longest; hold cue should be shortest
        assert len(rendered["cue_complete"]) > len(rendered["cue_transition"])
        assert len(rendered["cue_hold"]) < len(rendered["cue_inhale"])
        assert len(rendered["cue_hold"]) < len(rendered["cue_exhale"])
        assert rendered["cue_inhale"] != rendered["cue_exhale"]

    def test_unknown_cue_key_raises_value_error(self) -> None:
        with pytest.raises(ValueError, match="Unbekannter Cue-Schlüssel"):
            gen.synthesize_cue_samples("cue_nonexistent")


# ---------------------------------------------------------------------------
# 2. Announcement Script Builder & Compliance
# ---------------------------------------------------------------------------


class TestAnnouncementTexts:
    def test_builds_concise_text_with_name_and_max_two_cues(self) -> None:
        exercise = {
            "exercise_id": "pranayama_nadi_shodhana",
            "name_de": "Wechselatmung",
            "anatomical_cues": [
                "Aufrecht sitzen und Schultern locker lassen",
                "Langsam und kontrolliert über ein Nasenloch einatmen.",
                "Dritter Cue soll nicht in der Kurzansage erscheinen.",
            ],
        }
        text = gen.build_exercise_announcement_text(exercise)
        assert text == (
            "Wechselatmung. "
            "Aufrecht sitzen und Schultern locker lassen. "
            "Langsam und kontrolliert über ein Nasenloch einatmen."
        )
        assert "Dritter Cue" not in text

    def test_handles_missing_or_empty_cues_gracefully(self) -> None:
        text = gen.build_exercise_announcement_text(
            {"exercise_id": "test_ex", "name_de": "Bauchatmung", "anatomical_cues": []}
        )
        assert text == "Bauchatmung."

    def test_missing_name_de_raises(self) -> None:
        with pytest.raises(ValueError, match="name_de"):
            gen.build_exercise_announcement_text({"exercise_id": "test_ex", "name_de": "   "})

    def test_all_standard_and_kb_announcements_pass_esoteric_blacklist(self) -> None:
        exercises = gen.load_exercises_from_kb(REAL_KB_PATH)
        all_texts = list(gen.STANDARD_VOICE_PROMPTS.values()) + [
            gen.build_exercise_announcement_text(ex) for ex in exercises
        ]
        for text in all_texts:
            assert text.strip()
            for label, pattern in validate_kb.ESOTERIC_BLACKLIST_PATTERNS:
                assert not pattern.search(text), (
                    f"Esoterik-Begriff {label!r} in Ansagetext gefunden: {text!r}"
                )


# ---------------------------------------------------------------------------
# 3. Idempotency, Incremental Runs & `--force`
# ---------------------------------------------------------------------------


class TestIdempotencyAndForce:
    def test_existing_valid_files_are_skipped_without_force_and_overwritten_with_force(
        self, tmp_path: Path
    ) -> None:
        kb_path = tmp_path / "kb.json"
        kb_path.write_text(
            json.dumps(
                _make_sample_kb(
                    [
                        {
                            "exercise_id": "bandha_mula_bandha",
                            "name_de": "Beckenboden-Aktivierung",
                            "anatomical_cues": ["Beckenboden sanft anspannen."],
                            "audio_asset_key": "bandha_mula_bandha",
                        },
                        {
                            "exercise_id": "pranayama_bauchatmung",
                            "name_de": "Tiefe Bauchatmung",
                            "anatomical_cues": ["Zwerchfell ruhig senken."],
                            "audio_asset_key": "pranayama_bauchatmung",
                        },
                    ]
                )
            ),
            encoding="utf-8",
        )
        out_dir = tmp_path / "audio"

        first = gen.generate_audio_assets(kb_path=kb_path, audio_dir=out_dir, provider="mock")
        assert first.cues_generated == 5
        assert first.cues_skipped == 0
        assert first.voice_generated == 6  # 4 standard + 2 exercises
        assert first.voice_skipped == 0

        # Replace one cue and one voice file with custom valid WAV content to detect overwrites
        sentinel_cue = out_dir / "cues" / "cue_inhale.wav"
        sentinel_voice = out_dir / "voice" / "bandha_mula_bandha.wav"
        custom_bytes = _make_wav_bytes(num_samples=1234, sample_rate=16_000)
        sentinel_cue.write_bytes(custom_bytes)
        sentinel_voice.write_bytes(custom_bytes)
        cue_mtime_before = sentinel_cue.stat().st_mtime_ns
        voice_mtime_before = sentinel_voice.stat().st_mtime_ns

        # Second run without --force: everything skipped, sentinel bytes & mtimes untouched
        second = gen.generate_audio_assets(kb_path=kb_path, audio_dir=out_dir, provider="mock")
        assert second.cues_generated == 0
        assert second.cues_skipped == 5
        assert second.voice_generated == 0
        assert second.voice_skipped == 6
        assert sentinel_cue.read_bytes() == custom_bytes
        assert sentinel_voice.read_bytes() == custom_bytes
        assert sentinel_cue.stat().st_mtime_ns == cue_mtime_before
        assert sentinel_voice.stat().st_mtime_ns == voice_mtime_before

        # Add a 3rd exercise incrementally -> only the 1 new exercise is generated
        kb_path.write_text(
            json.dumps(
                _make_sample_kb(
                    [
                        {
                            "exercise_id": "bandha_mula_bandha",
                            "name_de": "Beckenboden-Aktivierung",
                            "anatomical_cues": ["Beckenboden sanft anspannen."],
                            "audio_asset_key": "bandha_mula_bandha",
                        },
                        {
                            "exercise_id": "pranayama_bauchatmung",
                            "name_de": "Tiefe Bauchatmung",
                            "anatomical_cues": ["Zwerchfell ruhig senken."],
                            "audio_asset_key": "pranayama_bauchatmung",
                        },
                        {
                            "exercise_id": "asana_tadasana",
                            "name_de": "Berghaltung",
                            "anatomical_cues": ["Aufrecht und stabil stehen."],
                            "audio_asset_key": "asana_tadasana",
                        },
                    ]
                )
            ),
            encoding="utf-8",
        )
        incremental = gen.generate_audio_assets(
            kb_path=kb_path, audio_dir=out_dir, provider="mock"
        )
        assert incremental.cues_generated == 0
        assert incremental.cues_skipped == 5
        assert incremental.voice_generated == 1
        assert incremental.voice_skipped == 6
        assert sentinel_voice.read_bytes() == custom_bytes
        assert (out_dir / "voice" / "asana_tadasana.wav").is_file()

        # Third run with --force: overwrites every file cleanly
        forced = gen.generate_audio_assets(
            kb_path=kb_path, audio_dir=out_dir, provider="mock", force=True
        )
        assert forced.cues_generated == 5
        assert forced.cues_skipped == 0
        assert forced.voice_generated == 7
        assert forced.voice_skipped == 0
        assert sentinel_cue.read_bytes() != custom_bytes
        assert sentinel_voice.read_bytes() != custom_bytes

    def test_corrupt_or_empty_existing_wav_is_repaired_even_without_force(
        self, tmp_path: Path
    ) -> None:
        kb_path = tmp_path / "kb.json"
        kb_path.write_text(
            json.dumps(
                _make_sample_kb(
                    [
                        {
                            "exercise_id": "asana_tadasana",
                            "name_de": "Berghaltung",
                            "anatomical_cues": ["Aufrecht stehen."],
                            "audio_asset_key": "asana_tadasana",
                        }
                    ]
                )
            ),
            encoding="utf-8",
        )
        out_dir = tmp_path / "audio"
        (out_dir / "voice").mkdir(parents=True)
        broken_file = out_dir / "voice" / "asana_tadasana.wav"
        broken_file.write_bytes(b"NOT_A_WAV")

        summary = gen.generate_audio_assets(kb_path=kb_path, audio_dir=out_dir, provider="mock")
        assert summary.voice_generated == 5  # 4 standard + 1 repaired
        assert gen.is_valid_existing_wav(broken_file)


# ---------------------------------------------------------------------------
# 4. TTS Provider Dispatch & Error Handling (`piper`, `openai`, `mock`)
# ---------------------------------------------------------------------------


class TestProviders:
    def test_piper_invokes_cli_with_stdin_and_model_and_writes_wav(self, tmp_path: Path) -> None:
        fake_model = tmp_path / "de_DE-thorsten-high.onnx"
        fake_model.write_bytes(b"fake-onnx")
        out_wav = tmp_path / "out.wav"

        def _fake_run(cmd: list[str], **kwargs: Any) -> MagicMock:
            assert "--model" in cmd
            assert str(fake_model) in cmd
            out_idx = cmd.index("--output_file") + 1
            Path(cmd[out_idx]).write_bytes(_make_wav_bytes())
            assert kwargs["input"] == "Ruhig einatmen.".encode("utf-8")
            result = MagicMock()
            result.returncode = 0
            result.stderr = b""
            return result

        with (
            patch("pipeline.generate_audio_assets.shutil.which", return_value="/usr/bin/piper"),
            patch("pipeline.generate_audio_assets.subprocess.run", side_effect=_fake_run),
        ):
            gen.synthesize_voice_piper(
                "Ruhig einatmen.", out_wav, piper_bin="piper", piper_model=str(fake_model)
            )

        assert gen.is_valid_existing_wav(out_wav)

    def test_piper_raises_clear_error_without_model(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("PIPER_MODEL_PATH", raising=False)
        with pytest.raises(RuntimeError, match="PIPER_MODEL_PATH"):
            gen.synthesize_voice_piper("Test.", tmp_path / "x.wav")

    def test_piper_raises_clear_error_when_binary_missing(self, tmp_path: Path) -> None:
        fake_model = tmp_path / "voice.onnx"
        fake_model.write_bytes(b"onnx")
        with patch("pipeline.generate_audio_assets.shutil.which", return_value=None):
            with pytest.raises(RuntimeError, match="nicht gefunden"):
                gen.synthesize_voice_piper(
                    "Test.", tmp_path / "x.wav", piper_bin="nonexistent_piper_bin", piper_model=str(fake_model)
                )

    def test_openai_reads_env_api_key_and_writes_valid_wav(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test-ephemeral-key")
        out_wav = tmp_path / "openai.wav"

        class _FakeResponse:
            def __enter__(self) -> "_FakeResponse":
                return self

            def __exit__(self, *args: Any) -> None:
                return None

            def read(self) -> bytes:
                return _make_wav_bytes()

        captured_req: dict[str, Any] = {}

        def _fake_urlopen(req: Any, timeout: float = 60.0) -> _FakeResponse:
            captured_req["url"] = req.full_url
            captured_req["auth"] = req.get_header("Authorization")
            captured_req["body"] = json.loads(req.data.decode("utf-8"))
            return _FakeResponse()

        with patch("pipeline.generate_audio_assets.urllib.request.urlopen", side_effect=_fake_urlopen):
            gen.synthesize_voice_openai("Langsam ausatmen.", out_wav)

        assert captured_req["url"] == gen.OPENAI_SPEECH_URL
        assert captured_req["auth"] == "Bearer sk-test-ephemeral-key"
        assert captured_req["body"]["response_format"] == "wav"
        assert captured_req["body"]["input"] == "Langsam ausatmen."
        assert gen.is_valid_existing_wav(out_wav)

    def test_openai_raises_without_api_key(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("OPENAI_API_KEY", raising=False)
        with pytest.raises(RuntimeError, match="OPENAI_API_KEY"):
            gen.synthesize_voice_openai("Test.", tmp_path / "x.wav")

    def test_script_source_contains_no_hardcoded_secrets(self) -> None:
        source = (REPO_ROOT / "pipeline" / "generate_audio_assets.py").read_text(encoding="utf-8")
        assert not re.search(r"sk-[A-Za-z0-9]{16,}", source)


# ---------------------------------------------------------------------------
# 5. Edge Cases & Validation
# ---------------------------------------------------------------------------


class TestValidationAndCliEdgeCases:
    def test_rejects_duplicate_audio_asset_key(self, tmp_path: Path) -> None:
        kb_path = tmp_path / "dup.json"
        kb_path.write_text(
            json.dumps(
                _make_sample_kb(
                    [
                        {
                            "exercise_id": "ex_1",
                            "name_de": "Übung 1",
                            "anatomical_cues": ["Cue 1."],
                            "audio_asset_key": "shared_key",
                        },
                        {
                            "exercise_id": "ex_2",
                            "name_de": "Übung 2",
                            "anatomical_cues": ["Cue 2."],
                            "audio_asset_key": "shared_key",
                        },
                    ]
                )
            ),
            encoding="utf-8",
        )
        with pytest.raises(ValueError, match="Doppelter audio_asset_key"):
            gen.load_exercises_from_kb(kb_path)

    def test_rejects_invalid_audio_asset_key_characters(self, tmp_path: Path) -> None:
        kb_path = tmp_path / "bad_key.json"
        kb_path.write_text(
            json.dumps(
                _make_sample_kb(
                    [
                        {
                            "exercise_id": "ex_1",
                            "name_de": "Übung 1",
                            "anatomical_cues": ["Cue 1."],
                            "audio_asset_key": "../escape",
                        }
                    ]
                )
            ),
            encoding="utf-8",
        )
        with pytest.raises(ValueError, match="Ungültiger audio_asset_key"):
            gen.load_exercises_from_kb(kb_path)

    def test_rejects_collision_with_standard_voice_keys(self, tmp_path: Path) -> None:
        kb_path = tmp_path / "collision.json"
        kb_path.write_text(
            json.dumps(
                _make_sample_kb(
                    [
                        {
                            "exercise_id": "ex_1",
                            "name_de": "Übung 1",
                            "anatomical_cues": ["Cue 1."],
                            "audio_asset_key": "voice_inhale",
                        }
                    ]
                )
            ),
            encoding="utf-8",
        )
        with pytest.raises(ValueError, match="Kollision"):
            gen.load_exercises_from_kb(kb_path)

    def test_cli_returns_exit_code_0_on_success_and_1_on_missing_kb(self, tmp_path: Path) -> None:
        missing_kb = tmp_path / "missing.json"
        assert gen.main(["--provider", "mock", "--kb", str(missing_kb), "--out-dir", str(tmp_path)]) == 1

        valid_kb = tmp_path / "valid.json"
        valid_kb.write_text(
            json.dumps(
                _make_sample_kb(
                    [
                        {
                            "exercise_id": "asana_tadasana",
                            "name_de": "Berghaltung",
                            "anatomical_cues": ["Aufrecht stehen."],
                            "audio_asset_key": "asana_tadasana",
                        }
                    ]
                )
            ),
            encoding="utf-8",
        )
        out_dir = tmp_path / "out_audio"
        assert gen.main(["--provider", "mock", "--kb", str(valid_kb), "--out-dir", str(out_dir)]) == 0
        assert (out_dir / "audioManifest.ts").is_file()


# ---------------------------------------------------------------------------
# 6. Manifest Generation & Real Repository Integration
# ---------------------------------------------------------------------------


class TestManifestAndRealAssetsIntegration:
    def test_render_audio_manifest_ts_contains_static_requires_and_sorted_keys(self) -> None:
        ts_src = gen.render_audio_manifest_ts(
            cue_keys=gen.CUE_KEYS,
            standard_voice_keys=tuple(gen.STANDARD_VOICE_PROMPTS.keys()),
            exercise_voice_keys=["warmup_katze_kuh", "asana_tadasana"],
        )
        assert 'cue_inhale: require("./cues/cue_inhale.wav") as AudioAssetSource,' in ts_src
        assert 'voice_pause: require("./voice/voice_pause.wav") as AudioAssetSource,' in ts_src
        assert 'asana_tadasana: require("./voice/asana_tadasana.wav") as AudioAssetSource,' in ts_src
        assert 'warmup_katze_kuh: require("./voice/warmup_katze_kuh.wav") as AudioAssetSource,' in ts_src
        # Deterministic alphabetical order for exercises
        assert ts_src.index('"asana_tadasana"') < ts_src.index('"warmup_katze_kuh"')

    def test_real_generated_assets_cover_all_kb_exercises_and_valid_manifest(self) -> None:
        exercises = gen.load_exercises_from_kb(REAL_KB_PATH)
        expected_exercise_keys = sorted(str(ex["audio_asset_key"]) for ex in exercises)
        assert len(expected_exercise_keys) == 100

        # 1. All 5 real synthesized cues exist and have valid non-silent WAVs
        for cue_key in gen.CUE_KEYS:
            cue_path = REAL_AUDIO_DIR / "cues" / f"{cue_key}.wav"
            assert cue_path.is_file(), f"Fehlende Cue-Datei: {cue_path}"
            channels, sampwidth, framerate, nframes, pcm = _read_wav_info(cue_path)
            assert (channels, sampwidth, framerate) == (1, 2, gen.CUE_SAMPLE_RATE)
            assert 0.25 <= (nframes / framerate) <= 2.0
            assert max(abs(s) for s in pcm) > 1000
            assert pcm[0] == 0 and pcm[-1] == 0

        # 2. All 4 standard + 100 exercise voice WAVs exist and are valid WAV files
        all_voice_keys = list(gen.STANDARD_VOICE_PROMPTS.keys()) + expected_exercise_keys
        for voice_key in all_voice_keys:
            voice_path = REAL_AUDIO_DIR / "voice" / f"{voice_key}.wav"
            assert gen.is_valid_existing_wav(voice_path), f"Ungültige/fehlende Voice-Datei: {voice_path}"

        # 3. audioManifest.ts matches exact rendered output for the real KB
        manifest_path = REAL_AUDIO_DIR / "audioManifest.ts"
        assert manifest_path.is_file()
        manifest_text = manifest_path.read_text(encoding="utf-8")
        expected_manifest = gen.render_audio_manifest_ts(
            cue_keys=gen.CUE_KEYS,
            standard_voice_keys=tuple(gen.STANDARD_VOICE_PROMPTS.keys()),
            exercise_voice_keys=expected_exercise_keys,
        )
        assert manifest_text == expected_manifest
