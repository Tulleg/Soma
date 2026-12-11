# DATA_CONTRACT.md — Verbindliches Datenmodell

Diese Datei ist die Single Source of Truth für alle JSON-Exporte aus Phase 0 (`pipeline/`), die lokale SQLite-Datenbank (`apps/mobile/`) und die API-Validierung (`apps/api/`).

---

## 1. Enums & erlaubte Werte

- **`category`**: `"asana"` | `"pranayama"` | `"bandha"` | `"warmup"` | `"relaxation"`
- **`goals`** (Array aus):
  - `"stress_relief"` (Nervensystem-Reset, Vagusnerv)
  - `"sleep"` (Einschlafhilfe, abendliche Beruhigung)
  - `"core_stability"` (Rumpfspannung, Haltung, Balance)
  - `"mobility"` (Rücken, Hüfte, Brustwirbelsäule)
  - `"male_stamina"` (Beckenboden-Kontrolle, Reverse Kegels, Sympathikus-Dämpfung)
  - `"general_wellbeing"` (Allgemeines Wohlbefinden)
- **`difficulty`**: Integer `1` (Einsteiger) bis `5` (Fortgeschritten)
- **`breath_ratio`**: String im Format `"<ein>-<halten>-<aus>"` oder `"<ein>-<halten>-<aus>-<leer>"` (z. B. `"4-8-8"`, `"4-16-8"`, `"4-0-8"`) oder `null`.
- **`animation_asset_key`** *(optional, analog zu `audio_asset_key`)*: `snake_case`-Schlüssel für die offline generierte Vektor-Bewegungs-Loop-JSON unter `apps/mobile/assets/animations/<key>.json` (Fallback: `exercise_id`).

---

## 2. Format von `yoga_knowledge_base.json` (Output aus Phase 0)

~~~json
{
  "schema_version": "1.0.0",
  "exercises": [
    {
      "exercise_id": "pranayama_nadi_shodhana",
      "name_de": "Wechselatmung",
      "name_sanskrit": "Nadi Shodhana",
      "category": "pranayama",
      "goals": ["stress_relief", "sleep", "male_stamina"],
      "target_areas": ["Vagusnerv", "Atemhilfsmuskulatur"],
      "difficulty": 1,
      "contraindications": ["akute_nasennebenhoehlenentzuendung"],
      "anatomical_cues": [
        "Aufrecht sitzen, Schultern entspannt nach hinten unten sinken lassen.",
        "Rechtes Nasenloch sanft mit dem Daumen schließen, langsam links einatmen."
      ],
      "audio_asset_key": "pranayama_nadi_shodhana",
      "animation_asset_key": "pranayama_nadi_shodhana"
    }
  ],
  "progressions": [
    {
      "exercise_id": "pranayama_nadi_shodhana",
      "week_number": 1,
      "duration_seconds": 180,
      "breath_ratio": "4-4-8"
    },
    {
      "exercise_id": "pranayama_nadi_shodhana",
      "week_number": 4,
      "duration_seconds": 300,
      "breath_ratio": "4-8-8"
    }
  ],
  "course_templates": [
    {
      "template_id": "hatha_basics_w1",
      "week_number": 1,
      "session_focus": "Grundlagen Atmung & Mobilisation",
      "exercise_ids": ["pranayama_nadi_shodhana", "asana_malasana"]
    }
  ]
}
~~~

---

## 3. Zusätzliche App-Tabellen (SQLite / Drizzle in `apps/mobile`)

Neben `exercises`, `progressions` und `course_templates` speichert die App lokal:

- **`user_profile`**: `id`, `goals_json`, `session_minutes` (10 | 20 | 30), `level` (1–3), `contraindications_json`, `disclaimer_accepted_at`.
- **`user_plans`**: `plan_id`, `created_at`, `total_weeks`, `current_week`, `plan_json` (generierte Sessions pro Woche).
- **`active_session_state`** *(für exaktes Pausieren & Fortsetzen)*:
  - `session_id`, `mode` (`"plan"` | `"single_exercise"` | `"free_timer"`), `status` (`idle` | `running` | `paused` | `completed`), `current_block_index`, `remaining_seconds`, `updated_at`.
- **`custom_timer_presets`** *(für den freien Atemtimer)*:
  - `preset_id`, `label` (z. B. `"Abend-Reset"`), `inhale_sec`, `hold_in_sec`, `exhale_sec`, `hold_out_sec`, `target_type` (`"minutes"` | `"rounds"`), `target_value`, `is_default` (Boolean).
- **`session_logs`**: `log_id`, `session_id`, `mode` (`"plan"` | `"single_exercise"` | `"free_timer"`), `completed_at`, `actual_duration_seconds`, `stress_before` (1–5, optional), `stress_after` (1–5, optional), `hrv_note` (Text, optional).
