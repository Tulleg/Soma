"""QA & Integration tests for pipeline/generate_exercise_animations.py (P4.4)."""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest

from pipeline.generate_exercise_animations import (
    ALLOWED_FOCUS_OVERLAYS,
    ANIMATION_SCHEMA_VERSION,
    DEFAULT_ANIMATIONS_DIR,
    DEFAULT_KB_PATH,
    MAX_KEYFRAMES,
    MIN_KEYFRAMES,
    REQUIRED_JOINTS,
    generate_cli_animation,
    generate_exercise_animations,
    generate_heuristic_animation,
    main,
    validate_animation_payload,
)
from pipeline.validate_kb import validate_knowledge_base


def _make_mini_kb(tmp_path: Path) -> Path:
    kb = {
        "schema_version": "1.0.0",
        "exercises": [
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "name_de": "Wechselatmung",
                "name_sanskrit": "Nadi Shodhana",
                "category": "pranayama",
                "goals": ["stress_relief"],
                "target_areas": ["Vagusnerv"],
                "difficulty": 1,
                "contraindications": [],
                "anatomical_cues": ["Aufrecht sitzen, ruhig atmen."],
                "audio_asset_key": "pranayama_nadi_shodhana",
                "animation_asset_key": "pranayama_nadi_shodhana",
            },
            {
                "exercise_id": "bandha_reverse_kegels",
                "name_de": "Reverse Kegels",
                "name_sanskrit": None,
                "category": "bandha",
                "goals": ["male_stamina"],
                "target_areas": ["Beckenboden"],
                "difficulty": 1,
                "contraindications": [],
                "anatomical_cues": ["Beckenboden beim Einatmen weiten."],
                "audio_asset_key": "bandha_reverse_kegels",
            },
            {
                "exercise_id": "asana_setu_bandhasana",
                "name_de": "Dynamische Schulterbrücke",
                "name_sanskrit": "Setu Bandhasana",
                "category": "asana",
                "goals": ["mobility", "male_stamina"],
                "target_areas": ["Beckenboden", "Hüfte"],
                "difficulty": 1,
                "contraindications": [],
                "anatomical_cues": ["Becken kontrolliert heben und senken."],
                "audio_asset_key": "asana_setu_bandhasana",
            },
        ],
        "progressions": [],
        "course_templates": [],
    }
    kb_path = tmp_path / "mini_kb.json"
    kb_path.write_text(json.dumps(kb, ensure_ascii=False, indent=2), encoding="utf-8")
    return kb_path


class TestRealKnowledgeBaseAndManifest:
    """Verify all generated animation files & manifest match yoga_knowledge_base.json 100%."""

    def test_all_100_exercises_have_valid_json_files_and_coordinates_in_0_1(self) -> None:
        kb = json.loads(DEFAULT_KB_PATH.read_text(encoding="utf-8"))
        exercises = kb["exercises"]
        assert len(exercises) >= 100

        for exercise in exercises:
            ex_id = exercise["exercise_id"]
            anim_path = DEFAULT_ANIMATIONS_DIR / f"{ex_id}.json"
            assert anim_path.is_file(), f"Animationsdatei fehlt für {ex_id}: {anim_path}"

            payload = json.loads(anim_path.read_text(encoding="utf-8"))
            errors = validate_animation_payload(payload, expected_exercise_id=ex_id)
            assert errors == [], f"Validierungsfehler für {ex_id}: {errors}"

            assert payload["schema_version"] == ANIMATION_SCHEMA_VERSION
            assert MIN_KEYFRAMES <= len(payload["keyframes"]) <= MAX_KEYFRAMES
            assert payload["category"] == exercise["category"]

            for kf in payload["keyframes"]:
                joints = kf["joints"]
                assert set(joints.keys()) == set(REQUIRED_JOINTS)
                for joint_name, coord in joints.items():
                    assert len(coord) == 2, f"{ex_id}.{joint_name} hat nicht 2 Werte"
                    x, y = coord
                    assert 0.0 <= x <= 1.0, f"{ex_id}.{joint_name}.x={x} außerhalb 0..1"
                    assert 0.0 <= y <= 1.0, f"{ex_id}.{joint_name}.y={y} außerhalb 0..1"

    def test_category_focus_overlays_are_anatomically_consistent(self) -> None:
        kb = json.loads(DEFAULT_KB_PATH.read_text(encoding="utf-8"))
        for exercise in kb["exercises"]:
            ex_id = exercise["exercise_id"]
            cat = exercise["category"]
            payload = json.loads((DEFAULT_ANIMATIONS_DIR / f"{ex_id}.json").read_text(encoding="utf-8"))

            if cat == "pranayama":
                assert payload["focus_overlay"] == "breathing_diaphragm", ex_id
            if ex_id in ("bandha_reverse_kegels", "bandha_reverse_kegel_entspannung"):
                assert payload["focus_overlay"] == "pelvic_floor_relax"
            if ex_id in (
                "bandha_mula_bandha",
                "bandha_beckenboden_aktivierung_basis",
                "bandha_ashwini_mudra",
                "bandha_kegel_atem_kopplung",
                "bandha_kegel_kraft_ausdauer",
                "bandha_kegel_intervall",
            ):
                assert payload["focus_overlay"] == "pelvic_floor_contract"
                kf_overlays = {kf["focus_overlay"] for kf in payload["keyframes"]}
                assert "pelvic_floor_contract" in kf_overlays
                assert "pelvic_floor_relax" in kf_overlays

    def test_animation_manifest_ts_covers_every_exercise_id(self) -> None:
        kb = json.loads(DEFAULT_KB_PATH.read_text(encoding="utf-8"))
        expected_ids = sorted(ex["exercise_id"] for ex in kb["exercises"])

        manifest_path = DEFAULT_ANIMATIONS_DIR / "animationManifest.ts"
        assert manifest_path.is_file()
        manifest_text = manifest_path.read_text(encoding="utf-8")

        require_matches = sorted(
            re.findall(r'require\("\./([a-z0-9_]+)\.json"\)', manifest_text)
        )
        assert require_matches == expected_ids

        for ex_id in expected_ids:
            assert f'"{ex_id}",' in manifest_text
            assert f'{ex_id}: require("./{ex_id}.json")' in manifest_text


class TestGeneratorIdempotencyAndValidation:
    """Unit tests for idempotency, --force, schema bounds, and optional animation_asset_key."""

    def test_idempotent_generation_skips_existing_and_force_overwrites(self, tmp_path: Path) -> None:
        kb_path = _make_mini_kb(tmp_path)
        out_dir = tmp_path / "animations"

        # 1st run generates all 3 + manifest
        first = generate_exercise_animations(
            kb_path=kb_path,
            animations_dir=out_dir,
            provider="heuristic",
            force=False,
        )
        assert first.generated == 3
        assert first.skipped == 0
        assert first.total_exercises == 3
        assert first.manifest_path == out_dir / "animationManifest.ts"
        assert first.manifest_path.is_file()

        # Customize one valid file to prove 2nd run does NOT overwrite without --force
        target_file = out_dir / "asana_setu_bandhasana.json"
        original_data = json.loads(target_file.read_text(encoding="utf-8"))
        original_data["loop_duration_ms"] = 4321
        target_file.write_text(json.dumps(original_data), encoding="utf-8")

        # 2nd run without --force skips all 3
        second = generate_exercise_animations(
            kb_path=kb_path,
            animations_dir=out_dir,
            provider="heuristic",
            force=False,
        )
        assert second.generated == 0
        assert second.skipped == 3
        assert json.loads(target_file.read_text(encoding="utf-8"))["loop_duration_ms"] == 4321

        # Corrupted existing file is regenerated automatically even without --force
        target_file.write_text("{broken json", encoding="utf-8")
        repaired = generate_exercise_animations(
            kb_path=kb_path,
            animations_dir=out_dir,
            provider="heuristic",
            force=False,
        )
        assert repaired.generated == 1
        assert repaired.skipped == 2
        assert validate_animation_payload(
            json.loads(target_file.read_text(encoding="utf-8")),
            expected_exercise_id="asana_setu_bandhasana",
        ) == []

        # 3rd run with --force regenerates all 3
        forced = generate_exercise_animations(
            kb_path=kb_path,
            animations_dir=out_dir,
            provider="heuristic",
            force=True,
        )
        assert forced.generated == 3
        assert forced.skipped == 0

    def test_validate_animation_payload_rejects_out_of_bounds_missing_joints_and_esoterics(self) -> None:
        valid = generate_heuristic_animation(
            {"exercise_id": "asana_malasana", "category": "asana"}
        )
        assert validate_animation_payload(valid, expected_exercise_id="asana_malasana") == []

        # Out of bounds coordinate (> 1.0)
        bad_oob = json.loads(json.dumps(valid))
        bad_oob["keyframes"][0]["joints"]["head"] = [1.25, 0.5]
        errors_oob = validate_animation_payload(bad_oob)
        assert any("0.0..1.0" in err for err in errors_oob)

        # Negative coordinate (< 0.0)
        bad_neg = json.loads(json.dumps(valid))
        bad_neg["keyframes"][0]["joints"]["pelvis"] = [0.5, -0.05]
        errors_neg = validate_animation_payload(bad_neg)
        assert any("0.0..1.0" in err for err in errors_neg)

        # Missing required joint
        bad_joint = json.loads(json.dumps(valid))
        del bad_joint["keyframes"][0]["joints"]["left_knee"]
        errors_joint = validate_animation_payload(bad_joint)
        assert any("left_knee" in err for err in errors_joint)

        # Too few keyframes (< 2)
        bad_kf_count = json.loads(json.dumps(valid))
        bad_kf_count["keyframes"] = [bad_kf_count["keyframes"][0]]
        errors_kf = validate_animation_payload(bad_kf_count)
        assert any("keyframes" in err for err in errors_kf)

        # Invalid focus overlay
        bad_overlay = json.loads(json.dumps(valid))
        bad_overlay["focus_overlay"] = "chakra_glow"
        errors_overlay = validate_animation_payload(bad_overlay)
        assert any("focus_overlay" in err for err in errors_overlay)

        # Esoteric label rejected
        bad_esoteric = json.loads(json.dumps(valid))
        bad_esoteric["keyframes"][0]["label"] = "Prana-Energiefluss aktivieren"
        errors_esoteric = validate_animation_payload(bad_esoteric)
        assert any("Esoterik" in err for err in errors_esoteric)

    def test_validate_kb_accepts_optional_animation_asset_key_and_rejects_invalid(self, tmp_path: Path) -> None:
        kb = json.loads(_make_mini_kb(tmp_path).read_text(encoding="utf-8"))
        assert validate_knowledge_base(kb) == []

        kb["exercises"][0]["animation_asset_key"] = "Invalid Key!"
        errors = validate_knowledge_base(kb)
        assert any("animation_asset_key" in err for err in errors)


class TestCliProviderMocked:
    """Verify `--provider cli` parsing, placeholders, and strict error handling."""

    def test_cli_provider_parses_fenced_json_and_validates(self) -> None:
        exercise = {
            "exercise_id": "asana_tadasana",
            "name_de": "Berghaltung",
            "name_sanskrit": "Tadasana",
            "category": "asana",
            "anatomical_cues": ["Aufrecht stehen."],
        }
        valid_payload = generate_heuristic_animation(exercise)
        fenced_stdout = f"```json\n{json.dumps(valid_payload)}\n```".encode("utf-8")

        fake_completed = subprocess.CompletedProcess(
            args=["fake-cli"],
            returncode=0,
            stdout=fenced_stdout,
            stderr=b"",
        )

        with patch("pipeline.generate_exercise_animations.subprocess.run", return_value=fake_completed) as mock_run:
            result = generate_cli_animation(exercise, cli_cmd="fake-cli -p {prompt}")

        assert result["exercise_id"] == "asana_tadasana"
        assert validate_animation_payload(result, expected_exercise_id="asana_tadasana") == []
        called_cmd = mock_run.call_args[0][0]
        assert called_cmd[0] == "fake-cli"
        assert "asana_tadasana" in called_cmd[2]

    def test_cli_provider_rejects_invalid_coordinates_and_nonzero_exit(self) -> None:
        exercise = {
            "exercise_id": "asana_tadasana",
            "name_de": "Berghaltung",
            "category": "asana",
            "anatomical_cues": ["Aufrecht stehen."],
        }
        invalid_payload = generate_heuristic_animation(exercise)
        invalid_payload["keyframes"][0]["joints"]["head"] = [2.0, 0.5]

        bad_coords = subprocess.CompletedProcess(
            args=["fake-cli"],
            returncode=0,
            stdout=json.dumps(invalid_payload).encode("utf-8"),
            stderr=b"",
        )
        with patch("pipeline.generate_exercise_animations.subprocess.run", return_value=bad_coords):
            with pytest.raises(RuntimeError, match="Ungültige Keyframes"):
                generate_cli_animation(exercise, cli_cmd="fake-cli")

        failed_proc = subprocess.CompletedProcess(
            args=["fake-cli"],
            returncode=1,
            stdout=b"",
            stderr=b"model unavailable",
        )
        with patch("pipeline.generate_exercise_animations.subprocess.run", return_value=failed_proc):
            with pytest.raises(RuntimeError, match="Exit-Code 1"):
                generate_cli_animation(exercise, cli_cmd="fake-cli")

    def test_cli_main_entrypoint_returns_zero_on_valid_run(self, tmp_path: Path) -> None:
        kb_path = _make_mini_kb(tmp_path)
        out_dir = tmp_path / "out_anim"
        exit_code = main(["--kb", str(kb_path), "--out-dir", str(out_dir), "--provider", "heuristic"])
        assert exit_code == 0
        assert (out_dir / "animationManifest.ts").is_file()
        assert (out_dir / "bandha_reverse_kegels.json").is_file()
