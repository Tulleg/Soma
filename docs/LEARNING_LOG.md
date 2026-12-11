# LEARNING_LOG.md — Projekt-Lernbuch

Hier wird nach jedem Entwicklungsschritt verständlich festgehalten, **was** wir gebaut haben, **warum** diese Technik gewählt wurde, **wie es getestet wurde** und **welche Fachbegriffe** dahinterstecken.

---

## Schritt 0: Neuaufbau auf Pop!_OS & Agent-Fundament
- **Was wir gemacht haben:** Ordnerstruktur, alle Steuerungsdateien (`CLAUDE.md`, `FEATURES.md`, `PROGRESS.md`, `DATA_CONTRACT.md`, `DESIGN_SYSTEM.md`, `.claude/agents/qa-tester.md`, `.gitignore`) und das Git-Repository neu aufgesetzt.
- **Warum wir das so machen:** Alle Regeln, Schemas und Design-Vorgaben liegen als Markdown-Dateien im Repo. So können Claude Code und Antigravity CLI sofort wieder auf demselben professionellen Stand ansetzen.

## Schritt 1 (P0.1 & P0.2): Content-Pipeline, Deduplizierung & Schema-Validator
- **Was wir gemacht haben:** Drei Python-CLI-Skripte in `pipeline/` gebaut:
  1. `pipeline/extract_playlist.py` lädt deutsche YouTube-Untertitel (`.vtt`) mit `yt-dlp` in ein temporäres Verzeichnis, entfernt Zeitstempel, HTML-Tags und doppelt rollende Zeilen und schickt den sauberen Text an die lokale KI-CLI (`claude -p`, konfigurierbar via `--cli-cmd`), um strukturierte Übungs-Sets unter `pipeline/sets/<name>.json` zu erzeugen.
  2. `pipeline/merge_sets.py` liest alle Einzel-Sets deterministisch ein, führt doppelte Übungen anhand ihrer `exercise_id` intelligent zusammen (inkl. Vereinigung von `goals`, `target_areas` und `contraindications`) und erzeugt `pipeline/yoga_knowledge_base.json`.
  3. `pipeline/validate_kb.py` prüft Einzel-Sets und die Master-Datei streng gegen `DATA_CONTRACT.md` (Pflichtfelder, Enums inkl. `bandha` und `male_stamina`, `breath_ratio`-Format, eindeutige IDs, Referenz-Integrität und Esoterik-Blacklist) und bricht bei Fehlern mit Exit-Code `1` ab.
- **Warum wir das so machen:** So trennen wir die Daten-Extraktion sauber von der Mobile App. Fehlerhafte KI-Ausgaben, kaputte Querverweise oder unerwünschte Esoterik-Begriffe werden automatisch abgefangen, bevor auch nur eine einzige Datei in die SQLite-Datenbank der App gelangt.
- **Wie wir es getestet haben:** Der unabhängige `qa-tester`-Agent hat **175 automatisierte `pytest`-Tests** in `pipeline/tests/` geschrieben — vollständig mit Mock-Daten (ohne echte YouTube- oder KI-Aufrufe). Dabei entdeckte der Test-Agent sogar einen echten Bug in `merge_sets.py`: Bei `warnings=stats.warnings or []` erzeugte Python für eine leere Liste eine temporäre Wegwerf-Liste, wodurch Kategorie-Konflikt-Warnungen verloren gingen. Nach dem Fix liefen alle 175 Tests in unter 0,2 Sekunden grün.
- **Neue Begriffe:**
  - **Mocking:** Ersetzen externer Programme (`yt-dlp`, `claude -p`) durch kontrollierte Attrappen in Tests, damit Tests schnell, offline und 100 % reproduzierbar laufen.
  - **Referenz-Integrität:** Sicherstellen, dass jede `exercise_id` in `progressions` oder `course_templates` auch wirklich in der Liste `exercises` existiert.
  - **Exit-Code:** Numerischer Rückgabewert eines CLI-Programms (`0` = alles ok, `1` = Fehler), über den Skripte und Automatisierungen Fehler automatisch erkennen.

## Schritt 2 (P0.3 & P0.4): Playlist-Extraktion, Manuelles Review & Master-Wissensdatenbank
- **Was wir gemacht haben:** Alle 4 definierten YouTube-Playlists (`pranayama_anfaenger`, `hatha_anfaenger_10w`, `entspannung_8w`, `office_yoga`) einzeln mit `pipeline/extract_playlist.py` extrahiert, manuell überprüft (P0.4) und mit `pipeline/merge_sets.py` zur fertigen Master-Wissensdatenbank `pipeline/yoga_knowledge_base.json` (88 eindeutige Übungen, 127 Progressionen, 28 Kurs-Templates) zusammengeführt. Dabei wurde `extract_playlist.py` zusätzlich um `{prompt}`/`{prompt_file}`-Platzhalter (für `agy -p`) und eine faire Multi-Video-Budgetverteilung erweitert, damit lange Playlists am Ende keine Kurswochen abschneiden.
- **Warum wir das so machen:** Bei echten Playlist-Daten tauchen sofort Praxisprobleme auf: `agy -p` liest den Prompt nicht von `stdin`, lange 5- bis 10-Wochen-Playlists sprengen sonst harte Zeichenlimits, unterschiedliche Playlists vergeben leicht abweichende IDs (`bandha_mula` vs. `bandha_mula_bandha`) oder Kontraindikations-Schreibweisen (`unbehandelter_bluthochdruck` vs. `bluthochdruck_unbehandelt`), und der Validator fing sogar einen echten Blacklist-Treffer (`Skandha Chakra` → `Skandha Sanchalana`) ab. Durch die Bereinigung vor dem Merge bekommt die Mobile App in Phase 1 und der KI-Safety-Filter in Phase 2 eine extrem saubere, konsistente Datenbasis.
- **Wie wir es getestet haben:** Der unabhängige `qa-tester`-Agent hat die bestehenden 175 Tests um **39 neue `pytest`-Tests** auf insgesamt **214 grüne Tests** erweitert — darunter 26 neue Integrationstests (`pipeline/tests/test_knowledge_base_integration.py`) direkt gegen alle 4 echten Set-JSONs und `pipeline/yoga_knowledge_base.json` (Schema, 0 Esoterik- & Compliance-Treffer, Abdeckung aller Kategorien/Ziele inkl. `bandha` & `male_stamina`, monotone Progressionskurven und byte-identische Merge-Reproduzierbarkeit) sowie 13 Unit-Tests für Platzhalter und Budgetverteilung in `extract_playlist.py`.
- **Neue Begriffe:**
  - **Integrationstest:** Ein Test, der nicht nur eine einzelne Funktion mit Attrappen prüft, sondern das Zusammenspiel realer Dateien und Pipeline-Bausteine (`sets/*.json` → `merge_sets.py` → `yoga_knowledge_base.json` → `validate_kb.py`).
  - **Kanonisierung / Normalisierung:** Vereinheitlichen synonymer Schlüssel (z. B. `unbehandelter_bluthochdruck` → `bluthochdruck_unbehandelt`), damit spätere Code-Filter zuverlässig jede Kontraindikation treffen.
  - **Monotone Progression:** Eine Steigerungskurve, bei der Trainingsdauer und Atemrhythmus von Woche zu Woche sinnvoll steigen (z. B. `4-4-8` → `4-8-8` → `4-10-8` → `4-12-8` → `4-16-8`) statt durch ungünstige Merge-Reihenfolge zurückzufallen.
