#!/usr/bin/env python3
"""Merge individual playlist JSON sets into the master yoga_knowledge_base.json.

Reads all ``*.json`` files from ``pipeline/sets/`` in deterministic alphabetical order,
deduplicates exercises by ``exercise_id`` (merging non-conflicting list fields such as
``goals``, ``target_areas``, and ``contraindications``), deduplicates progressions and
course templates, writes ``pipeline/yoga_knowledge_base.json``, and validates the result
against ``DATA_CONTRACT.md``.
"""

from __future__ import annotations

import argparse
import copy
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

try:
    from pipeline.validate_kb import SCHEMA_VERSION, validate_knowledge_base
except ImportError:
    from validate_kb import SCHEMA_VERSION, validate_knowledge_base


@dataclass
class MergeStats:
    """Summary metrics produced by merging playlist sets."""

    files_merged: int = 0
    total_exercises_seen: int = 0
    unique_exercises: int = 0
    duplicate_exercises_merged: int = 0
    unique_progressions: int = 0
    duplicate_progressions_skipped: int = 0
    unique_templates: int = 0
    duplicate_templates_skipped: int = 0
    warnings: list[str] = field(default_factory=list)


def _merge_unique_str_list(base: list[str], incoming: list[str]) -> list[str]:
    """Merge two string lists preserving first-seen order without duplicates."""
    result: list[str] = []
    seen: set[str] = set()
    for item in [*base, *incoming]:
        if isinstance(item, str) and item not in seen:
            seen.add(item)
            result.append(item)
    return result


def _merge_exercise_records(
    existing: dict[str, Any],
    incoming: dict[str, Any],
    source_name: str,
    warnings: list[str],
) -> dict[str, Any]:
    """Merge a duplicate exercise record into the existing canonical record."""
    merged = copy.deepcopy(existing)
    ex_id = existing.get("exercise_id", "<unknown>")

    # Warn if category differs, keeping the canonical (first-seen) category
    if (
        incoming.get("category") is not None
        and existing.get("category") is not None
        and incoming["category"] != existing["category"]
    ):
        warnings.append(
            f"Kategorie-Konflikt für '{ex_id}' in {source_name}: "
            f"behalte '{existing['category']}', ignoriere '{incoming['category']}'."
        )

    # Fill missing Sanskrit name if canonical record had None/empty
    if not merged.get("name_sanskrit") and incoming.get("name_sanskrit"):
        merged["name_sanskrit"] = incoming["name_sanskrit"]

    # Union list fields cleanly
    for list_field in ("goals", "target_areas", "contraindications"):
        base_list = merged.get(list_field)
        inc_list = incoming.get(list_field)
        if isinstance(base_list, list) and isinstance(inc_list, list):
            merged[list_field] = _merge_unique_str_list(base_list, inc_list)

    # Fallback anatomical_cues only if canonical record had none
    if (
        (not isinstance(merged.get("anatomical_cues"), list) or not merged["anatomical_cues"])
        and isinstance(incoming.get("anatomical_cues"), list)
        and incoming["anatomical_cues"]
    ):
        merged["anatomical_cues"] = list(incoming["anatomical_cues"])

    return merged


def merge_set_dicts(
    named_sets: list[tuple[str, dict[str, Any]]],
) -> tuple[dict[str, Any], MergeStats]:
    """Merge a list of (source_name, set_dict) pairs into a single knowledge base dict."""
    if not named_sets:
        raise ValueError("Mindestens ein Set wird zum Zusammenführen benötigt.")

    stats = MergeStats(files_merged=len(named_sets))
    exercises_by_id: dict[str, dict[str, Any]] = {}
    exercise_order: list[str] = []

    progressions_by_key: dict[tuple[str, int], dict[str, Any]] = {}
    templates_by_id: dict[str, dict[str, Any]] = {}

    for source_name, data in named_sets:
        if not isinstance(data, dict):
            raise ValueError(f"Set '{source_name}' enthält kein gültiges JSON-Objekt.")

        # 1. Exercises
        raw_exercises = data.get("exercises", [])
        if not isinstance(raw_exercises, list):
            raise ValueError(f"Feld 'exercises' in '{source_name}' muss eine Liste sein.")

        for ex in raw_exercises:
            if not isinstance(ex, dict) or not isinstance(ex.get("exercise_id"), str):
                raise ValueError(
                    f"Ungültiger Übungs-Eintrag ohne 'exercise_id' in '{source_name}'."
                )
            stats.total_exercises_seen += 1
            ex_id = ex["exercise_id"]
            if ex_id not in exercises_by_id:
                exercises_by_id[ex_id] = copy.deepcopy(ex)
                # Ensure list fields inside single record are deduplicated
                for list_field in ("goals", "target_areas", "contraindications"):
                    if isinstance(exercises_by_id[ex_id].get(list_field), list):
                        exercises_by_id[ex_id][list_field] = _merge_unique_str_list(
                            exercises_by_id[ex_id][list_field], []
                        )
                exercise_order.append(ex_id)
            else:
                stats.duplicate_exercises_merged += 1
                exercises_by_id[ex_id] = _merge_exercise_records(
                    exercises_by_id[ex_id],
                    ex,
                    source_name=source_name,
                    warnings=stats.warnings,
                )

        # 2. Progressions
        raw_progressions = data.get("progressions", [])
        if not isinstance(raw_progressions, list):
            raise ValueError(
                f"Feld 'progressions' in '{source_name}' muss eine Liste sein."
            )

        for prog in raw_progressions:
            if not isinstance(prog, dict):
                raise ValueError(f"Ungültiger Progression-Eintrag in '{source_name}'.")
            p_ex_id = prog.get("exercise_id")
            p_week = prog.get("week_number")
            if isinstance(p_ex_id, str) and isinstance(p_week, int) and not isinstance(p_week, bool):
                key = (p_ex_id, p_week)
                if key in progressions_by_key:
                    stats.duplicate_progressions_skipped += 1
                else:
                    progressions_by_key[key] = copy.deepcopy(prog)
            else:
                raise ValueError(
                    f"Progression in '{source_name}' benötigt gültige 'exercise_id' und 'week_number'."
                )

        # 3. Course templates
        raw_templates = data.get("course_templates", [])
        if not isinstance(raw_templates, list):
            raise ValueError(
                f"Feld 'course_templates' in '{source_name}' muss eine Liste sein."
            )

        for tmpl in raw_templates:
            if not isinstance(tmpl, dict) or not isinstance(tmpl.get("template_id"), str):
                raise ValueError(
                    f"Ungültiger course_templates-Eintrag ohne 'template_id' in '{source_name}'."
                )
            t_id = tmpl["template_id"]
            if t_id in templates_by_id:
                stats.duplicate_templates_skipped += 1
                stats.warnings.append(
                    f"Doppelte template_id '{t_id}' in {source_name} übersprungen."
                )
            else:
                templates_by_id[t_id] = copy.deepcopy(tmpl)

    merged_exercises = [exercises_by_id[ex_id] for ex_id in exercise_order]
    merged_progressions = [
        progressions_by_key[k] for k in sorted(progressions_by_key.keys())
    ]
    merged_templates = sorted(
        templates_by_id.values(),
        key=lambda t: (
            t["week_number"] if isinstance(t.get("week_number"), int) else 0,
            str(t.get("template_id", "")),
        ),
    )

    stats.unique_exercises = len(merged_exercises)
    stats.unique_progressions = len(merged_progressions)
    stats.unique_templates = len(merged_templates)

    master = {
        "schema_version": SCHEMA_VERSION,
        "exercises": merged_exercises,
        "progressions": merged_progressions,
        "course_templates": merged_templates,
    }
    return master, stats


def merge_sets_dir(
    sets_dir: Path,
    output_path: Path,
    validate: bool = True,
) -> tuple[MergeStats, list[str]]:
    """Load all *.json files in sets_dir, merge them, write output_path, and validate."""
    if not sets_dir.is_dir():
        raise FileNotFoundError(f"Set-Verzeichnis nicht gefunden: {sets_dir}")

    set_files = sorted(sets_dir.glob("*.json"))
    if not set_files:
        raise FileNotFoundError(
            f"Keine .json-Dateien im Verzeichnis gefunden: {sets_dir}"
        )

    named_sets: list[tuple[str, dict[str, Any]]] = []
    for set_file in set_files:
        try:
            data = json.loads(set_file.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError(f"Ungültiges JSON in {set_file}: {exc}") from exc
        named_sets.append((set_file.name, data))

    master, stats = merge_set_dicts(named_sets)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(master, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    validation_errors = validate_knowledge_base(master) if validate else []
    return stats, validation_errors


def build_parser() -> argparse.ArgumentParser:
    pipeline_dir = Path(__file__).resolve().parent
    default_sets_dir = pipeline_dir / "sets"
    default_output = pipeline_dir / "yoga_knowledge_base.json"

    parser = argparse.ArgumentParser(
        description=(
            "Führt alle JSON-Dateien aus pipeline/sets/ dedupliziert in "
            "pipeline/yoga_knowledge_base.json zusammen."
        )
    )
    parser.add_argument(
        "--sets-dir",
        type=Path,
        default=default_sets_dir,
        help=f"Verzeichnis mit Einzel-Sets (Standard: {default_sets_dir}).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=default_output,
        help=f"Zieldatei für die Master-Wissensdatenbank (Standard: {default_output}).",
    )
    parser.add_argument(
        "--skip-validation",
        action="store_true",
        help="Überspringt die automatische DATA_CONTRACT-Validierung nach dem Zusammenführen.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        stats, errors = merge_sets_dir(
            sets_dir=args.sets_dir,
            output_path=args.output,
            validate=not args.skip_validation,
        )
    except (FileNotFoundError, ValueError) as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    for warning in stats.warnings:
        print(f"[WARN] {warning}", file=sys.stderr)

    if errors:
        print(
            f"[FAIL] Master-Datei geschrieben ({args.output}), "
            f"aber {len(errors)} Validierungsfehler gefunden:",
            file=sys.stderr,
        )
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(
        f"[OK] {stats.files_merged} Sets zusammengeführt -> {args.output} "
        f"({stats.unique_exercises} Übungen, {stats.duplicate_exercises_merged} Duplikate zusammengeführt, "
        f"{stats.unique_progressions} Progressionen, {stats.unique_templates} Kurs-Templates)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
