import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import bundledKnowledgeBase from "@/assets/data/yoga_knowledge_base.json";
import {
  CREATE_TABLES_SQL,
  active_session_state,
  course_templates,
  custom_timer_presets,
  exercises,
  getAllExercises,
  getCourseTemplates,
  getExerciseById,
  getExercisesByFilter,
  getProgressionsForExercise,
  getTimerPresets,
  progressions,
  schema,
  seedDatabase,
  session_logs,
  user_plans,
  user_profile,
  type AppDatabase,
} from "@/db";

function createTestDatabase(): { sqlite: Database.Database; db: AppDatabase } {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  for (const sqlStatement of CREATE_TABLES_SQL) {
    sqlite.exec(sqlStatement);
  }
  const db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  return { sqlite, db };
}

describe("SQLite Schema, Idempotent Seeder & Queries (P1.2)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
  });

  afterEach(() => {
    sqlite.close();
  });

  it("creates all 8 tables required by DATA_CONTRACT.md", () => {
    const rows = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all() as Array<{ name: string }>;

    const tableNames = rows.map((row) => row.name);
    expect(tableNames).toEqual([
      "active_session_state",
      "course_templates",
      "custom_timer_presets",
      "exercises",
      "progressions",
      "session_logs",
      "user_plans",
      "user_profile",
    ]);
  });

  it("seeds exercises, progressions, course_templates, and all 4 default timer presets", () => {
    const result = seedDatabase(db);

    expect(result.exercisesProcessed).toBe(bundledKnowledgeBase.exercises.length);
    expect(result.progressionsProcessed).toBe(
      bundledKnowledgeBase.progressions.length
    );
    expect(result.courseTemplatesProcessed).toBe(
      bundledKnowledgeBase.course_templates.length
    );
    expect(result.defaultPresetsProcessed).toBe(4);

    expect(db.select().from(exercises).all()).toHaveLength(
      bundledKnowledgeBase.exercises.length
    );
    expect(db.select().from(progressions).all()).toHaveLength(
      bundledKnowledgeBase.progressions.length
    );
    expect(db.select().from(course_templates).all()).toHaveLength(
      bundledKnowledgeBase.course_templates.length
    );

    const presets = getTimerPresets(db, { onlyDefaults: true });
    expect(presets).toHaveLength(4);

    const ratiosByLabel = Object.fromEntries(
      presets.map((p) => [
        p.label,
        `${p.inhale_sec}-${p.hold_in_sec}-${p.exhale_sec}-${p.hold_out_sec}`,
      ])
    );

    expect(ratiosByLabel).toEqual({
      "Vagus-Reset": "4-0-8-0",
      "Box-Breathing": "4-4-4-4",
      "Wechselatmung sanft": "4-8-8-0",
      "Wechselatmung intensiv": "4-16-8-0",
    });
    expect(presets.every((p) => p.is_default === true)).toBe(true);
  });

  it("is strictly idempotent across multiple seed runs and preserves user presets", () => {
    seedDatabase(db);

    // User creates a custom preset between app starts
    db.insert(custom_timer_presets)
      .values({
        preset_id: "user_abend_reset",
        label: "Abend-Reset",
        inhale_sec: 4,
        hold_in_sec: 2,
        exhale_sec: 8,
        hold_out_sec: 0,
        target_type: "minutes",
        target_value: 7,
        is_default: false,
      })
      .run();

    // Run seeder a second and third time
    seedDatabase(db);
    seedDatabase(db);

    expect(db.select().from(exercises).all()).toHaveLength(
      bundledKnowledgeBase.exercises.length
    );
    expect(db.select().from(progressions).all()).toHaveLength(
      bundledKnowledgeBase.progressions.length
    );
    expect(db.select().from(course_templates).all()).toHaveLength(
      bundledKnowledgeBase.course_templates.length
    );

    const allPresets = getTimerPresets(db);
    expect(allPresets).toHaveLength(5);
    expect(allPresets.filter((p) => p.is_default)).toHaveLength(4);
    expect(allPresets.some((p) => p.preset_id === "user_abend_reset")).toBe(
      true
    );
  });

  it("rejects invalid JSON payload before inserting any rows", () => {
    expect(() =>
      seedDatabase(db, {
        schema_version: "9.9.9",
        exercises: [],
        progressions: [],
        course_templates: [],
      })
    ).toThrow();

    expect(db.select().from(exercises).all()).toHaveLength(0);
    expect(db.select().from(custom_timer_presets).all()).toHaveLength(0);
  });

  it("supports getAllExercises, getExerciseById, and getExercisesByFilter (incl. contraindications)", () => {
    seedDatabase(db);

    const all = getAllExercises(db);
    expect(all).toHaveLength(bundledKnowledgeBase.exercises.length);

    const nadi = getExerciseById(db, "pranayama_nadi_shodhana");
    expect(nadi).not.toBeNull();
    expect(nadi?.category).toBe("pranayama");
    expect(Array.isArray(nadi?.anatomical_cues)).toBe(true);
    expect(nadi?.anatomical_cues.length).toBeGreaterThan(0);

    expect(getExerciseById(db, "does_not_exist")).toBeNull();

    // Filter by category
    const bandhas = getExercisesByFilter(db, { category: "bandha" });
    expect(bandhas.length).toBeGreaterThan(0);
    expect(bandhas.every((ex) => ex.category === "bandha")).toBe(true);

    // Filter by goal (male_stamina)
    const maleStamina = getExercisesByFilter(db, { goal: "male_stamina" });
    expect(maleStamina.length).toBeGreaterThan(0);
    expect(
      maleStamina.every((ex) => ex.goals.includes("male_stamina"))
    ).toBe(true);

    // Hard contraindication filter
    const sampleWithContra = all.find((ex) => ex.contraindications.length > 0);
    expect(sampleWithContra).toBeDefined();
    if (sampleWithContra) {
      const targetContra = sampleWithContra.contraindications[0];
      const safeExercises = getExercisesByFilter(db, {
        excludeContraindications: [targetContra],
      });
      expect(
        safeExercises.some(
          (ex) => ex.exercise_id === sampleWithContra.exercise_id
        )
      ).toBe(false);
      expect(
        safeExercises.every((ex) => !ex.contraindications.includes(targetContra))
      ).toBe(true);
    }

    // Search query + empty result edge case
    const noMatches = getExercisesByFilter(db, {
      searchQuery: "zz_garantiert_nicht_vorhanden_zz",
    });
    expect(noMatches).toEqual([]);

    // Progressions & course templates
    const nadiProgressions = getProgressionsForExercise(
      db,
      "pranayama_nadi_shodhana"
    );
    expect(nadiProgressions.length).toBeGreaterThan(0);
    for (let i = 1; i < nadiProgressions.length; i++) {
      expect(nadiProgressions[i].week_number).toBeGreaterThanOrEqual(
        nadiProgressions[i - 1].week_number
      );
    }

    const week1Templates = getCourseTemplates(db, 1);
    expect(week1Templates.length).toBeGreaterThan(0);
    expect(week1Templates.every((tpl) => tpl.week_number === 1)).toBe(true);
  });

  it("supports read/write on user_profile, user_plans, active_session_state, and session_logs", () => {
    const now = "2026-12-11T08:00:00.000Z";

    db.insert(user_profile)
      .values({
        goals_json: JSON.stringify(["stress_relief", "male_stamina"]),
        session_minutes: 20,
        level: 1,
        contraindications_json: JSON.stringify(["bluthochdruck_unbehandelt"]),
        disclaimer_accepted_at: now,
      })
      .run();

    db.insert(user_plans)
      .values({
        plan_id: "plan_001",
        created_at: now,
        total_weeks: 6,
        current_week: 1,
        plan_json: JSON.stringify({ weeks: [] }),
      })
      .run();

    db.insert(active_session_state)
      .values({
        session_id: "session_001",
        mode: "free_timer",
        status: "paused",
        current_block_index: 0,
        remaining_seconds: 0,
        updated_at: now,
      })
      .run();

    db.insert(session_logs)
      .values({
        log_id: "log_001",
        session_id: "session_001",
        mode: "free_timer",
        completed_at: now,
        actual_duration_seconds: 300,
        stress_before: 4,
        stress_after: 2,
        hrv_note: "Ruhigere Ausatmung",
      })
      .run();

    expect(db.select().from(user_profile).all()).toHaveLength(1);
    expect(db.select().from(user_plans).all()).toHaveLength(1);
    expect(db.select().from(active_session_state).all()[0].remaining_seconds).toBe(0);
    expect(db.select().from(session_logs).all()[0].actual_duration_seconds).toBe(300);
  });

  it("enforces SQLite foreign key constraint between progressions and exercises", () => {
    expect(() =>
      db
        .insert(progressions)
        .values({
          exercise_id: "orphan_exercise_id",
          week_number: 1,
          duration_seconds: 120,
          breath_ratio: "4-0-8",
        })
        .run()
    ).toThrow(/FOREIGN KEY/i);
  });
});
