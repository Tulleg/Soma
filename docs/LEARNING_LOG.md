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
