# Google Play Console — Release-Checkliste (P3.4 → P4.1)

Kompakte Schritt-für-Schritt-Anleitung von den ersten eigenen `.apk`-Tests über das 14-tägige Closed Testing bis zum Produktions-Release.

---

## 1. Technische Vorbereitung (lokal im Repo)

- [ ] **Android Package-Name prüfen:** In `apps/mobile/app.json` steht aktuell der Platzhalter `de.atemfokus.app` (ebenso unter `ios.bundleIdentifier`). Vor dem ersten Upload in die Play Console sicherstellen, dass dieser Paketname dauerhaft dir gehört (nach dem ersten Play-Store-Upload ist er nicht mehr änderbar!).
- [ ] **Optional – Echte Offline-Sprachausgabe generieren:** Falls bisher die Mock-WAVs aktiv sind, einmalig Piper TTS (`de_DE-thorsten-high`) gemäß `README.md` ausführen (`pipeline/generate_audio_assets.py --provider piper --force`).
- [ ] **Datenschutzerklärung online stellen:** `docs/play-store/PRIVACY_POLICY_DE.md` ausfüllen (Platzhalter ersetzen) und als statische HTML-Seite unter einer öffentlichen HTTPS-URL hosten (z. B. GitHub Pages).
- [ ] **EAS-Konto & Projekt verknüpfen:**
  ```bash
  cd apps/mobile
  npx eas-cli login
  npx eas-cli init
  ```
- [ ] **Pre-Build-QA ausführen:** `npx tsc --noEmit` und `npm test` in `apps/mobile` sowie `npx expo-doctor` ohne Fehler.

---

## 2. Praxis-Test auf dem eigenen Android-Gerät (Preview `.apk`)

- [ ] **Preview-APK bauen:**
  ```bash
  cd apps/mobile
  npx eas-cli build --platform android --profile preview
  ```
- [ ] **APK auf Android-Handy installieren & End-to-End prüfen:**
  - [ ] Kaltstart & Offline-Seeding (88 Übungen + 4 Standard-Atemtimer-Presets)
  - [ ] Onboarding-Wizard inkl. Pflicht-Disclaimer & Plan-Erstellung (online & im Flugmodus)
  - [ ] Session-Player: Atem-Kreis, Wake-Lock (Display bleibt an), Pause → App schließen → exakt bei Restzeit fortsetzen
  - [ ] **Background-Audio:** Bildschirm sperren → Ansagen & Takt-Signale laufen weiter; Pause/Play über Sperrbildschirm und Bluetooth-Kopfhörer testen
  - [ ] Freier Atemtimer (eigenes Preset speichern & löschen) und Einzelübungen-Katalog (Filter + Detailansicht)

---

## 3. Store-Eintrag & Grafiken in Google Play Console

- [ ] **App anlegen:** Titel, Standardsprache *Deutsch (Deutschland)*, Typ *App*, Preis *Kostenlos*.
- [ ] **Store-Texte übernehmen** aus `docs/play-store/STORE_LISTING_DE.md`:
  - App-Titel (max. 30 Zeichen)
  - Kurzbeschreibung (max. 80 Zeichen)
  - Vollständige Beschreibung (max. 4.000 Zeichen, inkl. Disclaimer)
- [ ] **Grafiken hochladen:**
  - App-Symbol (`512 × 512 px` PNG, abgeleitet aus `apps/mobile/assets/images/icon.png`)
  - Funktionsgrafik / Feature Graphic (`1024 × 500 px`, ruhiger Hintergrund `#F8F7F4` + Atem-Kreis `#2F5D50`, keine Stockfotos, keine verbotenen Symbole)
  - Mindestens 4 Smartphone-Screenshots (`Heute`, `Session-Player`, `Freier Atemtimer`, `Wochenplan`) im ruhigen Calm-Health-Design

---

## 4. App-Inhaltsangaben (Policy → App-Inhalte)

- [ ] **Datenschutzerklärung:** Öffentliche HTTPS-URL aus Schritt 1 hinterlegen.
- [ ] **App-Zugriff:** *Alle Funktionen sind ohne besonderen Zugriff verfügbar* (kein Test-Login nötig).
- [ ] **Werbung:** *Nein, meine App enthält keine Werbung.*
- [ ] **Inhaltsbewertung (IARC / USK):** Fragebogen ausfüllen (sachliche Trainings- & Entspannungs-App, keine Gewalt, keine expliziten sexuellen Inhalte).
- [ ] **Zielgruppe & Inhalt:** Zielgruppe Erwachsene (z. B. *18 Jahre und älter* — empfehlenswert wegen des sachlichen Männergesundheit-Moduls; klar angeben, dass die App sich nicht an Kinder richtet).
- [ ] **Gesundheits-Apps-Erklärung (Health Apps Declaration):**
  - Zutreffende Kategorien wählen: **Aktivität und Fitness** sowie **Stressmanagement, Entspannung und mentale Schärfe**.
  - Klar angeben: **Keine medizinische Diagnose, keine Therapie, kein Medizinprodukt.**
- [ ] **Datensicherheit (Data Safety Form):**
  - *Werden Nutzerdaten erhoben oder weitergegeben?*
    - Falls das Plan-Backend aktiv ist: Transparent angeben, dass optionale, anonyme Trainingsparameter (Kategorie *Gesundheit und Fitness*) ausschließlich zur einmaligen Plan-Erstellung verschlüsselt per HTTPS übertragen und **ephemer** verarbeitet werden — **keine** Weitergabe an Dritte, **keine** Werbung, **kein** Nutzerkonto.
    - Falls ein reiner Offline-Build ohne Backend-URL ausgeliefert wird: Keine Datenerhebung außerhalb des Geräts.
  - Verschlüsselung bei der Übertragung (HTTPS/TLS): *Ja*.
  - Kontoerstellung / Kontolöschung: *App erlaubt keine Kontoerstellung*.

---

## 5. 14-tägige Closed-Testing-Phase (Pflicht für private Entwicklerkonten)

- [ ] **Produktions-Bundle (`.aab`) bauen:**
  ```bash
  cd apps/mobile
  npx eas-cli build --platform android --profile production
  ```
- [ ] **Geschlossenen Test-Track einrichten:** `.aab` unter *Testen → Geschlossener Test* hochladen und Release-Hinweise auf Deutsch eintragen.
- [ ] **Tester einladen:** Mindestens **12 Tester** (aktueller Google-Play-Standard für private Konten; gerne 15–20 als Puffer) über E-Mail-Liste oder Google-Gruppe hinzufügen und den Opt-in-Link teilen.
- [ ] **14 Tage kontinuierlich testen lassen:** Alle Tester müssen die App über den Opt-in-Link installieren und über den gesamten 14-Tage-Zeitraum angemeldet bleiben.
- [ ] **Feedback dokumentieren & Bugfixes umsetzen (Phase 4 / P4.1):** Absturzberichte (Android Vitals) prüfen, Rückmeldungen einarbeiten und bei Bedarf neue `.aab`-Version (`autoIncrement: true` erhöht `versionCode` automatisch) hochladen.
- [ ] **Produktionszugriff beantragen:** Nach Ablauf der 14 Tage in der Play Console die Fragen zur Testphase sachlich beantworten und das Produktions-Release ausrollen.
