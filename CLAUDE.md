# CLAUDE.md — Projekt-Leitplanken, QA-, Git- & Lern-Protokoll

## 1. Projektziel
Wir bauen eine **datengetriebene, pragmatische Cross-Platform-App** (Android & iOS) für Atemübungen (Pranayama), funktionale Mobilität und gezielte Beckenboden-/Nervensystem-Kontrolle.
- **Tonalität der App:** Rein anatomisch, atemphysiologisch und nüchtern. **KEINE Esoterik** (keine Chakren, Prana, Energiekanäle, Mantras).
- **Offline-First:** Alle Sessions, der freie Atemtimer, Einzelübungen und Audio-Cues müssen ohne Internetverbindung laufen.

## 2. Verbindlicher Tech-Stack
Weiche NICHT ohne explizite Freigabe von diesem Stack ab:
- **Content-Pipeline (Phase 0, offline):** Python 3, `yt-dlp`, Antigravity CLI / Claude Code (lokal unter Pop!_OS / Linux).
- **Mobile App:** React Native mit **Expo (SDK 52+)**, **Expo Router**, **TypeScript** (strict mode).
- **Styling & Animation:** **NativeWind** (Tailwind CSS) + **React Native Reanimated** (streng nach `DESIGN_SYSTEM.md`).
- **Lokale DB:** **expo-sqlite** + **Drizzle ORM** (Schema-Quelle: `DATA_CONTRACT.md`).
- **Audio & System:** **react-native-track-player** (Sperrbildschirm- & Bluetooth-Audio) + **expo-keep-awake**.
- **Validierung:** **Zod** für alle JSON-Imports, API-Payloads und LLM-Outputs.
- **Backend (KI-Plan-Generator):** Schlanker TypeScript-Endpunkt (Hono/Node oder Supabase Edge Functions) — **niemals** LLM-API-Keys in der Mobile App speichern.
- **Testing & QA:**
  - `pipeline/` (Python): **pytest**
  - `apps/mobile/` (Expo/TS): **Jest** + **@testing-library/react-native** + `npx tsc --noEmit`
  - `apps/api/` (TS): **Vitest** + `npx tsc --noEmit`
- **Builds:** **EAS (Expo Application Services)** für Cloud-Builds (`.aab` für Google Play Store).

## 3. Pflicht-Protokoll für JEDEN Arbeitsschritt (Definition of Done)
Ein Task (z. B. `P0.1`) gilt erst dann als abgeschlossen, wenn ALLE 7 Punkte erfüllt sind:

1. **Vor dem Start lesen:** Lies `PROGRESS.md`, `FEATURES.md`, `DATA_CONTRACT.md` und bei UI-Tasks zwingend `DESIGN_SYSTEM.md`.
2. **Implementierung:** Bearbeite ausschließlich den aktuell aktiven Task aus `PROGRESS.md`.
3. **QA- & Test-Agent (PFLICHT — „Red = No Commit“):**
   - **In Claude Code:** Delegiere die Prüfung zwingend an den Sub-Agent `qa-tester` (`.claude/agents/qa-tester.md`).
   - **In Antigravity CLI:** Wechsle explizit in die Rolle des unabhängigen QA-Prüfers und führe die Checkliste aus `.claude/agents/qa-tester.md` durch.
   - Der QA-Agent **schreibt neue Unit-/Integrationstests** für die gerade gebaute Logik (inkl. Fehler-/Randfälle), **führt die komplette Test-Suite + Typecheck aus** und prüft den Code-Diff gegen `DATA_CONTRACT.md`, `DESIGN_SYSTEM.md` und die Play-Store-Compliance.
   - **Hartes Verbot:** Solange auch nur ein Test oder Typecheck fehlschlägt, darf KEIN Commit erstellt werden. Erst fixen, dann erneut testen.
4. **Dokumentation mitschreiben:**
   - Aktualisiere `README.md` (falls neue Befehle oder Setup-Schritte dazukommen).
   - Aktualisiere `docs/LEARNING_LOG.md` mit einer kurzen, verständlichen Erklärung des neuen Bausteins (inkl. was getestet wurde).
5. **Arbeitsstand aktualisieren:**
   - Hake den Task in `FEATURES.md` ab (`[x]`).
   - Aktualisiere `PROGRESS.md` (Datum, erledigter Task, Test-Status, geänderte Dateien, nächster Schritt).
6. **Sauberer Git-Commit (PFLICHT nach grünem QA-Check):**
   - Prüfe `git status` (keine `.env`, keine temporären Build-Dateien).
   - Erstelle genau einen atomaren Commit nach **Conventional Commits** (`feat(...)`, `fix(...)`, `test(...)`, `docs:`, `chore:`).
7. **Anfänger-Erklärung im Terminal ausgeben (MENTOR-MODUS):**
   - Beende JEDE Antwort mit einem kurzen Lern-Block auf Deutsch:
     - **Was haben wir gerade gemacht?** (1–2 einfache Sätze)
     - **Warum machen wir das so?** (Welches Problem löst das?)
     - **Wie haben wir es getestet?** (Was hat der Test-Agent konkret geprüft?)
     - **Neue Begriffe kurz erklärt:** (z. B. *Unit-Test*, *Mock*, *State-Machine*)
     - **Was du jetzt selbst testen/ansehen kannst:** (1 konkreter Befehl oder Datei-Tipp)

## 4. Google Play Store Compliance (HARTES GEBOT)
Die App enthält ein Männer-Fokus-Modul (`male_stamina`):
- **Store- & UI-Wording:** Immer sachlich im Bereich *Männergesundheit & Performance* („Ausdauer, Beckenboden-Kontrolle & Regeneration“). Keine explizite Sprache.
- **Onboarding-Wording:** Sachlich-medizinisch klar benennen („Verzögerung des Orgasmus / mehr Kontrolle durch Nervensystem- & Beckenboden-Training“).
- **Pflicht-Disclaimer im Onboarding:** *„Trainings- und Entspannungsprogramm, ersetzt keine ärztliche oder urologische Beratung.“*
- **Kontraindikationen:** Harter Code-Level-Filter zusätzlich zum LLM-Prompt (muss durch automatisierte Tests abgesichert sein!).

## 5. Ordnerstruktur
~~~text
/
├── CLAUDE.md                 # Diese Datei (Symlink AGENTS.md -> CLAUDE.md)
├── .claude/
│   └── agents/
│       └── qa-tester.md      # Dedizierter QA- & Test-Sub-Agent
├── README.md                 # Projekt-Übersicht & Start-Befehle
├── FEATURES.md               # Roadmap & Akzeptanzkriterien
├── PROGRESS.md               # Aktueller Arbeitsstand & Handoff-Log
├── DATA_CONTRACT.md          # Verbindliches JSON-, Zod- & DB-Schema
├── DESIGN_SYSTEM.md          # Visuelle Leitplanken (Calm Health / Warm Editorial)
├── .gitignore                # Schützt Git vor Müll-Dateien & Secrets
├── docs/
│   └── LEARNING_LOG.md       # Mitwachsendes Lern-Tagebuch
├── pipeline/                 # Phase 0: Python-Extraktionsskripte + sets/ + tests/
├── apps/mobile/              # Expo React Native App + __tests__/
└── apps/api/                 # TypeScript-Backend + tests/
~~~

## 6. Bewusste Streichungen (NICHT implementieren)
- Keine Videostreams, keine 3D-Avatare.
- Kein Social-Feed, keine Community-Foren, keine Gamification-Streaks mit Push-Spam.
