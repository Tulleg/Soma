# FEATURES.md — Roadmap & Akzeptanzkriterien

Status-Legende: `[ ]` Offen | `[~]` In Arbeit | `[x]` Abgeschlossen

---

## Phase 0: Content-Pipeline & Wissensdatenbank (Offline-Build-Schritt)
*Ziel: Valide `yoga_knowledge_base.json` mit 40–60 esoterikfreien Übungen inkl. Männer-Ausdauer-Modul.*

- [x] **P0.1 Pipeline-Skripte:** `pipeline/extract_playlist.py` (speichert Einzel-Sets in `pipeline/sets/<name>.json` inkl. `bandha` & `goals`) und `pipeline/merge_sets.py` (dedupliziert in `pipeline/yoga_knowledge_base.json`) erstellen.
- [x] **P0.2 Schema-Validator:** `pipeline/validate_kb.py` + `pytest`-Tests für Pflichtfelder, eindeutige `exercise_id`s und Esoterik-Blacklist bauen.
- [x] **P0.3 Daten-Extraktion:** Die 4 definierten YouTube-Playlists extrahieren (`pranayama_anfaenger`, `hatha_anfaenger_10w`, `entspannung_8w`, `office_yoga`) und zusammenführen.
- [x] **P0.4 Manuelles Review:** Anatomische Cues, Kontraindikationen und Progressions-Stufen prüfen und freigeben.

---

## Phase 1: Expo-Setup, Session-Player, Freier Timer & Einzelübungen (MVP)
*Ziel: Spielbares MVP am eigenen Android-Gerät.*

- [x] **P1.1 Projekt-Bootstrap:** Expo (SDK 52+), Expo Router, TypeScript (strict), NativeWind (inkl. Theme-Tokens aus `DESIGN_SYSTEM.md`) und Reanimated in `apps/mobile` aufsetzen.
- [x] **P1.2 Lokale Datenbank:** `expo-sqlite` + Drizzle ORM gemäß `DATA_CONTRACT.md` einrichten inkl. Seeder für `yoga_knowledge_base.json` und Default-Timer-Presets.
- [x] **P1.3 Player State-Machine:** Deterministische State-Machine (`idle`, `running`, `paused`, `transition`, `completed`) mit sekundenaktuellem Speichern des Pausier-Zustands in SQLite.
- [x] **P1.4 Atem-Taktgeber & UI:** Flüssige Reanimated-Visualisierung für Atemverhältnisse (z. B. `4-8-8`, `4-16-8`) + klare Anzeige der anatomischen Cues.
- [x] **P1.5 Player-Controls:** Pause/Fortsetzen, Übung überspringen, Haltezeit dynamisch anpassen (+/-), `expo-keep-awake` aktivieren.
- [x] **P1.6 Freier Atemtimer:** Konfigurator-Screen (Presets wie `4-0-8`, `4-4-4-4`, `4-8-8`, `4-16-8`, freie Eingabe für Ein/Halten/Aus/Leer, Runden oder Minuten, Speichern eigener Presets in SQLite). Startet den regulären Session-Player im Modus `free_timer`.
- [x] **P1.7 Kachel & Katalog für geführte Einzelübungen:** 2-Spalten-Kachel-Grid auf dem `Heute`-Screen („Freier Atemtimer“ & „Einzelübungen“). Filterbare Übungsliste (Kategorie & Ziel) mit Detailansicht und Direktstart im Session-Player im Modus `single_exercise`.

---

## Phase 2: KI-Onboarding & Plan-Generator
*Ziel: App erstellt nach 60-Sekunden-Interview einen personalisierten, sicheren Mehrwochenplan.*

- [x] **P2.1 Onboarding-Wizard UI:** Geführtes Interview (1 Frage pro Screen): Hauptziel, Zeitbudget (10/20/30 Min.), Level, Kontraindikationen, Pflicht-Disclaimer.
- [x] **P2.2 Backend-API:** TypeScript-Endpunkt (`apps/api`, Hono) mit Zod-Input/Output-Validierung.
- [x] **P2.3 KI-Plan-Logik & Safety-Filter:** LLM wählt ausschließlich `exercise_id`s aus dem Katalog; harter Code-Filter blockiert alle Übungen mit kollidierenden Kontraindikationen.
- [x] **P2.4 Wochenplan & Progression:** Speichern des generierten Plans in SQLite, Wochenübersicht und automatisches Hochstufen von Dauer/Atemrhythmus nach absolvierten Einheiten.

---

## Phase 3: Hybride Audio-Engine & Play-Store-Vorbereitung
*Ziel: Mit geschlossenen Augen nutzbar (Sperrbildschirm-Audio) & Start Google Play Closed Testing.*

- [x] **P3.1 & P3.3 TTS-Batch-Generator & Takt-Signale:** Einmaliges Skript zur Generierung lokaler Audio-Snippets für alle Übungsnamen (`audio_asset_key`) und sanfter Takt-Signale.
- [x] **P3.2 Background-Audio:** Integration von `react-native-track-player` inkl. Foreground Service, Sperrbildschirm-Steuerung und Bluetooth-Kopfhörer-Pause/Play.
- [x] **P3.4 EAS & Play Store Prep:** EAS-Build-Profil (`.aab` & `.apk`), App-Icon, Datenschutz-Seite, Store-Texte (Compliance-geprüft) und Start der 14-tägigen Closed-Testing-Phase.

---

## Phase 4: Launch & Kontext-Anpassung (Post-MVP)
*Ziel: Öffentlicher Play-Store-Release & tagesaktuelle Anpassung.*

- [ ] **P4.1 Test-Feedback & Release:** Bugfixes aus Closed Testing einarbeiten und Produktions-Release im Google Play Store ausrollen.
- [x] **P4.2 Tagesform-Check:** Optionale 1-Klick-Abfrage vor Session-Start (*Normal*, *Stress hoch*, *Wenig Zeit*).
- [x] **P4.3 Biofeedback-Notiz:** Optionales Feld nach der Session für subjektives Stresslevel / manuelle HRV-Notiz.
- [x] **P4.4 Minimalistische Vektor-Bewegungs-Loops:** Offline-Keyframe-Generator in Phase 0 (`pipeline/generate_exercise_animations.py` → `apps/mobile/assets/animations/*.json` + `animationManifest.ts`) sowie native SVG/Reanimated-Komponente `ExerciseAnimation` (Detailansicht & 1-Tipp-Umschalter „Atem-Kreis“ / „Ablauf“ im Player).
