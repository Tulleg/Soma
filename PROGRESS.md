# PROGRESS.md — Aktueller Arbeitsstand & Agent-Handoff

**Zuletzt aktualisiert:** 2026-12-11
**Aktuelle Phase:** Phase 0 — Content-Pipeline & Wissensdatenbank (Neuaufbau unter Pop!_OS)
**Aktiver Task:** P0.3 (Daten-Extraktion der 4 definierten YouTube-Playlists & Zusammenführung)
**Letzter QA-Status:** PASSED — `pipeline/.venv/bin/pytest -v`: 175 passed, 0 failed (P0.1 & P0.2)

---

## Erledigt
- [x] Architektur, Design-System (`DESIGN_SYSTEM.md`), Datenmodell (`DATA_CONTRACT.md`) und Agent-Setup (`.claude/agents/qa-tester.md`).
- [x] **P0.1 Pipeline-Skripte:** `pipeline/extract_playlist.py` (`yt-dlp` VTT-Download in Temp-Dir, VTT-Bereinigung/Deduplizierung, konfigurierbare KI-CLI `claude -p` -> `pipeline/sets/<name>.json`) und `pipeline/merge_sets.py` (Deduplizierung nach `exercise_id`, Merging von `goals`/`target_areas`/`contraindications`, `progressions` & `course_templates` -> `pipeline/yoga_knowledge_base.json`).
- [x] **P0.2 Schema-Validator & QA-Tests:** `pipeline/validate_kb.py` (Pflichtfelder, Enums inkl. `bandha` & `male_stamina`, `breath_ratio`, eindeutige IDs, Referenz-Integrität, Esoterik-Blacklist, Exit-Code 0/1) sowie 175 gemockte `pytest`-Tests in `pipeline/tests/`.

## Nächster konkreter Schritt (P0.3)
1. Die 4 definierten YouTube-Playlists einzeln mit `pipeline/extract_playlist.py` extrahieren (`pranayama_anfaenger`, `hatha_anfaenger_10w`, `entspannung_8w`, `office_yoga`).
2. Alle Sets mit `pipeline/merge_sets.py` in `pipeline/yoga_knowledge_base.json` zusammenführen.
3. Einzel-Sets und Master-Datei mit `pipeline/validate_kb.py` prüfen und Qualitäts-Review (P0.4) vorbereiten.

## Session-Log
- **2026-12-11:** Neuaufbau nach OS-Wechsel auf Pop!_OS via Bootstrap-Skript initialisiert.
- **2026-12-11:** **P0.1 & P0.2 abgeschlossen.** `pipeline/extract_playlist.py`, `pipeline/merge_sets.py`, `pipeline/validate_kb.py` und `pipeline/tests/` (`conftest.py`, `test_validate_kb.py`, `test_extract_playlist.py`, `test_merge_sets.py`) erstellt. Der unabhängige `qa-tester`-Agent fand im ersten Durchlauf einen echten Bug in `merge_sets.py` (`warnings=stats.warnings or []` verschluckte Kategorie-Konflikt-Warnungen); nach dem Fix liefen alle **175/175 `pytest`-Tests** grün.
