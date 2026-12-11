# Datenschutzerklärung — Atemfokus (DSGVO-Vorlage)

> **Hinweis vor Veröffentlichung:** Ersetze vor dem Hochladen alle in eckigen Klammern markierten Platzhalter (`[VORNAME NACHNAME]`, `[STRASSE NR]`, `[PLZ ORT]`, `[KONTAKT-EMAIL]`, `[DATUM]`) durch deine echten Angaben und stelle das Dokument unter einer öffentlich erreichbaren HTTPS-URL bereit (z. B. GitHub Pages oder eigene Website), um diese URL in der Google Play Console einzutragen.

**Stand:** `[DATUM]`

---

## 1. Verantwortlicher

Verantwortlich für die Datenverarbeitung im Sinne der Datenschutz-Grundverordnung (DSGVO) ist:

- **Name / Anbieter:** `[VORNAME NACHNAME / FIRMA]`
- **Anschrift:** `[STRASSE NR, PLZ ORT, DEUTSCHLAND]`
- **E-Mail:** `[KONTAKT-EMAIL]`

---

## 2. Grundsatz: Offline-First & Datensparsamkeit

Die App **Atemfokus** wurde konsequent nach dem Prinzip **Offline-First** und **Privacy by Design** entwickelt:

- **Kein Nutzerkonto / kein Login:** Du kannst die App vollständig ohne Registrierung, Name oder E-Mail-Adresse nutzen.
- **Kein Tracking & keine Werbung:** Es sind keine Werbenetzwerke, keine Werbe-IDs und keine Analyse- oder Tracking-SDKs integriert.
- **Lokale Datenhaltung:** Deine Trainingsdaten werden standardmäßig ausschließlich lokal auf deinem Endgerät gespeichert.

---

## 3. Welche Daten lokal auf deinem Gerät gespeichert werden

Zur Bereitstellung der App-Funktionen speichert Atemfokus Daten ausschließlich in einer lokalen SQLite-Datenbank auf deinem Gerät:

- **Trainingsprofil (`user_profile`):** Gewählte Trainingsziele, tägliches Zeitbudget (10, 20 oder 30 Minuten), Erfahrungslevel (1–3), freiwillig ausgewählte oder eingegebene körperliche Einschränkungen (Kontraindikationen) sowie der Zeitstempel deiner Bestätigung des Gesundheitshinweises.
- **Trainingsplan (`user_plans`):** Dein zusammengestellter 4-Wochen-Trainingsplan und die aktuelle Trainingswoche.
- **Pausierte Sitzungen & Verlauf (`active_session_state`, `session_logs`):** Aktueller Pausier-Zeitpunkt zum sekundenaktuellen Fortsetzen sowie absolvierte Sitzungsdauern (und optional von dir eingetragene subjektive Belastungs-Notizen).
- **Eigene Atemtimer-Presets (`custom_timer_presets`):** Von dir angelegte Rhythmus-Favoriten.

Diese Daten werden **nicht** an uns oder an Dritte hochgeladen, solange du die lokale Nutzung nicht mit der optionalen Plan-Anfrage kombinierst (siehe Abschnitt 4).

---

## 4. Einmalige Übertragung anonymer Parameter zur Plan-Erstellung

Beim Abschluss des Onboardings (oder wenn du aktiv „Plan neu generieren“ antippst) kann die App bei bestehender Internetverbindung eine einmalige HTTPS-Anfrage an unser Plan-Backend (`POST /api/generate-plan`) senden.

- **Übertragene Daten:** Ausschließlich anonyme Trainingsparameter — gewählte Ziele, gewünschte Sitzungsdauer, Trainingslevel und die Liste deiner Kontraindikations-Schlüsselwörter.
- **Keine Identifikationsdaten:** Es werden weder Name, E-Mail-Adresse, Benutzerkonto noch Werbe- oder dauerhafte Gerätekennungen mitgesendet.
- **Zweck & Rechtsgrundlage:** Erstellung eines sicheren, auf deine Eingaben zugeschnittenen 4-Wochen-Trainingsplans mit automatischem Ausschluss ungeeigneter Übungen (Art. 6 Abs. 1 lit. b DSGVO – Vertragserfüllung / Funktionsbereitstellung; hinsichtlich freiwillig angegebener körperlicher Einschränkungen Art. 9 Abs. 2 lit. a DSGVO – ausdrückliche Einwilligung durch deine Eingabe und Bestätigung im Onboarding).
- **Speicherdauer auf dem Server:** Die Anfrage wird flüchtig (ephemer) verarbeitet, um das Plan-JSON direkt zurückzugeben. Es erfolgt keine dauerhafte Speicherung von Nutzerprofilen auf dem Server. Technisch bedingte Zugriffsprotokolle des Hosting-Anbieters (z. B. IP-Adresse und Zeitstempel zur Abwehr von Missbrauch) werden nach spätestens `[7–14]` Tagen automatisch gelöscht.
- **Offline-Alternative:** Besteht keine Internetverbindung (z. B. im Flugmodus) oder ist kein Backend konfiguriert, erstellt Atemfokus deinen 4-Wochen-Plan vollständig lokal auf dem Gerät — ohne jede Datenübertragung.

---

## 5. Systemberechtigungen

Atemfokus fordert ausschließlich technisch notwendige Berechtigungen an:

- **Hintergrund-Audio / Vordergrunddienst (`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` unter Android; `UIBackgroundModes: audio` unter iOS):** Ermöglicht das fortlaufende Abspielen lokaler Atem- und Übungsansagen bei gesperrtem Bildschirm sowie die Steuerung über Sperrbildschirm und Bluetooth-Kopfhörer.
- **Bildschirm wach halten (`WAKE_LOCK`):** Verhindert, dass sich das Display während einer aktiv laufenden Übung abschaltet.

Die App greift **nicht** auf Kamera, Mikrofon, Standort (GPS), Kontakte, Fotos oder Anruflisten zu.

---

## 6. Speicherdauer und Löschung deiner Daten

Alle lokal gespeicherten Daten bleiben nur so lange auf deinem Gerät, wie du die App nutzt. Du kannst alle Daten jederzeit vollständig und unwiderruflich entfernen, indem du:

1. in den Systemeinstellungen deines Smartphones die **App-Daten von Atemfokus löschst**, oder
2. die App **deinstallierst**.

---

## 7. Deine Rechte nach der DSGVO

Du hast gegenüber dem Verantwortlichen das Recht auf:

- **Auskunft** über verarbeitete personenbezogene Daten (Art. 15 DSGVO),
- **Berichtigung** unrichtiger Daten (Art. 16 DSGVO),
- **Löschung** (Art. 17 DSGVO),
- **Einschränkung der Verarbeitung** (Art. 18 DSGVO),
- **Datenübertragbarkeit** (Art. 20 DSGVO),
- **Widerruf** einer erteilten Einwilligung mit Wirkung für die Zukunft (Art. 7 Abs. 3 DSGVO) sowie **Widerspruch** gegen die Verarbeitung (Art. 21 DSGVO),
- **Beschwerde** bei einer Datenschutz-Aufsichtsbehörde (Art. 77 DSGVO).

Da Atemfokus keine Nutzerkonten führt und Daten lokal speichert, liegen uns zu deiner Person regelmäßig keine zuordenbaren Daten vor. Bei Fragen wende dich jederzeit an `[KONTAKT-EMAIL]`.

---

## 8. Aktualisierung dieser Datenschutzerklärung

Wir passen diese Datenschutzerklärung an, wenn neue Funktionen oder geänderte rechtliche Anforderungen dies erforderlich machen. Die jeweils aktuelle Fassung ist unter der im Google Play Store verlinkten URL abrufbar.

---

## Anhang: Direkt nutzbare statische HTML-Vorlage (z. B. für GitHub Pages)

Speichere den folgenden Code als `privacy.html` (mit ausgefüllten Platzhaltern), um sofort eine ruhige, responsive Datenschutz-Seite im Design-System der App zu hosten:

```html
<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Datenschutzerklärung – Atemfokus</title>
  <style>
    body {
      margin: 0;
      padding: 2rem 1.25rem;
      background: #F8F7F4;
      color: #1C2421;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.65;
    }
    main {
      max-width: 720px;
      margin: 0 auto;
      background: #EFECE6;
      border: 1px solid #E2DDD5;
      border-radius: 20px;
      padding: 2rem;
    }
    h1, h2 { color: #2F5D50; }
    h1 { margin-top: 0; }
    .meta { color: #5C6964; font-size: 0.95rem; }
  </style>
</head>
<body>
  <main>
    <h1>Datenschutzerklärung – Atemfokus</h1>
    <p class="meta">Stand: [DATUM] · Verantwortlich: [VORNAME NACHNAME], [ANSCHRIFT], Kontakt: [KONTAKT-EMAIL]</p>
    <h2>1. Offline-First &amp; keine Werbung</h2>
    <p>Atemfokus funktioniert ohne Nutzerkonto, ohne Werbung und ohne Tracking- oder Analyse-SDKs.</p>
    <h2>2. Lokale Speicherung auf dem Gerät</h2>
    <p>Trainingsprofil, Wochenplan, eigene Atemtimer-Presets, pausierte Sitzungen und Sitzungsprotokolle werden ausschließlich lokal in einer SQLite-Datenbank auf deinem Gerät gespeichert.</p>
    <h2>3. Einmalige anonyme Plan-Erstellung</h2>
    <p>Bei aktiver Internetverbindung überträgt die App zur Erstellung des 4-Wochen-Plans einmalig ausschließlich anonyme Trainingsparameter (Ziele, Sitzungsdauer, Level, Kontraindikations-Schlüsselwörter) ohne Name, E-Mail oder Gerätekennung an das Plan-Backend. Ohne Verbindung erfolgt die Plan-Erstellung vollständig lokal auf dem Gerät.</p>
    <h2>4. Berechtigungen &amp; Löschung</h2>
    <p>Verwendet werden ausschließlich Berechtigungen für Hintergrund-Audio / Sperrbildschirm-Steuerung und Wachhalten des Bildschirms während aktiver Übungen. Alle lokalen Daten werden durch Löschen der App-Daten oder Deinstallation vollständig entfernt.</p>
    <h2>5. Deine Rechte nach DSGVO</h2>
    <p>Dir stehen die Rechte aus Art. 15–21 sowie Art. 77 DSGVO zu. Kontakt: [KONTAKT-EMAIL].</p>
  </main>
</body>
</html>
```
