# PROGRESS.md — Aktueller Arbeitsstand & Agent-Handoff

**Zuletzt aktualisiert:** 2026-12-11
**Aktuelle Phase:** Phase 1 — Expo-Setup, Session-Player, Freier Timer & Einzelübungen (MVP)
**Aktiver Task:** P1.1 (Projekt-Bootstrap: Expo SDK 52+, Expo Router, TypeScript strict, NativeWind inkl. Theme-Tokens aus `DESIGN_SYSTEM.md` und Reanimated in `apps/mobile`)
**Letzter QA-Status:** PASSED — `pipeline/.venv/bin/pytest -v`: 214 passed, 0 failed & `validate_kb.py`: 5/5 OK (P0.3 & P0.4)

---

## Erledigt
- [x] Architektur, Design-System (`DESIGN_SYSTEM.md`), Datenmodell (`DATA_CONTRACT.md`) und Agent-Setup (`.claude/agents/qa-tester.md`).
- [x] **P0.1 Pipeline-Skripte:** `pipeline/extract_playlist.py` (`yt-dlp` VTT-Download in Temp-Dir, VTT-Bereinigung/Deduplizierung, konfigurierbare KI-CLI inkl. `{prompt}`/`{prompt_file}`-Platzhalter -> `pipeline/sets/<name>.json`) und `pipeline/merge_sets.py` (Deduplizierung nach `exercise_id`, Merging von `goals`/`target_areas`/`contraindications`, `progressions` & `course_templates` -> `pipeline/yoga_knowledge_base.json`).
- [x] **P0.2 Schema-Validator & QA-Tests:** `pipeline/validate_kb.py` (Pflichtfelder, Enums inkl. `bandha` & `male_stamina`, `breath_ratio`, eindeutige IDs, Referenz-Integrität, Esoterik-Blacklist, Exit-Code 0/1) sowie 175 gemockte `pytest`-Tests in `pipeline/tests/`.
- [x] **P0.3 Daten-Extraktion:** Alle 4 YouTube-Playlists einzeln extrahiert (`pranayama_anfaenger`, `hatha_anfaenger_10w`, `entspannung_8w`, `office_yoga`) und via `pipeline/merge_sets.py` in `pipeline/yoga_knowledge_base.json` zusammengeführt (88 eindeutige Übungen, 127 Progressionen, 28 Kurs-Templates).
- [x] **P0.4 Manuelles Review & QA-Freigabe:** Alle 4 Sets und die Master-Wissensdatenbank geprüft, 1 Esoterik-Treffer (`Skandha Chakra` -> `Skandha Sanchalana`) bereinigt, 5 semantische Duplikat-IDs vereinheitlicht, Kontraindikations-Slugs standardisiert, überschneidende Progressionskurven monoton ausgerichtet und mit 214 grünen `pytest`-Tests (inkl. 26 Echt-Daten-Integrationstests) freigegeben. **Phase 0 komplett abgeschlossen!**

## Nächster konkreter Schritt (P1.1)
1. Expo-App (SDK 52+) mit Expo Router, TypeScript (`strict: true`), NativeWind (inkl. Theme-Tokens aus `DESIGN_SYSTEM.md`) und `react-native-reanimated` in `apps/mobile/` initialisieren.
2. Jest + `@testing-library/react-native` und `npx tsc --noEmit` für `apps/mobile/` lauffähig einrichten.
3. QA-Check durch `qa-tester` ausführen und sauber committen.

## Session-Log
- **2026-12-11:** Neuaufbau nach OS-Wechsel auf Pop!_OS via Bootstrap-Skript initialisiert.
- **2026-12-11:** **P0.1 & P0.2 abgeschlossen.** `pipeline/extract_playlist.py`, `pipeline/merge_sets.py`, `pipeline/validate_kb.py` und `pipeline/tests/` (`conftest.py`, `test_validate_kb.py`, `test_extract_playlist.py`, `test_merge_sets.py`) erstellt. Der unabhängige `qa-tester`-Agent fand im ersten Durchlauf einen echten Bug in `merge_sets.py` (`warnings=stats.warnings or []` verschluckte Kategorie-Konflikt-Warnungen); nach dem Fix liefen alle **175/175 `pytest`-Tests** grün.
- **2026-12-11:** **P0.3 & P0.4 abgeschlossen (Phase 0 fertig!).** `extract_playlist.py` um `{prompt}`/`{prompt_file}`-Platzhalter (für `agy -p`) und faire Multi-Video-Budgetverteilung (Water-Filling) erweitert. Alle 4 YouTube-Playlists extrahiert (`pipeline/sets/*.json`), manuell gereviewt (ID-Vereinheitlichung, Kontraindikations-Standardisierung, monotone Progressionen, 0 Esoterik-Treffer) und zu `pipeline/yoga_knowledge_base.json` gemergt (88 Übungen, 127 Progressionen, 28 Kurs-Templates). Der unabhängige `qa-tester`-Agent ergänzte 39 neue Tests (u. a. `pipeline/tests/test_knowledge_base_integration.py`): **214/214 `pytest`-Tests** & `validate_kb.py` (5/5 Dateien) 100 % grün. Nächster Schritt: **Phase 1 / P1.1** (`apps/mobile`).
