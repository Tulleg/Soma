import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import {
  ALLOWED_CATEGORIES,
  ALLOWED_SESSION_MODES,
  ALLOWED_SESSION_STATUSES,
  ALLOWED_TIMER_TARGET_TYPES,
} from "./validation";

export const exercises = sqliteTable("exercises", {
  exercise_id: text("exercise_id").primaryKey(),
  name_de: text("name_de").notNull(),
  name_sanskrit: text("name_sanskrit"),
  category: text("category", { enum: ALLOWED_CATEGORIES }).notNull(),
  goals_json: text("goals_json").notNull(),
  target_areas_json: text("target_areas_json").notNull(),
  difficulty: integer("difficulty").notNull(),
  contraindications_json: text("contraindications_json").notNull(),
  anatomical_cues_json: text("anatomical_cues_json").notNull(),
  audio_asset_key: text("audio_asset_key").notNull(),
});

export const progressions = sqliteTable(
  "progressions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    exercise_id: text("exercise_id")
      .notNull()
      .references(() => exercises.exercise_id, { onDelete: "cascade" }),
    week_number: integer("week_number").notNull(),
    duration_seconds: integer("duration_seconds").notNull(),
    breath_ratio: text("breath_ratio"),
  },
  (table) => [
    uniqueIndex("progressions_exercise_week_idx").on(
      table.exercise_id,
      table.week_number
    ),
  ]
);

export const course_templates = sqliteTable("course_templates", {
  template_id: text("template_id").primaryKey(),
  week_number: integer("week_number").notNull(),
  session_focus: text("session_focus").notNull(),
  exercise_ids_json: text("exercise_ids_json").notNull(),
});

export const user_profile = sqliteTable("user_profile", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  goals_json: text("goals_json").notNull(),
  session_minutes: integer("session_minutes").notNull(),
  level: integer("level").notNull(),
  contraindications_json: text("contraindications_json").notNull(),
  disclaimer_accepted_at: text("disclaimer_accepted_at"),
});

export const user_plans = sqliteTable("user_plans", {
  plan_id: text("plan_id").primaryKey(),
  created_at: text("created_at").notNull(),
  total_weeks: integer("total_weeks").notNull(),
  current_week: integer("current_week").notNull(),
  plan_json: text("plan_json").notNull(),
});

export const active_session_state = sqliteTable("active_session_state", {
  session_id: text("session_id").primaryKey(),
  mode: text("mode", { enum: ALLOWED_SESSION_MODES }).notNull(),
  status: text("status", { enum: ALLOWED_SESSION_STATUSES }).notNull(),
  current_block_index: integer("current_block_index").notNull(),
  remaining_seconds: integer("remaining_seconds").notNull(),
  updated_at: text("updated_at").notNull(),
});

export const custom_timer_presets = sqliteTable("custom_timer_presets", {
  preset_id: text("preset_id").primaryKey(),
  label: text("label").notNull(),
  inhale_sec: integer("inhale_sec").notNull(),
  hold_in_sec: integer("hold_in_sec").notNull(),
  exhale_sec: integer("exhale_sec").notNull(),
  hold_out_sec: integer("hold_out_sec").notNull(),
  target_type: text("target_type", {
    enum: ALLOWED_TIMER_TARGET_TYPES,
  }).notNull(),
  target_value: integer("target_value").notNull(),
  is_default: integer("is_default", { mode: "boolean" })
    .notNull()
    .default(false),
});

export const session_logs = sqliteTable("session_logs", {
  log_id: text("log_id").primaryKey(),
  session_id: text("session_id").notNull(),
  mode: text("mode", { enum: ALLOWED_SESSION_MODES }).notNull(),
  completed_at: text("completed_at").notNull(),
  actual_duration_seconds: integer("actual_duration_seconds").notNull(),
  stress_before: integer("stress_before"),
  stress_after: integer("stress_after"),
  hrv_note: text("hrv_note"),
});

export const schema = {
  exercises,
  progressions,
  course_templates,
  user_profile,
  user_plans,
  active_session_state,
  custom_timer_presets,
  session_logs,
};

export type AppSchema = typeof schema;

export type AppTableName = keyof AppSchema;

export const CURRENT_SCHEMA_VERSION = 1;

export interface ExpectedTableSpec {
  readonly primaryKey: string;
  readonly columns: readonly string[];
}

/**
 * Verbindliche Spalten- & Primärschlüssel-Spezifikation gemäß DATA_CONTRACT.md.
 * Dient der automatischen Schema-Prüfung und Reparatur veralteter SQLite-Dateien
 * beim App-Start (z. B. fehlende Spalte `goals_json` in Alt-Datenbanken).
 */
export const EXPECTED_TABLE_SPECS: Record<AppTableName, ExpectedTableSpec> = {
  exercises: {
    primaryKey: "exercise_id",
    columns: [
      "exercise_id",
      "name_de",
      "name_sanskrit",
      "category",
      "goals_json",
      "target_areas_json",
      "difficulty",
      "contraindications_json",
      "anatomical_cues_json",
      "audio_asset_key",
    ],
  },
  progressions: {
    primaryKey: "id",
    columns: [
      "id",
      "exercise_id",
      "week_number",
      "duration_seconds",
      "breath_ratio",
    ],
  },
  course_templates: {
    primaryKey: "template_id",
    columns: [
      "template_id",
      "week_number",
      "session_focus",
      "exercise_ids_json",
    ],
  },
  user_profile: {
    primaryKey: "id",
    columns: [
      "id",
      "goals_json",
      "session_minutes",
      "level",
      "contraindications_json",
      "disclaimer_accepted_at",
    ],
  },
  user_plans: {
    primaryKey: "plan_id",
    columns: [
      "plan_id",
      "created_at",
      "total_weeks",
      "current_week",
      "plan_json",
    ],
  },
  active_session_state: {
    primaryKey: "session_id",
    columns: [
      "session_id",
      "mode",
      "status",
      "current_block_index",
      "remaining_seconds",
      "updated_at",
    ],
  },
  custom_timer_presets: {
    primaryKey: "preset_id",
    columns: [
      "preset_id",
      "label",
      "inhale_sec",
      "hold_in_sec",
      "exhale_sec",
      "hold_out_sec",
      "target_type",
      "target_value",
      "is_default",
    ],
  },
  session_logs: {
    primaryKey: "log_id",
    columns: [
      "log_id",
      "session_id",
      "mode",
      "completed_at",
      "actual_duration_seconds",
      "stress_before",
      "stress_after",
      "hrv_note",
    ],
  },
};

/**
 * Idempotente SQLite-Tabellendefinitionen gemäß DATA_CONTRACT.md.
 * Wird beim App-Start sowie in automatisierten In-Memory-Tests ausgeführt.
 */
export const CREATE_TABLES_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS exercises (
    exercise_id TEXT PRIMARY KEY NOT NULL,
    name_de TEXT NOT NULL,
    name_sanskrit TEXT,
    category TEXT NOT NULL,
    goals_json TEXT NOT NULL,
    target_areas_json TEXT NOT NULL,
    difficulty INTEGER NOT NULL,
    contraindications_json TEXT NOT NULL,
    anatomical_cues_json TEXT NOT NULL,
    audio_asset_key TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS progressions (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    exercise_id TEXT NOT NULL REFERENCES exercises(exercise_id) ON DELETE CASCADE,
    week_number INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    breath_ratio TEXT
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS progressions_exercise_week_idx
    ON progressions (exercise_id, week_number);`,
  `CREATE TABLE IF NOT EXISTS course_templates (
    template_id TEXT PRIMARY KEY NOT NULL,
    week_number INTEGER NOT NULL,
    session_focus TEXT NOT NULL,
    exercise_ids_json TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    goals_json TEXT NOT NULL,
    session_minutes INTEGER NOT NULL,
    level INTEGER NOT NULL,
    contraindications_json TEXT NOT NULL,
    disclaimer_accepted_at TEXT
  );`,
  `CREATE TABLE IF NOT EXISTS user_plans (
    plan_id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    total_weeks INTEGER NOT NULL,
    current_week INTEGER NOT NULL,
    plan_json TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS active_session_state (
    session_id TEXT PRIMARY KEY NOT NULL,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    current_block_index INTEGER NOT NULL,
    remaining_seconds INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS custom_timer_presets (
    preset_id TEXT PRIMARY KEY NOT NULL,
    label TEXT NOT NULL,
    inhale_sec INTEGER NOT NULL,
    hold_in_sec INTEGER NOT NULL,
    exhale_sec INTEGER NOT NULL,
    hold_out_sec INTEGER NOT NULL,
    target_type TEXT NOT NULL,
    target_value INTEGER NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS session_logs (
    log_id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    actual_duration_seconds INTEGER NOT NULL,
    stress_before INTEGER,
    stress_after INTEGER,
    hrv_note TEXT
  );`,
];
