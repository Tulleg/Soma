"""Integration & quality-audit tests for the real Phase 0 datasets.

Validates all 4 extracted playlist sets in ``pipeline/sets/`` and the merged
master file ``pipeline/yoga_knowledge_base.json`` against ``DATA_CONTRACT.md``,
``CLAUDE.md`` (no esoterics, Play Store compliance), and P0.4 review criteria.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Any

import pytest

from pipeline import merge_sets, validate_kb

PIPELINE_DIR = Path(__file__).resolve().parent.parent
SETS_DIR = PIPELINE_DIR / "sets"
MASTER_FILE = PIPELINE_DIR / "yoga_knowledge_base.json"

EXPECTED_SET_NAMES: tuple[str, ...] = (
    "beckenboden_maenner",
    "entspannung_8w",
    "hatha_anfaenger_10w",
    "office_yoga",
    "pranayama_anfaenger",
)

# Play Store compliance: explicit / non-clinical sexual language is forbidden in
# training data (see CLAUDE.md section 4).
EXPLICIT_PLAYSTORE_RE = re.compile(
    r"\b(?:sex(?:uell)?|penis|vagina|erektion|orgasmus|ejakulation|samenerguss|"
    r"porno|erotik|erotisch|libido|potenz|genital(?:ien)?)\b",
    re.IGNORECASE,
)


def _load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _breath_ratio_total_seconds(ratio: str) -> int:
    parts = [int(p) for p in ratio.split("-")]
    return sum(parts)


def _iter_all_text_fields(kb: dict[str, Any]) -> list[tuple[str, str]]:
    """Yield (field_path, text) for every human-readable string in a KB dict."""
    items: list[tuple[str, str]] = []
    for ex in kb.get("exercises", []):
        eid = ex.get("exercise_id", "<unknown>")
        items.append((f"{eid}.name_de", str(ex.get("name_de", ""))))
        if ex.get("name_sanskrit"):
            items.append((f"{eid}.name_sanskrit", str(ex["name_sanskrit"])))
        for idx, area in enumerate(ex.get("target_areas", [])):
            items.append((f"{eid}.target_areas[{idx}]", str(area)))
        for idx, contra in enumerate(ex.get("contraindications", [])):
            items.append((f"{eid}.contraindications[{idx}]", str(contra)))
        for idx, cue in enumerate(ex.get("anatomical_cues", [])):
            items.append((f"{eid}.anatomical_cues[{idx}]", str(cue)))
    for tmpl in kb.get("course_templates", []):
        tid = tmpl.get("template_id", "<unknown>")
        items.append((f"{tid}.session_focus", str(tmpl.get("session_focus", ""))))
    return items


@pytest.fixture(scope="module")
def master_kb() -> dict[str, Any]:
    assert MASTER_FILE.is_file(), f"Master-Datei fehlt: {MASTER_FILE}"
    return _load_json(MASTER_FILE)


# ---------------------------------------------------------------------------
# 1. File Presence & Validator Zero-Error Checks
# ---------------------------------------------------------------------------


class TestFilesAndSchemaValidation:
    def test_all_four_expected_set_files_and_master_exist(self) -> None:
        actual_stems = sorted(p.stem for p in SETS_DIR.glob("*.json"))
        assert actual_stems == sorted(EXPECTED_SET_NAMES)
        assert MASTER_FILE.is_file()

    @pytest.mark.parametrize("set_name", EXPECTED_SET_NAMES)
    def test_validate_file_passes_for_each_set(self, set_name: str) -> None:
        set_path = SETS_DIR / f"{set_name}.json"
        errors = validate_kb.validate_file(set_path)
        assert errors == [], f"Validierungsfehler in {set_path.name}: {errors}"

    def test_validate_file_passes_for_master_kb(self) -> None:
        errors = validate_kb.validate_file(MASTER_FILE)
        assert errors == [], f"Validierungsfehler in Master-KB: {errors}"

    def test_validate_kb_cli_default_targets_exit_code_zero(self) -> None:
        assert validate_kb.main([]) == 0

    @pytest.mark.parametrize(
        "json_path",
        [*(SETS_DIR / f"{name}.json" for name in EXPECTED_SET_NAMES), MASTER_FILE],
        ids=[*EXPECTED_SET_NAMES, "master"],
    )
    def test_no_unexpected_extra_keys_outside_data_contract(
        self, json_path: Path
    ) -> None:
        data = _load_json(json_path)
        assert set(data.keys()) == set(validate_kb.REQUIRED_ROOT_KEYS)
        for ex in data["exercises"]:
            assert set(ex.keys()) == set(validate_kb.REQUIRED_EXERCISE_KEYS)
        for prog in data["progressions"]:
            assert set(prog.keys()) == set(validate_kb.REQUIRED_PROGRESSION_KEYS)
        for tmpl in data["course_templates"]:
            assert set(tmpl.keys()) == set(validate_kb.REQUIRED_COURSE_TEMPLATE_KEYS)


# ---------------------------------------------------------------------------
# 2. Coverage, Quality, Anti-Esoteric & Play Store Compliance
# ---------------------------------------------------------------------------


class TestMasterKnowledgeBaseQuality:
    def test_minimum_volume_and_full_category_and_goal_coverage(
        self, master_kb: dict[str, Any]
    ) -> None:
        exercises = master_kb["exercises"]
        assert len(exercises) >= 40, (
            f"Mindestens 40 Übungen erwartet, gefunden: {len(exercises)}"
        )

        categories = {ex["category"] for ex in exercises}
        assert categories == validate_kb.ALLOWED_CATEGORIES
        assert "bandha" in categories

        goals = {goal for ex in exercises for goal in ex["goals"]}
        assert goals == validate_kb.ALLOWED_GOALS
        assert "male_stamina" in goals

        male_stamina_exercises = [
            ex for ex in exercises if "male_stamina" in ex["goals"]
        ]
        assert len(male_stamina_exercises) >= 10

    def test_every_exercise_has_cues_snake_case_ids_and_consistent_audio_key(
        self, master_kb: dict[str, Any]
    ) -> None:
        seen_audio_keys: set[str] = set()
        for ex in master_kb["exercises"]:
            eid = ex["exercise_id"]
            assert validate_kb.SNAKE_CASE_RE.fullmatch(eid)
            assert ex["audio_asset_key"] == eid, (
                f"Inkonsistenter audio_asset_key bei {eid}: {ex['audio_asset_key']!r}"
            )
            assert ex["audio_asset_key"] not in seen_audio_keys
            seen_audio_keys.add(ex["audio_asset_key"])

            cues = ex["anatomical_cues"]
            assert len(cues) >= 2, (
                f"{eid} hat weniger als 2 anatomische Cues ({len(cues)})"
            )
            for cue in cues:
                assert len(cue.strip()) >= 15, f"Verdächtig kurzer Cue in {eid}: {cue!r}"

    @pytest.mark.parametrize(
        "json_path",
        [*(SETS_DIR / f"{name}.json" for name in EXPECTED_SET_NAMES), MASTER_FILE],
        ids=[*EXPECTED_SET_NAMES, "master"],
    )
    def test_zero_esoteric_hits_and_play_store_compliant_wording(
        self, json_path: Path
    ) -> None:
        data = _load_json(json_path)
        for field_path, text in _iter_all_text_fields(data):
            esoteric_hits = validate_kb.find_esoteric_terms(text)
            assert esoteric_hits == [], (
                f"Esoterik-Treffer in {json_path.name} ({field_path}): {esoteric_hits} -> {text!r}"
            )
            explicit_hits = EXPLICIT_PLAYSTORE_RE.findall(text)
            assert explicit_hits == [], (
                f"Play-Store-widrige Sprache in {json_path.name} ({field_path}): "
                f"{explicit_hits} -> {text!r}"
            )

    def test_full_referential_integrity_and_realistic_durations(
        self, master_kb: dict[str, Any]
    ) -> None:
        exercise_ids = {ex["exercise_id"] for ex in master_kb["exercises"]}
        prog_exercise_ids = set()
        for prog in master_kb["progressions"]:
            assert prog["exercise_id"] in exercise_ids
            assert 30 <= prog["duration_seconds"] <= 1800, (
                f"Unplausible Dauer in {prog}"
            )
            prog_exercise_ids.add(prog["exercise_id"])

        tmpl_exercise_ids = set()
        for tmpl in master_kb["course_templates"]:
            for ref_id in tmpl["exercise_ids"]:
                assert ref_id in exercise_ids
                tmpl_exercise_ids.add(ref_id)

        # Every exercise should be reachable both in progressions and course_templates
        assert exercise_ids == prog_exercise_ids
        assert exercise_ids == tmpl_exercise_ids

    def test_safety_critical_exercises_carry_medical_contraindications(
        self, master_kb: dict[str, Any]
    ) -> None:
        by_id = {ex["exercise_id"]: ex for ex in master_kb["exercises"]}

        expected_safety_checks = {
            "pranayama_kapalabhati": {"bluthochdruck_unbehandelt", "schwangerschaft"},
            "bandha_uddiyana_bandha": {"schwangerschaft", "bluthochdruck_unbehandelt"},
            "asana_kopfstand": {"bluthochdruck_unbehandelt", "glaukom"},
            "asana_unterstuetzter_schulterstand": {"glaukom", "bluthochdruck_unbehandelt"},
            "bandha_mula_bandha": {"frische_urologische_operation"},
        }

        for ex_id, required_contras in expected_safety_checks.items():
            assert ex_id in by_id, f"Schlüsselübung fehlt: {ex_id}"
            actual = set(by_id[ex_id]["contraindications"])
            missing = required_contras - actual
            assert not missing, (
                f"Fehlende Pflicht-Kontraindikationen bei {ex_id}: {missing} (vorhanden: {actual})"
            )

    def test_pelvic_floor_set_covers_all_three_pillars_and_safety_contraindications(
        self, master_kb: dict[str, Any]
    ) -> None:
        pelvic_set = _load_json(SETS_DIR / "beckenboden_maenner.json")
        pelvic_exercises = pelvic_set["exercises"]
        assert len(pelvic_exercises) >= 10

        categories = {ex["category"] for ex in pelvic_exercises}
        assert {"bandha", "asana", "pranayama", "relaxation"}.issubset(categories)

        pelvic_ids = {ex["exercise_id"] for ex in pelvic_exercises}
        assert "bandha_reverse_kegels" in pelvic_ids
        assert "bandha_beckenboden_aktivierung_basis" in pelvic_ids
        assert "bandha_ashwini_mudra" in pelvic_ids
        assert "bandha_atem_beckenboden_synergie" in pelvic_ids
        assert "asana_malasana" in pelvic_ids
        assert "relaxation_konstruktive_ruheposition" in pelvic_ids

        # Every bandha in the pelvic floor set must carry urological/pelvic safety contraindications
        for ex in pelvic_exercises:
            if ex["category"] == "bandha":
                contras = set(ex["contraindications"])
                assert {
                    "frische_urologische_operation",
                    "akute_beckenbodenentzuendung",
                }.issubset(contras), f"Sicherheits-Kontraindikation fehlt bei {ex['exercise_id']}"

        # Verify course templates exist and all pelvic exercises exist in master KB
        template_ids = {t["template_id"] for t in pelvic_set["course_templates"]}
        assert {
            "pelvic_control_w1",
            "pelvic_kegel_breath_w2",
            "pelvic_control_w3",
        }.issubset(template_ids)

        master_ids = {ex["exercise_id"] for ex in master_kb["exercises"]}
        assert pelvic_ids.issubset(master_ids)

    def test_four_breath_synced_kegel_exercises_match_specification_and_anatomy_cues(
        self, master_kb: dict[str, Any]
    ) -> None:
        by_id = {ex["exercise_id"]: ex for ex in master_kb["exercises"]}
        prog_by_id: dict[str, dict[int, dict[str, Any]]] = defaultdict(dict)
        for prog in master_kb["progressions"]:
            prog_by_id[prog["exercise_id"]][prog["week_number"]] = prog

        expected_kegels = {
            "bandha_kegel_atem_kopplung": (
                "Atem-Beckenboden-Kopplung",
                "4-0-4-0",
                "5-0-5-2",
            ),
            "bandha_kegel_kraft_ausdauer": (
                "Kegel-Anspannung & Halten",
                "4-0-4-2",
                "4-4-6-2",
            ),
            "bandha_reverse_kegel_entspannung": (
                "Reverse Kegels (Entspannung)",
                "4-2-4-0",
                "5-3-5-2",
            ),
            "bandha_kegel_intervall": (
                "Kegel-Intervall (Anziehen & Lösen)",
                "3-0-3-0",
                "4-0-4-2",
            ),
        }

        for ex_id, (expected_name, w1_ratio, w4_ratio) in expected_kegels.items():
            assert ex_id in by_id, f"Übung fehlt in Master-KB: {ex_id}"
            ex = by_id[ex_id]
            assert ex["name_de"] == expected_name
            assert ex["category"] == "bandha"
            assert set(ex["goals"]) == {
                "male_stamina",
                "core_stability",
                "stress_relief",
            }
            assert ex["audio_asset_key"] == ex_id

            joined_cues = " ".join(ex["anatomical_cues"])
            assert "Einatmen:" in joined_cues, f"Einatmen-Cue fehlt bei {ex_id}"
            assert "Ausatmen:" in joined_cues, f"Ausatmen-Cue fehlt bei {ex_id}"
            assert "Gesäß" in joined_cues and "Bauch" in joined_cues and "Kiefer" in joined_cues, (
                f"Lockerungs-Hinweis (Gesäß/Bauch/Kiefer) fehlt bei {ex_id}"
            )

            weeks = prog_by_id[ex_id]
            assert set(weeks.keys()) == {1, 2, 3, 4}
            assert weeks[1]["breath_ratio"] == w1_ratio
            assert weeks[4]["breath_ratio"] == w4_ratio
            assert weeks[4]["duration_seconds"] > weeks[1]["duration_seconds"]


# ---------------------------------------------------------------------------
# 3. Monotonic Progressions on Key Exercises
# ---------------------------------------------------------------------------


class TestKeyExerciseProgressions:
    @pytest.mark.parametrize(
        ("exercise_id", "min_steps", "expect_ratio_growth"),
        [
            ("pranayama_nadi_shodhana", 5, True),
            ("pranayama_bauchatmung", 3, True),
            ("bandha_mula_bandha", 3, True),
            ("pranayama_kapalabhati", 4, False),
            ("bandha_reverse_kegels", 4, True),
            ("bandha_beckenboden_aktivierung_basis", 4, True),
            ("bandha_ashwini_mudra", 4, True),
            ("bandha_kegel_atem_kopplung", 4, True),
            ("bandha_kegel_kraft_ausdauer", 4, True),
            ("bandha_reverse_kegel_entspannung", 4, True),
            ("bandha_kegel_intervall", 4, True),
            ("asana_malasana", 4, True),
            ("pranayama_ausatmung_liegend_beckenfokus", 4, True),
        ],
    )
    def test_key_exercise_progressions_are_realistic_and_monotonic(
        self,
        master_kb: dict[str, Any],
        exercise_id: str,
        min_steps: int,
        expect_ratio_growth: bool,
    ) -> None:
        by_ex: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for prog in master_kb["progressions"]:
            by_ex[prog["exercise_id"]].append(prog)

        steps = sorted(by_ex[exercise_id], key=lambda p: p["week_number"])
        assert len(steps) >= min_steps, (
            f"{exercise_id}: mindestens {min_steps} Progressionsstufen erwartet, gefunden: {len(steps)}"
        )

        # Weeks strictly increasing, durations monotonically non-decreasing with overall growth
        weeks = [s["week_number"] for s in steps]
        durations = [s["duration_seconds"] for s in steps]
        assert weeks == sorted(set(weeks))
        assert durations == sorted(durations), (
            f"{exercise_id}: Dauer fällt ab über Wochen: {list(zip(weeks, durations))}"
        )
        assert durations[-1] > durations[0], (
            f"{exercise_id}: Dauer sollte über die Wochen ansteigen: {durations}"
        )

        if expect_ratio_growth:
            ratios = [s["breath_ratio"] for s in steps]
            assert all(isinstance(r, str) for r in ratios), (
                f"{exercise_id}: Atemverhältnis fehlt in Progression: {ratios}"
            )
            totals = [_breath_ratio_total_seconds(r) for r in ratios if r is not None]
            assert totals == sorted(totals), (
                f"{exercise_id}: Atemzyklus-Gesamtdauer fällt ab: {list(zip(weeks, ratios))}"
            )
            assert totals[-1] > totals[0], (
                f"{exercise_id}: Atemzyklus sollte über die Wochen anspruchsvoller werden: {ratios}"
            )


# ---------------------------------------------------------------------------
# 4. Reproducible Merge Verification
# ---------------------------------------------------------------------------


class TestReproducibleMerge:
    def test_merge_sets_dir_reproduces_master_kb_identically(
        self, tmp_path: Path
    ) -> None:
        remerged_path = tmp_path / "remerged_yoga_knowledge_base.json"
        stats, errors = merge_sets.merge_sets_dir(
            sets_dir=SETS_DIR,
            output_path=remerged_path,
            validate=True,
        )

        assert errors == []
        assert stats.files_merged == len(EXPECTED_SET_NAMES)
        assert stats.warnings == [], (
            f"Unerwartete Merge-Warnungen (z. B. Kategorie-Konflikte): {stats.warnings}"
        )

        expected_text = MASTER_FILE.read_text(encoding="utf-8")
        actual_text = remerged_path.read_text(encoding="utf-8")
        assert json.loads(actual_text) == json.loads(expected_text)
        assert actual_text == expected_text
