# DESIGN_SYSTEM.md — Visuelle Leitplanken (Calm Health / Warm Editorial)

Verbindliches Design-System für `apps/mobile` (NativeWind / Tailwind CSS + React Native Reanimated).
**Design-Positionierung:** Modern, extrem aufgeräumt, vertrauenerweckend und warm — genau zwischen medizinischer Gesundheits-Seriosität und skandinavischer Ruhe. Niemals technisch-kalt, niemals esoterisch, niemals verspielt.

---

## 1. Farb-Tokens (Light & Dark Mode)

Ausschließlich diese semantischen Tokens verwenden (in `tailwind.config.js` definieren):

| Token | Light Mode | Dark Mode | Verwendung |
| :--- | :--- | :--- | :--- |
| `bg-canvas` | `#F8F7F4` | `#121715` | Haupt-Hintergrund aller Screens (warmes Naturpapier / tiefes Wald-Anthrazit) |
| `bg-surface` | `#EFECE6` | `#1B2320` | Karten, Kacheln, Auswahl-Chips, sekundäre Container |
| `border-subtle` | `#E2DDD5` | `#293530` | Feine 1px-Trennlinien & Kartenrahmen (keine harten Schatten) |
| `text-primary` | `#1C2421` | `#F2F1ED` | Überschriften & Haupttext |
| `text-secondary` | `#5C6964` | `#9CA8A3` | Metadaten, Untertitel, anatomische Hinweise |
| `brand-primary` | `#2F5D50` | `#6CA896` | Primäre Buttons, aktiver Atem-Kreis, Fortschrittsbalken |
| `brand-soft` | `#E3ECE9` | `#1F352E` | Sanfte Hintergründe für aktive Auswahl-Karten & Badges |
| `accent-warm` | `#C87A53` | `#D98F6A` | Sparsamer Akzent (z. B. Atem-Haltephase, wichtige Hinweise) |
| `status-warning` | `#B85C4F` | `#D47A6E` | Kontraindikations-Hinweise & Abbrechen-Aktionen |

---

## 2. Typografie & Abstände
- **Headlines (`font-serif`):** `Lora` (Medium / SemiBold) für Screen-Titel und Übungsnamen im Player.
- **UI & Body (`font-sans`):** `Plus Jakarta Sans` (Regular, Medium, SemiBold) für Buttons, Cues, Kacheln und Navigation.
- **Zahlen / Timer:** Immer `tabular-nums` verwenden, damit Countdowns beim Herunterzählen nicht horizontal springen.
- **Spacing & Radien:**
  - Screen-Außenabstand: mindestens `px-6` (24px).
  - Karten & Kacheln: `rounded-3xl` (24px), Innenabstand `p-5` oder `p-6`, Rahmen `border border-border-subtle`.
  - Buttons & Chips: `rounded-2xl` (16px) oder `rounded-full` für zentrale Play/Pause-Steuerung.
  - Viel Weißraum lassen — lieber ein Element weglassen als den Screen verdichten.

---

## 3. Navigation & Screen-Architektur
**Bottom-Navigation:** Maximal **3 Tabs** (`Heute`, `Plan`, `Profil`). Im aktiven Session-Player ist die Tab-Bar ausgeblendet.
**Icons:** Ausschließlich `lucide-react-native` mit `strokeWidth={1.5}`.

### A) Startscreen (`Heute`)
1. **Header:** Kurze, nüchterne Begrüßung + aktuelle Plan-Woche.
2. **Hero-Fokus-Karte:** Eine dominante Karte (*„Deine heutige Einheit · 15 Min.“*) mit großem Start-Button (bzw. *„Fortsetzen bei 06:40“*).
3. **Quick-Action-Grid (`grid-cols-2 gap-4`):** Direkt darunter genau zwei gleich große, ruhige Kacheln (`bg-surface`, `rounded-3xl`, `p-5`):
   - **Kachel links — „Freier Atemtimer“** *(Icon: Wind / Timer)*
   - **Kachel rechts — „Einzelübungen“** *(Icon: Compass / List)*
4. **Tagesform-Check (Phase 4):** Schmale, ruhige Zeile darunter (*„Normal“*, *„Stress hoch“*, *„Wenig Zeit“*).

### B) Freier Atemtimer (Konfigurator-Screen)
- **Quick-Presets (1-Tipp-Start):** *Vagus-Reset `4-0-8`*, *Box-Breathing `4-4-4-4`*, *Wechselatmung `4-8-8` / `4-16-8`*.
- **Eigener Rhythmus:** Vier Stepper für **Einatmen – Halten – Ausatmen – Pause** (in Sekunden) + Umschalter **Minuten / Runden**.
- **Favoriten:** Eigene Rhythmen als Preset lokal speicherbar (`custom_timer_presets`).
- **Audio-Option:** *Nur Klang-Cues / Vibration* oder *Dezente Ansagen*.

### C) Geführte Einzelübungen (Katalog-Screen)
- **Filter-Chips oben:** Kategorie (`Pranayama`, `Beckenboden / Bandha`, `Asana`, `Entspannung`) oder Ziel (`Stressabbau`, `Schlaf`, `Mobilität`, `Ausdauer & Kontrolle`).
- **Übungs-Detailansicht:** Oben eine ruhige, minimalistische **Bewegungs-Vorschau** (offline generierter Vektor-Loop via `react-native-svg` + `react-native-reanimated`), darunter Zielregionen, Schwierigkeitsgrad, Kontraindikationen, Dauer-Auswahl und Direktstart im Session-Player (`single_exercise`).
- **Stil-Regeln für die Bewegungs-Vorschau:**
  - Minimalistische Linienfigur mit `strokeWidth={2}` und abgerundeten Linienenden (`strokeLinecap="round"`).
  - Linienfarbe ausschließlich `brand-primary` (Light `#2F5D50` / Dark `#6CA896`) auf ruhigem `bg-surface` / `bg-canvas`.
  - Fokus-Indikatoren für Atmung (`breathing_diaphragm`) und Beckenboden (`pelvic_floor_contract` / `pelvic_floor_relax`) sparsam in `accent-warm` (Light `#C87A53` / Dark `#D98F6A`).
  - Keine Stockfotos, keine 3D-Avatare, keine bunten Farbverläufe oder verspielten Illustrationen.

### D) Session-Player (Herzstück)
- **Oben:** Feiner Fortschrittsbalken + Übungsname (Serifenschrift).
- **Mitte:** Großer, ruhig pulsierender **Atem-Kreis** (`react-native-reanimated`) mit Phasenanzeige (*Einatmen · Halten · Ausatmen*) sowie — sobald für die aktive Übung eine Bewegungs-Loop-Datei vorliegt — ein dezenter **1-Tipp-Umschalter** zwischen **„Atem-Kreis“** und **„Ablauf“** (insbesondere bei Asanas und Bandhas direkt aufrufbar, ohne das ruhige Layout zu überladen; in der „Ablauf“-Ansicht gelten dieselben Vektor-Regeln: `strokeWidth={2}`, `brand-primary`, Fokus-Indikator in `accent-warm`).
- **Darunter:** Maximal 1–2 präzise anatomische Cues gleichzeitig.
- **Unten:** Blind treffbare Steuerung — zentraler **Pause/Play-Button (min `72x72px`)**, flankiert von **Überspringen** und **Dauer +/-**.

### E) KI-Onboarding-Interview
- Exakt **1 Frage pro Screen**, große Auswahl-Karten (`min-h-[64px]`), ruhiger Fortschrittsbalken oben.
- Pflicht-Disclaimer (*„Trainings- und Entspannungsprogramm, ersetzt keine ärztliche oder urologische Beratung.“*) als sauber gestaltete Vertrauens-Karte am Ende.

### F) Plan & Progression (`Plan`)
- Ruhige vertikale Wochenliste ohne Gamification-Feuerwerk; zeigt sachlich absolvierte Einheiten und aktuelle Steigerungsstufen.

---

## 4. Visuelle Anti-Patterns (VERBOTEN)
- Keine grellen Neonfarben, keine bunten Regenbogen-Verläufe, kein reines `#000000` oder `#FFFFFF` als Flächenfarbe.
- Keine Stockfotos von Menschen, keine spirituellen Symbole (Lotus, Chakren, Mandalas, Om-Zeichen).
- Keine dichten Tabellen, Graphen-Wände oder überladenen Dashboards auf dem Startscreen.
- Keine aggressiven roten Badges oder Gamification-Flammen/Streaks.
