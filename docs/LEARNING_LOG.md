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

## Schritt 3 (P1.1 & P1.2): Expo-App-Bootstrap, Calm-Health-Theme & lokale SQLite-/Drizzle-Datenbank
- **Was wir gemacht haben:**
  1. In `apps/mobile/` eine neue **Expo-Router-App** mit TypeScript (`strict: true`), **NativeWind** (Tailwind CSS), **Reanimated**, **Lucide-Icons** (`strokeWidth={1.5}`) und Google-Fonts (`Lora` + `Plus Jakarta Sans`) eingerichtet.
  2. Alle 9 semantischen Farb-Tokens für Light & Dark Mode aus `DESIGN_SYSTEM.md` in `tailwind.config.js`, `global.css` und `constants/theme.ts` hinterlegt sowie die 3-Tab-Navigation (`Heute`, `Plan`, `Profil`) und das ruhige Grundlayout des `Heute`-Screens (Header mit Plan-Woche, Hero-Fokus-Karte, 2-Spalten-Grid „Freier Atemtimer“ & „Einzelübungen“) gebaut.
  3. Die lokale Offline-Datenbank mit **`expo-sqlite` + Drizzle ORM** (`apps/mobile/db/schema.ts`, `validation.ts`, `presets.ts`, `seed.ts`, `queries.ts`, `client.ts`) für alle 8 Tabellen aus `DATA_CONTRACT.md` aufgesetzt. Beim App-Start validiert der **idempotente Seeder** unsere `yoga_knowledge_base.json` (88 Übungen, 127 Progressionen, 28 Kurs-Templates) mit **Zod** und legt zusätzlich die 4 Standard-Atemtimer-Presets (*Vagus-Reset `4-0-8`*, *Box-Breathing `4-4-4-4`*, *Wechselatmung sanft `4-8-8`*, *Wechselatmung intensiv `4-16-8`*) an.
- **Warum wir das so machen:** Durch semantische CSS-Variablen (`bg-canvas`, `bg-surface`, `brand-primary` usw.) passt sich die gesamte App automatisch an Light- und Dark-Mode an, ohne jemals hartes Schwarz/Weiß zu verwenden. Durch den Zod-validierten, idempotenten SQLite-Seeder funktioniert die App vom allerersten Start an 100 % offline — und mehrfaches Öffnen erzeugt weder doppelte Übungen noch löscht es eigene Timer-Presets.
- **Wie wir es getestet haben:** Im unabhängigen QA-Prüfschritt wurden **4 Jest-Testsuites mit 19 automatisierten Tests** in `apps/mobile/__tests__/` geschrieben und zusammen mit `npx tsc --noEmit` ausgeführt:
  - Zod-Validierung gegen die echte `yoga_knowledge_base.json` (inkl. Byte-Vergleich zur Phase-0-Masterdatei und Fehlerfällen wie ungültigen Atemverhältnissen oder kaputten ID-Referenzen).
  - Echte In-Memory-SQLite-Tests mit Drizzle ORM: Alle 8 Tabellen, Foreign-Key-Schutz, Befüllung aller Übungen/Progressionen/Templates & der 4 Standard-Presets, strikte Idempotenz bei dreifachem Seeden (ohne Überschreiben eigener Presets) und alle Query-Helfer inkl. hartem Kontraindikations-Filter.
  - UI-Render-Tests (`@testing-library/react-native`) für die 3 Tabs, den `Heute`-Screen (inkl. Pause-Fortsetzen-Zustand und Button-Klicks) sowie den Pflicht-Disclaimer im `Profil`-Tab.
  - Automatisiertes Design- & Compliance-Audit gegen hartcodierte `#000000`/`#FFFFFF`-Farben, verbotene Esoterik-Begriffe und korrekte `strokeWidth={1.5}`-Icons.
- **Neue Begriffe:**
  - **Idempotenz:** Eine Operation (hier das Datenbank-Seeding), die man beliebig oft hintereinander ausführen kann und die trotzdem immer exakt dasselbe saubere Ergebnis liefert (keine Duplikate).
  - **ORM (Object-Relational Mapping, hier Drizzle):** Eine typsichere Übersetzungsschicht zwischen TypeScript-Objekten und SQLite-Tabellen, damit Tippfehler in Spaltennamen schon vor dem Start auffallen.
  - **Semantische Design-Tokens:** Sprechende Farbnamen nach Funktion (z. B. `bg-canvas` statt `#F8F7F4`), sodass Hell-/Dunkelmodus zentral an einer Stelle umschaltbar bleibt.
  - **In-Memory-Datenbank (`:memory:`):** Eine echte SQLite-Datenbank, die in Tests blitzschnell nur im Arbeitsspeicher läuft und danach rückstandslos verschwindet.
