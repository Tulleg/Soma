# Soma — Atem-, Mobilitäts- & Performance-App

Datengetriebene, esoterikfreie Cross-Platform-App (Expo / React Native) für Pranayama, funktionale Mobilität und gezielte Beckenboden-/Nervensystem-Kontrolle.

## Ordnerstruktur
- `pipeline/` — Phase 0: Python-Extraktions-Pipeline (`yt-dlp` + Antigravity/Claude CLI) & `pytest`-Tests.
- `apps/mobile/` — Expo React Native App (Android & iOS).
- `apps/api/` — Schlankes TypeScript-Backend (Hono) für KI-Onboarding & Plan-Generator.

## Phase 0: Content-Pipeline (Befehle)

Alle Skripte laufen im virtuellen Python-Environment unter `pipeline/.venv`:

1. **YouTube-Playlist extrahieren** (speichert Einzel-Set in `pipeline/sets/<name>.json`):
   ```bash
   pipeline/.venv/bin/python pipeline/extract_playlist.py "<YOUTUBE_PLAYLIST_URL>" <set_name>
   ```
   Optional kann ein anderes lokales KI-CLI-Kommando per `--cli-cmd` oder Umgebungsvariable `YOGA_LLM_CLI` übergeben werden (Standard: `claude -p` via `stdin`). Für CLIs, die den Prompt als Argument erwarten (wie Antigravity CLI `agy`), werden die Platzhalter `{prompt}` und `{prompt_file}` unterstützt:
   ```bash
   pipeline/.venv/bin/python pipeline/extract_playlist.py "<YOUTUBE_PLAYLIST_URL>" <set_name> \
     --max-chars 100000 --cli-cmd "agy -p {prompt} --disable-slash-commands"
   ```

2. **Einzel-Sets dedupliziert zusammenführen** (erzeugt `pipeline/yoga_knowledge_base.json`):
   ```bash
   pipeline/.venv/bin/python pipeline/merge_sets.py
   ```

3. **Schema-, Referenz- & Esoterik-Prüfung ausführen** (Exit-Code `0` = OK, `1` = Fehler):
   ```bash
   pipeline/.venv/bin/python pipeline/validate_kb.py
   # oder gezielt einzelne Dateien:
   pipeline/.venv/bin/python pipeline/validate_kb.py pipeline/sets/pranayama_anfaenger.json
   ```

4. **Automatisierte Pipeline-Tests (`pytest`) ausführen:**
   ```bash
   pipeline/.venv/bin/pytest -v
   ```

5. **Minimalistische Vektor-Bewegungs-Loops generieren (Phase 0 / P4.4):**
   Erzeugt pro `exercise_id` aus `pipeline/yoga_knowledge_base.json` eine kompakte Keyframe-JSON unter `apps/mobile/assets/animations/<exercise_id>.json` sowie das statische Manifest `apps/mobile/assets/animations/animationManifest.ts` (idempotent; `--force` überschreibt bestehende Dateien):
   ```bash
   # Deterministisch & sofort offline für alle 100 Übungen:
   pipeline/.venv/bin/python pipeline/generate_exercise_animations.py --provider heuristic

   # Optional: anatomische Keyframes per lokaler KI-CLI neu generieren:
   pipeline/.venv/bin/python pipeline/generate_exercise_animations.py \
     --provider cli --cli-cmd "claude -p" --force
   ```

## Phase 1: Mobile App (`apps/mobile`, Expo + NativeWind + SQLite/Drizzle)

1. **Abhängigkeiten installieren** *(wendet per `postinstall` automatisch `scripts/patch-track-player.js` für Kotlin 2.2 / React Native New Architecture an)*:
   ```bash
   cd apps/mobile
   npm install
   ```

2. **Entwicklungsserver starten (Android / iOS / Expo Go):**
   ```bash
   cd apps/mobile
   npm run start
   # oder direkt für Android:
   npm run android
   ```

3. **TypeScript-Prüfung (`strict: true`) & automatisierte Jest-Tests ausführen:**
   ```bash
   cd apps/mobile
   npx tsc --noEmit
   npm test
   ```

> **Hinweis zur Wissensdatenbank, Tagesform & Biofeedback:** Die lokale App lädt `apps/mobile/assets/data/yoga_knowledge_base.json` vollständig offline und befüllt beim App-Start idempotent die lokale SQLite-Datenbank (`yoga_app.db`) inkl. der 4 Standard-Atemtimer-Presets. Auf dem `Heute`-Screen passt der **Tagesform-Check** (*Normal*, *Stress hoch*, *Wenig Zeit*) die geplante Einheit deterministisch und offline unter Beachtung aller Kontraindikationen an (`apps/mobile/engine/dailyAdaptation.ts`). Nach Abschluss einer Session können optional subjektives Stresslevel (`1–5`) und eine manuelle HRV-/Sportuhr-Notiz lokal in `session_logs` gespeichert und im `Profil`-Tab (letzte 5 Einheiten) eingesehen werden. Für die Plan-Generierung ruft die App `POST /api/generate-plan` über `EXPO_PUBLIC_API_URL` (Standard: `http://localhost:3000`, z. B. `EXPO_PUBLIC_API_URL=http://localhost:3001` für das lokale Backend) auf — ist das Backend nicht erreichbar, erstellt der eingebaute deterministische Offline-Fallback sofort lokal aus SQLite einen Kontraindikations-gefilterten 4-Wochen-Plan.
>
> **Hinweis zu Background-Audio (Expo Go vs. Dev-Client / EAS Preview Build):** Für echtes natives Hintergrund-Audio inkl. Android Foreground Service, Sperrbildschirm-Mediensteuerung und Bluetooth-Kopfhörer-Tasten (`react-native-track-player`) ist ein **Expo Development Client** (`npx expo run:android` / `npx expo run:ios`) oder ein **EAS Preview Build** erforderlich, da **Expo Go** das native `TrackPlayerModule` nicht enthält. In einer reinen Expo-Go-Vorschau schaltet die hybride Audio-Engine (`apps/mobile/audio/`) automatisch in einen absturzsicheren Fallback (No-Op), sodass Timer, UI und SQLite-Persistenz unverändert testbar bleiben.

## Phase 2: KI-Plan-Backend (`apps/api`, Hono + Zod + Vitest)

1. **Abhängigkeiten installieren:**
   ```bash
   cd apps/api
   npm install
   ```

2. **Umgebungsvariablen (optional):**
   Kopiere `apps/api/.env.example` nach `apps/api/.env`, falls du einen echten LLM-Provider (`LLM_API_KEY`, `LLM_PROVIDER=gemini|openai`) anbinden möchtest. **Ohne `LLM_API_KEY` läuft das Backend automatisch im deterministischen Offline-/Dev-Fallback-Modus** (kostenlos und komplett offline auf Pop!_OS testbar).

3. **Backend-Server starten (Standard-Port `3001`):**
   ```bash
   cd apps/api
   npm run dev
   # oder ohne File-Watcher:
   npm start
   ```

4. **Endpunkte lokal testen:**
   ```bash
   # Status & Anzahl geladener Übungen prüfen
   curl http://localhost:3001/health

   # 4-Wochen-Plan generieren (inkl. hartem Kontraindikations-Safety-Filter)
   curl -X POST http://localhost:3001/api/generate-plan \
     -H "Content-Type: application/json" \
     -d '{"goals":["male_stamina"],"sessionMinutes":20,"level":2,"contraindications":["Bluthochdruck"]}'
   ```

5. **TypeScript-Prüfung (`strict: true`) & automatisierte Vitest-Tests ausführen:**
   ```bash
   cd apps/api
   npx tsc --noEmit
   npm test
   ```

## Phase 3: Offline-Audio-Assets (Takt-Signale & Batch-TTS)

Das Skript `pipeline/generate_audio_assets.py` erzeugt einmalig alle lokalen `.wav`-Dateien und das typsichere Expo-/Metro-Manifest (`apps/mobile/assets/audio/audioManifest.ts`):
- **5 sanfte Takt-Signale (reine Python-Synthese, keine Audio-Abhängigkeiten):** `cue_inhale.wav`, `cue_hold.wav`, `cue_exhale.wav`, `cue_transition.wav`, `cue_complete.wav` unter `apps/mobile/assets/audio/cues/`.
- **92 Sprach-Ansagen (4 Standard-Atemansagen + alle 88 Übungen aus `pipeline/yoga_knowledge_base.json`):** unter `apps/mobile/assets/audio/voice/`.
- **Idempotent & inkrementell:** Bereits vorhandene, gültige `.wav`-Dateien werden übersprungen (mit `--force` können alle Dateien neu erzeugt werden).

1. **Schnellstart für Entwicklung & Tests (ohne installiertes TTS-Modell):**
   ```bash
   pipeline/.venv/bin/python pipeline/generate_audio_assets.py --provider mock
   ```

2. **Echte deutsche Offline-Sprachausgabe auf Pop!_OS mit lokalem Piper TTS (kostenlos & komplett offline):**
   Einmalig `piper-tts` in das Pipeline-Environment installieren und die deutsche Stimme `de_DE-thorsten-high` (`.onnx` + `.onnx.json`) herunterladen:
   ```bash
   pipeline/.venv/bin/pip install piper-tts
   mkdir -p ~/.local/share/piper/voices
   curl -L -o ~/.local/share/piper/voices/de_DE-thorsten-high.onnx \
     "https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/high/de_DE-thorsten-high.onnx"
   curl -L -o ~/.local/share/piper/voices/de_DE-thorsten-high.onnx.json \
     "https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/high/de_DE-thorsten-high.onnx.json"
   ```
   Danach alle Sprachansagen lokal generieren (`--force` ersetzt die bisherigen Mock-Platzhalter):
   ```bash
   pipeline/.venv/bin/python pipeline/generate_audio_assets.py \
     --provider piper \
     --piper-bin pipeline/.venv/bin/piper \
     --piper-model ~/.local/share/piper/voices/de_DE-thorsten-high.onnx \
     --force
   ```
   *(Alternativ kann der Modellpfad als `PIPER_MODEL_PATH` gesetzt oder optional `--provider openai` mit der Umgebungsvariable `OPENAI_API_KEY` genutzt werden.)*

## Phase 3.4: App-Branding, EAS Cloud-Builds & Google Play Store

Alle Play-Store-Unterlagen liegen sofort nutzbar unter `docs/play-store/`:
- `docs/play-store/STORE_LISTING_DE.md` — Compliance-geprüfter App-Titel, Kurz- & Langbeschreibung (Deutsch)
- `docs/play-store/PRIVACY_POLICY_DE.md` — DSGVO-Datenschutzerklärung inkl. direkt hostbarer HTML-Vorlage
- `docs/play-store/RELEASE_CHECKLIST.md` — Schritt-für-Schritt-Checkliste für Google Play Console & 14-tägiges Closed Testing

> **Hinweis zum Package-Namen:** In `apps/mobile/app.json` ist aktuell `de.soma.app` (`android.package` & `ios.bundleIdentifier`) als sauberer Platzhalter eingetragen. Prüfe bzw. passe ihn vor dem allerersten Upload in die Google Play Console final an.

1. **Minimalistische App-Icons & Splash-Grafiken neu generieren (optional, Pure Python ohne Zusatzpakete):**
   ```bash
   pipeline/.venv/bin/python pipeline/generate_brand_assets.py
   ```

2. **EAS CLI anmelden & Projekt einmalig verknüpfen:**
   ```bash
   cd apps/mobile
   npx eas-cli login
   npx eas-cli init
   ```

3. **EAS Builds für alle 3 Profile aus `apps/mobile/eas.json` starten:**
   ```bash
   cd apps/mobile

   # 1. Development Client (lokales Debuggen nativer Module wie react-native-track-player)
   npx eas-cli build --platform android --profile development

   # 2. Preview APK (direkt auf das eigene Android-Handy installieren & testen)
   npx eas-cli build --platform android --profile preview

   # 3. Production App Bundle (.aab für Google Play Console & Closed Testing, autoIncrement aktiv)
   npx eas-cli build --platform android --profile production
   ```

4. **Vor jedem Build lokal gegenprüfen:**
   ```bash
   cd apps/mobile
   npx tsc --noEmit
   npm test
   npx expo-doctor
   ```
