"""Comprehensive unit & CLI tests for pipeline/validate_kb.py."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from pipeline import validate_kb


def make_valid_kb() -> dict[str, Any]:
    """Return a rich, fully valid knowledge base matching DATA_CONTRACT.md."""
    return {
        "schema_version": "1.0.0",
        "exercises": [
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "name_de": "Wechselatmung (Pranayama)",
                "name_sanskrit": "Nadi Shodhana",
                "category": "pranayama",
                "goals": ["stress_relief", "sleep", "male_stamina"],
                "target_areas": ["Vagusnerv", "Atemhilfsmuskulatur"],
                "difficulty": 1,
                "contraindications": ["akute_nasennebenhoehlenentzuendung"],
                "anatomical_cues": [
                    "Aufrecht sitzen, Schultern entspannt nach hinten unten sinken lassen.",
                    "Rechtes Nasenloch sanft mit dem Daumen schließen, langsam links einatmen.",
                ],
                "audio_asset_key": "pranayama_nadi_shodhana",
            },
            {
                "exercise_id": "bandha_mula_reverse_kegel",
                "name_de": "Beckenboden-Kontrolle und Entspannung",
                "name_sanskrit": "Mula Bandha",
                "category": "bandha",
                "goals": ["male_stamina", "core_stability"],
                "target_areas": ["Beckenboden", "Zwerchfell", "Tiefe Bauchmuskulatur"],
                "difficulty": 2,
                "contraindications": [],
                "anatomical_cues": [
                    "Beim Ausatmen den Beckenboden sanft nach innen oben anspannen.",
                    "Beim Einatmen bewusst vollständig lösen (Reverse Kegel).",
                ],
                "audio_asset_key": "bandha_mula_reverse_kegel",
            },
            {
                "exercise_id": "asana_malasana",
                "name_de": "Tiefe Hocke zur Hüftmobilisation",
                "name_sanskrit": "Malasana",
                "category": "asana",
                "goals": ["mobility", "male_stamina"],
                "target_areas": ["Hüftbeuger", "Adduktoren", "Beckenboden"],
                "difficulty": 2,
                "contraindications": ["akute_knieverletzung"],
                "anatomical_cues": [
                    "Füße etwas weiter als hüftbreit, Zehen leicht nach außen.",
                    "Becken tief sinken lassen, Wirbelsäule lang halten.",
                ],
                "audio_asset_key": "asana_malasana",
            },
            {
                "exercise_id": "warmup_katze_kuh",
                "name_de": "Katze-Kuh Mobilisation",
                "name_sanskrit": None,
                "category": "warmup",
                "goals": ["mobility", "general_wellbeing"],
                "target_areas": ["Brustwirbelsäule", "Lendenwirbelsäule"],
                "difficulty": 1,
                "contraindications": [],
                "anatomical_cues": [
                    "Hände unter den Schultern, Knie unter den Hüften positionieren.",
                    "Im Atemrhythmus die Wirbelsäule strecken und runden.",
                ],
                "audio_asset_key": "warmup_katze_kuh",
            },
            {
                "exercise_id": "relaxation_shavasana",
                "name_de": "Rückenlage zur Parasympathikus-Aktivierung",
                "name_sanskrit": "Shavasana",
                "category": "relaxation",
                "goals": ["sleep", "stress_relief", "general_wellbeing"],
                "target_areas": ["Vegetatives Nervensystem", "Gesamte Skelettmuskulatur"],
                "difficulty": 1,
                "contraindications": [],
                "anatomical_cues": [
                    "Flach auf dem Rücken liegen, Beine leicht geöffnet.",
                    "Ausatmung passiv verlängern und Kiefermuskulatur lösen.",
                ],
                "audio_asset_key": "relaxation_shavasana",
            },
        ],
        "progressions": [
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "week_number": 1,
                "duration_seconds": 180,
                "breath_ratio": "4-0-8",
            },
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "week_number": 2,
                "duration_seconds": 240,
                "breath_ratio": "4-4-8",
            },
            {
                "exercise_id": "pranayama_nadi_shodhana",
                "week_number": 4,
                "duration_seconds": 300,
                "breath_ratio": "4-4-4-4",
            },
            {
                "exercise_id": "bandha_mula_reverse_kegel",
                "week_number": 1,
                "duration_seconds": 180,
                "breath_ratio": "4-0-6-2",
            },
            {
                "exercise_id": "asana_malasana",
                "week_number": 1,
                "duration_seconds": 120,
                "breath_ratio": None,
            },
        ],
        "course_templates": [
            {
                "template_id": "hatha_basics_w1",
                "week_number": 1,
                "session_focus": "Grundlagen Pranayama, Nadi Shodhana & Beckenboden-Kontrolle",
                "exercise_ids": [
                    "warmup_katze_kuh",
                    "pranayama_nadi_shodhana",
                    "bandha_mula_reverse_kegel",
                    "asana_malasana",
                    "relaxation_shavasana",
                ],
            }
        ],
    }


# ---------------------------------------------------------------------------
# Happy Path
# ---------------------------------------------------------------------------


class TestHappyPath:
    def test_valid_kb_passes_with_all_categories_goals_and_ratios(self) -> None:
        kb = make_valid_kb()
        errors = validate_kb.validate_knowledge_base(kb)
        assert errors == []

    @pytest.mark.parametrize(
        "ratio",
        [None, "4-0-8", "4-4-8", "4-8-8", "4-16-8", "4-4-4-4", "4-0-8-0", "1-0-2-0"],
    )
    def test_valid_breath_ratios(self, ratio: str | None) -> None:
        assert validate_kb.is_valid_breath_ratio(ratio) is True

    @pytest.mark.parametrize(
        "text",
        [
            "Pranayama Atemtechnik für den Vagusnerv",
            "Nadi Shodhana Wechselatmung",
            "Mula Bandha und Reverse Kegels",
            "Restaurierung der Rumpfspannung",
            "Ausdauer, Beckenboden-Kontrolle und Regeneration",
        ],
    )
    def test_legitimate_terms_do_not_trigger_esoteric_false_positives(
        self, text: str
    ) -> None:
        assert validate_kb.find_esoteric_terms(text) == []

    def test_empty_progressions_and_course_templates_are_allowed(self) -> None:
        kb = make_valid_kb()
        kb["progressions"] = []
        kb["course_templates"] = []
        assert validate_kb.validate_knowledge_base(kb) == []


# ---------------------------------------------------------------------------
# Missing Required Fields
# ---------------------------------------------------------------------------


class TestMissingRequiredFields:
    @pytest.mark.parametrize("bad_root", [[], "string", 123, None])
    def test_non_dict_root_rejected(self, bad_root: Any) -> None:
        errors = validate_kb.validate_knowledge_base(bad_root)
        assert len(errors) == 1
        assert "Root-Element" in errors[0]

    @pytest.mark.parametrize(
        "missing_key",
        ["schema_version", "exercises", "progressions", "course_templates"],
    )
    def test_missing_root_key(self, missing_key: str) -> None:
        kb = make_valid_kb()
        del kb[missing_key]
        errors = validate_kb.validate_knowledge_base(kb)
        assert any(missing_key in err for err in errors)

    def test_wrong_schema_version(self) -> None:
        kb = make_valid_kb()
        kb["schema_version"] = "2.0.0"
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("schema_version" in err for err in errors)

    def test_empty_exercises_rejected(self) -> None:
        kb = make_valid_kb()
        kb["exercises"] = []
        kb["progressions"] = []
        kb["course_templates"] = []
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("exercises" in err and "leer" in err for err in errors)

    @pytest.mark.parametrize("missing_key", validate_kb.REQUIRED_EXERCISE_KEYS)
    def test_missing_exercise_required_key(self, missing_key: str) -> None:
        kb = make_valid_kb()
        del kb["exercises"][0][missing_key]
        errors = validate_kb.validate_knowledge_base(kb)
        assert any(f"'{missing_key}'" in err for err in errors)

    @pytest.mark.parametrize("missing_key", validate_kb.REQUIRED_PROGRESSION_KEYS)
    def test_missing_progression_required_key(self, missing_key: str) -> None:
        kb = make_valid_kb()
        del kb["progressions"][0][missing_key]
        errors = validate_kb.validate_knowledge_base(kb)
        assert any(f"'{missing_key}'" in err for err in errors)

    @pytest.mark.parametrize("missing_key", validate_kb.REQUIRED_COURSE_TEMPLATE_KEYS)
    def test_missing_course_template_required_key(self, missing_key: str) -> None:
        kb = make_valid_kb()
        del kb["course_templates"][0][missing_key]
        errors = validate_kb.validate_knowledge_base(kb)
        assert any(f"'{missing_key}'" in err for err in errors)


# ---------------------------------------------------------------------------
# Invalid Enums, Types, Ratios & Duplicates
# ---------------------------------------------------------------------------


class TestInvalidValuesAndDuplicates:
    @pytest.mark.parametrize("bad_cat", ["meditation", "yoga", "", 123, None])
    def test_invalid_category(self, bad_cat: Any) -> None:
        kb = make_valid_kb()
        kb["exercises"][0]["category"] = bad_cat
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("category" in err for err in errors)

    @pytest.mark.parametrize(
        "bad_goals",
        [[], ["enlightenment"], ["stress_relief", "stress_relief"], "sleep", [123]],
    )
    def test_invalid_goals(self, bad_goals: Any) -> None:
        kb = make_valid_kb()
        kb["exercises"][0]["goals"] = bad_goals
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("goals" in err for err in errors)

    @pytest.mark.parametrize("bad_diff", [0, 6, -1, True, False, "3", 2.5, None])
    def test_invalid_difficulty(self, bad_diff: Any) -> None:
        kb = make_valid_kb()
        kb["exercises"][0]["difficulty"] = bad_diff
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("difficulty" in err for err in errors)

    @pytest.mark.parametrize(
        "bad_ratio",
        [
            "0-4-8",
            "4-4-0",
            "0-0-0",
            "4-4",
            "4-4-4-4-4",
            "abc",
            "-4-4-8",
            "",
            123,
            True,
        ],
    )
    def test_invalid_breath_ratio(self, bad_ratio: Any) -> None:
        assert validate_kb.is_valid_breath_ratio(bad_ratio) is False
        kb = make_valid_kb()
        kb["progressions"][0]["breath_ratio"] = bad_ratio
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("breath_ratio" in err for err in errors)

    @pytest.mark.parametrize(
        "bad_id",
        ["CamelCase", "mit-bindestrich", "mit leerzeichen", "_leading", "trailing_", ""],
    )
    def test_invalid_snake_case_ids(self, bad_id: str) -> None:
        kb = make_valid_kb()
        kb["exercises"][4]["exercise_id"] = bad_id
        kb["exercises"][4]["audio_asset_key"] = bad_id
        kb["course_templates"][0]["template_id"] = bad_id
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("exercise_id" in err for err in errors)
        assert any("audio_asset_key" in err for err in errors)
        assert any("template_id" in err for err in errors)

    def test_duplicate_exercise_id_rejected(self) -> None:
        kb = make_valid_kb()
        dup = copy.deepcopy(kb["exercises"][0])
        kb["exercises"].append(dup)
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("Doppelte exercise_id" in err for err in errors)

    def test_duplicate_template_id_rejected(self) -> None:
        kb = make_valid_kb()
        dup = copy.deepcopy(kb["course_templates"][0])
        kb["course_templates"].append(dup)
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("Doppelte template_id" in err for err in errors)

    def test_duplicate_progression_exercise_week_rejected(self) -> None:
        kb = make_valid_kb()
        dup = copy.deepcopy(kb["progressions"][0])
        kb["progressions"].append(dup)
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("Doppelte Progression" in err for err in errors)

    @pytest.mark.parametrize("bad_week", [0, -2, True, False, "1"])
    def test_invalid_week_number(self, bad_week: Any) -> None:
        kb = make_valid_kb()
        kb["progressions"][0]["week_number"] = bad_week
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("week_number" in err for err in errors)

    @pytest.mark.parametrize("bad_dur", [0, -60, True, False, "180"])
    def test_invalid_duration_seconds(self, bad_dur: Any) -> None:
        kb = make_valid_kb()
        kb["progressions"][0]["duration_seconds"] = bad_dur
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("duration_seconds" in err for err in errors)


# ---------------------------------------------------------------------------
# Referential Integrity
# ---------------------------------------------------------------------------


class TestReferentialIntegrity:
    def test_progression_referencing_unknown_exercise_fails(self) -> None:
        kb = make_valid_kb()
        kb["progressions"].append(
            {
                "exercise_id": "non_existent_exercise",
                "week_number": 1,
                "duration_seconds": 120,
                "breath_ratio": "4-0-8",
            }
        )
        errors = validate_kb.validate_knowledge_base(kb)
        assert any(
            "non_existent_exercise" in err and "progressions" in err for err in errors
        )

    def test_course_template_referencing_unknown_exercise_fails(self) -> None:
        kb = make_valid_kb()
        kb["course_templates"][0]["exercise_ids"].append("ghost_asana")
        errors = validate_kb.validate_knowledge_base(kb)
        assert any(
            "ghost_asana" in err and "course_templates" in err for err in errors
        )


# ---------------------------------------------------------------------------
# Esoteric Blacklist
# ---------------------------------------------------------------------------


ESOTERIC_SAMPLES = [
    "Öffnet die Chakren",
    "Wurzelchakra aktivieren",
    "Lässt das Prana fließen",
    "Stärkt den Pranafluss",
    "Reinigt die Energiekanäle",
    "Weckt die Lebensenergie",
    "Verbessert den Energiefluss",
    "Stärkt den Energiekörper",
    "Öffnet das Energiezentrum",
    "Rezitiere leise ein Mantra",
    "Mantras zur Beruhigung",
    "Erweckt die Kundalini",
    "Arbeitet auf feinstofflicher Ebene",
    "Reinigt deine Aura",
    "Astrale Reise",
    "Weg zur Erleuchtung",
    "Tiefe spirituelle Erfahrung",
    "Verbindung zur kosmischen Ordnung",
    "Fokus auf das Drittes Auge",
    "Löst altes Karma auf",
    "Stimuliert die Meridiane",
    "Aktiviert den Lichtkörper",
    "Empfange universelle Energie",
]


class TestEsotericBlacklist:
    @pytest.mark.parametrize("phrase", ESOTERIC_SAMPLES)
    def test_esoteric_in_anatomical_cues_fails(self, phrase: str) -> None:
        kb = make_valid_kb()
        kb["exercises"][0]["anatomical_cues"].append(phrase)
        errors = validate_kb.validate_knowledge_base(kb)
        assert any("Esoterik-Begriff" in err and "anatomical_cues" in err for err in errors)

    @pytest.mark.parametrize(
        "term",
        ["Chakren", "Prana", "Energiekanäle", "Mantras", "Kundalini", "Aura", "spirituell", "kosmisch", "Drittes Auge"],
    )
    def test_esoteric_in_name_de_target_areas_and_session_focus_fails(
        self, term: str
    ) -> None:
        # 1. name_de
        kb1 = make_valid_kb()
        kb1["exercises"][0]["name_de"] = f"Übung für {term}"
        errors1 = validate_kb.validate_knowledge_base(kb1)
        assert any("name_de" in err and "Esoterik-Begriff" in err for err in errors1)

        # 2. target_areas
        kb2 = make_valid_kb()
        kb2["exercises"][0]["target_areas"].append(f"Bereich {term}")
        errors2 = validate_kb.validate_knowledge_base(kb2)
        assert any("target_areas" in err and "Esoterik-Begriff" in err for err in errors2)

        # 3. session_focus
        kb3 = make_valid_kb()
        kb3["course_templates"][0]["session_focus"] = f"Fokus auf {term}"
        errors3 = validate_kb.validate_knowledge_base(kb3)
        assert any("session_focus" in err and "Esoterik-Begriff" in err for err in errors3)


# ---------------------------------------------------------------------------
# CLI Exit Codes
# ---------------------------------------------------------------------------


class TestCLIExitCodes:
    def test_cli_returns_0_for_valid_single_set_and_master(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        set_file = tmp_path / "pranayama_anfaenger.json"
        master_file = tmp_path / "yoga_knowledge_base.json"
        kb = make_valid_kb()
        set_file.write_text(json.dumps(kb), encoding="utf-8")
        master_file.write_text(json.dumps(kb), encoding="utf-8")

        assert validate_kb.main([str(set_file)]) == 0
        assert validate_kb.main([str(master_file)]) == 0
        assert validate_kb.main([str(tmp_path)]) == 0
        captured = capsys.readouterr()
        assert "[OK]" in captured.out

    def test_cli_returns_1_for_invalid_schema_file(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        bad_file = tmp_path / "bad.json"
        kb = make_valid_kb()
        kb["exercises"][0]["anatomical_cues"].append("Öffnet das Herzchakra.")
        bad_file.write_text(json.dumps(kb), encoding="utf-8")

        rc = validate_kb.main([str(bad_file)])
        assert rc == 1
        captured = capsys.readouterr()
        assert "[FAIL]" in captured.err
        assert "Esoterik-Begriff" in captured.err

    def test_cli_returns_1_for_malformed_json(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        broken_file = tmp_path / "broken.json"
        broken_file.write_text("{not valid json", encoding="utf-8")

        rc = validate_kb.main([str(broken_file)])
        assert rc == 1
        assert "Ungültiges JSON" in capsys.readouterr().err

    def test_cli_returns_1_for_missing_file(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        missing = tmp_path / "does_not_exist.json"
        rc = validate_kb.main([str(missing)])
        assert rc == 1
        assert "Datei nicht gefunden" in capsys.readouterr().err

    def test_cli_returns_1_for_empty_directory(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        empty_dir = tmp_path / "empty_sets"
        empty_dir.mkdir()
        rc = validate_kb.main([str(empty_dir)])
        assert rc == 1
        assert "Keine JSON-Dateien" in capsys.readouterr().err
