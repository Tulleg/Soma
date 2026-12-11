"""Comprehensive unit & CLI tests for pipeline/merge_sets.py."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from pipeline import merge_sets, validate_kb


def make_set_a() -> dict[str, Any]:
    return {
        "schema_version": "1.0.0",
        "exercises": [
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "name_de": "Wechselatmung",
                "name_sanskrit": None,
                "category": "pranayama",
                "goals": ["stress_relief", "sleep"],
                "target_areas": ["Vagusnerv"],
                "difficulty": 1,
                "contraindications": ["akute_nasennebenhoehlenentzuendung"],
                "anatomical_cues": [
                    "Aufrecht sitzen, Schultern entspannt.",
                    "Abwechselnd langsam durch links und rechts atmen.",
                ],
                "audio_asset_key": "pranayama_nadi_shodhana",
            },
            {
                "exercise_id": "bandha_mula_control",
                "name_de": "Beckenboden-Kontrolle",
                "name_sanskrit": "Mula Bandha",
                "category": "bandha",
                "goals": ["male_stamina"],
                "target_areas": ["Beckenboden"],
                "difficulty": 2,
                "contraindications": [],
                "anatomical_cues": [
                    "Beim Ausatmen sanft anspannen.",
                    "Beim Einatmen bewusst lösen.",
                ],
                "audio_asset_key": "bandha_mula_control",
            },
        ],
        "progressions": [
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "week_number": 1,
                "duration_seconds": 180,
                "breath_ratio": "4-4-8",
            },
            {
                "exercise_id": "bandha_mula_control",
                "week_number": 1,
                "duration_seconds": 120,
                "breath_ratio": "4-0-8",
            },
        ],
        "course_templates": [
            {
                "template_id": "pranayama_w1",
                "week_number": 1,
                "session_focus": "Atem-Grundlagen & Beckenboden",
                "exercise_ids": ["pranayama_nadi_shodhana", "bandha_mula_control"],
            }
        ],
    }


def make_set_b() -> dict[str, Any]:
    return {
        "schema_version": "1.0.0",
        "exercises": [
            {
                # Duplicate exercise_id: adds new goals, target_areas, contraindications, and fills name_sanskrit
                "exercise_id": "pranayama_nadi_shodhana",
                "name_de": "Wechselatmung (Vertiefung)",
                "name_sanskrit": "Nadi Shodhana",
                "category": "pranayama",
                "goals": ["sleep", "male_stamina"],
                "target_areas": ["Vagusnerv", "Atemhilfsmuskulatur"],
                "difficulty": 1,
                "contraindications": [
                    "akute_nasennebenhoehlenentzuendung",
                    "starker_schwindel",
                ],
                "anatomical_cues": ["Andere Beschreibung."],
                "audio_asset_key": "pranayama_nadi_shodhana",
            },
            {
                "exercise_id": "asana_malasana",
                "name_de": "Tiefe Hocke",
                "name_sanskrit": "Malasana",
                "category": "asana",
                "goals": ["mobility", "male_stamina"],
                "target_areas": ["Hüfte", "Beckenboden"],
                "difficulty": 2,
                "contraindications": ["akute_knieverletzung"],
                "anatomical_cues": [
                    "Füße schulterbreit aufstellen.",
                    "Becken entspannt nach unten absenken.",
                ],
                "audio_asset_key": "asana_malasana",
            },
        ],
        "progressions": [
            # Duplicate (exercise_id, week_number) -> must be skipped
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "week_number": 1,
                "duration_seconds": 240,
                "breath_ratio": "4-8-8",
            },
            # New week -> must be kept
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "week_number": 4,
                "duration_seconds": 300,
                "breath_ratio": "4-8-8",
            },
            {
                "exercise_id": "asana_malasana",
                "week_number": 1,
                "duration_seconds": 120,
                "breath_ratio": None,
            },
        ],
        "course_templates": [
            # Duplicate template_id -> must be skipped with warning
            {
                "template_id": "pranayama_w1",
                "week_number": 1,
                "session_focus": "Duplikat wird ignoriert",
                "exercise_ids": ["pranayama_nadi_shodhana"],
            },
            {
                "template_id": "mobility_w2",
                "week_number": 2,
                "session_focus": "Hüftmobilisation & Nervensystem-Reset",
                "exercise_ids": ["asana_malasana", "pranayama_nadi_shodhana"],
            },
        ],
    }


# ---------------------------------------------------------------------------
# Happy Path & Deduplication
# ---------------------------------------------------------------------------


class TestMergeHappyPathAndDeduplication:
    def test_merges_multiple_sets_and_produces_valid_master_json(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        sets_dir = tmp_path / "sets"
        sets_dir.mkdir()
        (sets_dir / "01_pranayama.json").write_text(
            json.dumps(make_set_a(), ensure_ascii=False), encoding="utf-8"
        )
        (sets_dir / "02_hatha.json").write_text(
            json.dumps(make_set_b(), ensure_ascii=False), encoding="utf-8"
        )
        output_file = tmp_path / "yoga_knowledge_base.json"

        rc = merge_sets.main(["--sets-dir", str(sets_dir), "--output", str(output_file)])

        assert rc == 0
        assert output_file.is_file()
        master = json.loads(output_file.read_text(encoding="utf-8"))

        # Must pass strict DATA_CONTRACT validation
        assert validate_kb.validate_knowledge_base(master) == []

        # Deduplicated exercises: 3 unique instead of 4 total
        ex_by_id = {ex["exercise_id"]: ex for ex in master["exercises"]}
        assert list(ex_by_id.keys()) == [
            "pranayama_nadi_shodhana",
            "bandha_mula_control",
            "asana_malasana",
        ]

        # Merged list fields & filled name_sanskrit on duplicate exercise
        nadi = ex_by_id["pranayama_nadi_shodhana"]
        assert nadi["name_sanskrit"] == "Nadi Shodhana"
        assert nadi["goals"] == ["stress_relief", "sleep", "male_stamina"]
        assert nadi["target_areas"] == ["Vagusnerv", "Atemhilfsmuskulatur"]
        assert nadi["contraindications"] == [
            "akute_nasennebenhoehlenentzuendung",
            "starker_schwindel",
        ]
        # Canonical anatomical_cues from first set preserved
        assert nadi["anatomical_cues"] == [
            "Aufrecht sitzen, Schultern entspannt.",
            "Abwechselnd langsam durch links und rechts atmen.",
        ]

        # Deduplicated progressions: 4 unique (duplicate week 1 skipped)
        prog_keys = [(p["exercise_id"], p["week_number"]) for p in master["progressions"]]
        assert len(prog_keys) == 4
        assert len(set(prog_keys)) == 4
        # First-seen week 1 duration (180) kept over duplicate (240)
        nadi_w1 = next(
            p
            for p in master["progressions"]
            if p["exercise_id"] == "pranayama_nadi_shodhana" and p["week_number"] == 1
        )
        assert nadi_w1["duration_seconds"] == 180

        # Deduplicated course_templates: 2 unique, sorted by (week_number, template_id)
        tmpl_ids = [t["template_id"] for t in master["course_templates"]]
        assert tmpl_ids == ["pranayama_w1", "mobility_w2"]

        captured = capsys.readouterr()
        assert "[OK]" in captured.out
        assert "Doppelte template_id 'pranayama_w1'" in captured.err

    def test_category_conflict_keeps_canonical_category_and_records_warning(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        set_a = make_set_a()
        set_b = make_set_b()
        # Introduce category conflict on pranayama_nadi_shodhana (pranayama vs relaxation)
        set_b["exercises"][0]["category"] = "relaxation"

        master, stats = merge_sets.merge_set_dicts(
            [("01_a.json", set_a), ("02_b.json", set_b)]
        )

        nadi = next(
            ex
            for ex in master["exercises"]
            if ex["exercise_id"] == "pranayama_nadi_shodhana"
        )
        assert nadi["category"] == "pranayama"
        assert stats.duplicate_exercises_merged == 1
        assert any(
            "Kategorie-Konflikt" in w and "pranayama_nadi_shodhana" in w
            for w in (stats.warnings or [])
        )

        # Also verify via CLI stderr output
        sets_dir = tmp_path / "sets"
        sets_dir.mkdir()
        (sets_dir / "01_a.json").write_text(json.dumps(set_a), encoding="utf-8")
        (sets_dir / "02_b.json").write_text(json.dumps(set_b), encoding="utf-8")
        out = tmp_path / "master.json"
        rc = merge_sets.main(["--sets-dir", str(sets_dir), "--output", str(out)])
        assert rc == 0
        assert "Kategorie-Konflikt" in capsys.readouterr().err

    def test_existing_sanskrit_name_is_not_overwritten(self) -> None:
        set_a = make_set_a()
        set_a["exercises"][0]["name_sanskrit"] = "Nadi Shodhana Original"
        set_b = make_set_b()
        set_b["exercises"][0]["name_sanskrit"] = "Anderer Name"

        master, _ = merge_sets.merge_set_dicts([("a.json", set_a), ("b.json", set_b)])
        nadi = next(
            ex
            for ex in master["exercises"]
            if ex["exercise_id"] == "pranayama_nadi_shodhana"
        )
        assert nadi["name_sanskrit"] == "Nadi Shodhana Original"


# ---------------------------------------------------------------------------
# Edge Cases & Error Handling
# ---------------------------------------------------------------------------


class TestMergeEdgeCases:
    def test_missing_directory_returns_exit_code_1(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        rc = merge_sets.main(
            [
                "--sets-dir",
                str(tmp_path / "does_not_exist"),
                "--output",
                str(tmp_path / "out.json"),
            ]
        )
        assert rc == 1
        assert "nicht gefunden" in capsys.readouterr().err

    def test_empty_directory_returns_exit_code_1(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        empty_dir = tmp_path / "empty_sets"
        empty_dir.mkdir()
        rc = merge_sets.main(
            ["--sets-dir", str(empty_dir), "--output", str(tmp_path / "out.json")]
        )
        assert rc == 1
        assert "Keine .json-Dateien" in capsys.readouterr().err

    def test_broken_json_returns_exit_code_1(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        sets_dir = tmp_path / "sets"
        sets_dir.mkdir()
        (sets_dir / "01_broken.json").write_text("{broken json", encoding="utf-8")

        rc = merge_sets.main(
            ["--sets-dir", str(sets_dir), "--output", str(tmp_path / "out.json")]
        )
        assert rc == 1
        assert "Ungültiges JSON" in capsys.readouterr().err

    def test_invalid_merged_data_returns_exit_code_1(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        sets_dir = tmp_path / "sets"
        sets_dir.mkdir()
        bad_set = make_set_a()
        bad_set["exercises"][0]["anatomical_cues"].append("Reinigt alle Chakren.")
        bad_set["course_templates"][0]["exercise_ids"].append("missing_exercise")
        (sets_dir / "01_bad.json").write_text(json.dumps(bad_set), encoding="utf-8")

        rc = merge_sets.main(
            ["--sets-dir", str(sets_dir), "--output", str(tmp_path / "out.json")]
        )
        assert rc == 1
        err_out = capsys.readouterr().err
        assert "[FAIL]" in err_out
        assert "Esoterik-Begriff" in err_out
        assert "missing_exercise" in err_out

    def test_merge_set_dicts_rejects_empty_list(self) -> None:
        with pytest.raises(ValueError, match="Mindestens ein Set"):
            merge_sets.merge_set_dicts([])

    def test_merge_set_dicts_rejects_progression_with_bool_week(self) -> None:
        bad_set = make_set_a()
        bad_set["progressions"][0]["week_number"] = True
        with pytest.raises(ValueError, match="week_number"):
            merge_sets.merge_set_dicts([("bad.json", bad_set)])
