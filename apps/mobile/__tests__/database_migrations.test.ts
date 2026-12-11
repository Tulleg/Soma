import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import bundledKnowledgeBase from "@/assets/data/yoga_knowledge_base.json";
import {
  CURRENT_SCHEMA_VERSION,
  EXPECTED_TABLE_SPECS,
  active_session_state,
  course_templates,
  custom_timer_presets,
  ensureDatabaseSchema,
  exercises,
  getAllExercises,
  getTimerPresets,
  progressions,
  schema,
  seedDatabase,
  type AppDatabase,
  type AppTableName,
  type SqlRunner,
} from "@/db";

function createSqlRunner(sqlite: Database.Database): SqlRunner {
  return {
    execSync(sql: string) {
      sqlite.exec(sql);
    },
    getAllSync<T>(sql: string): T[] {
      return sqlite.prepare(sql).all() as T[];
    },
  };
}

describe("SQLite Schema Verification & Legacy Migration (ensureDatabaseSchema)", () => {
  let sqlite: Database.Database;
  let runner: SqlRunner;
  let db: AppDatabase;

  beforeEach(() => {
    sqlite = new Database(":memory:");
    runner = createSqlRunner(sqlite);
    db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  });

  afterEach(() => {
    sqlite.close();
  });

  it("initializes an empty database, sets PRAGMA user_version and foreign_keys ON, and seeds cleanly", () => {
    const schemaResult = ensureDatabaseSchema(runner);

    expect(schemaResult).toEqual({
      previousVersion: 0,
      currentVersion: CURRENT_SCHEMA_VERSION,
      rebuiltTables: [],
    });

    const userVersion = sqlite.pragma("user_version", { simple: true });
    const foreignKeys = sqlite.pragma("foreign_keys", { simple: true });
    expect(userVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(foreignKeys).toBe(1);

    const seedResult = seedDatabase(db);
    expect(seedResult.exercisesProcessed).toBe(
      bundledKnowledgeBase.exercises.length
    );
    expect(getAllExercises(db)).toHaveLength(
      bundledKnowledgeBase.exercises.length
    );
  });

  it("rebuilds legacy exercises table missing goals_json (and dependent progressions) without FK errors", () => {
    // Reproduziert exakt den Android-Fehler:
    // "Error code 1: table exercises has no column named goals_json"
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(`
      CREATE TABLE exercises (
        exercise_id TEXT PRIMARY KEY NOT NULL,
        name_de TEXT NOT NULL,
        category TEXT NOT NULL,
        difficulty INTEGER NOT NULL
      );
      INSERT INTO exercises (exercise_id, name_de, category, difficulty)
      VALUES ('legacy_ex_1', 'Alt-Übung', 'pranayama', 1);

      CREATE TABLE progressions (
        id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
        exercise_id TEXT NOT NULL REFERENCES exercises(exercise_id) ON DELETE CASCADE,
        week_number INTEGER NOT NULL,
        duration_seconds INTEGER NOT NULL,
        breath_ratio TEXT
      );
      INSERT INTO progressions (exercise_id, week_number, duration_seconds, breath_ratio)
      VALUES ('legacy_ex_1', 1, 120, '4-0-8');
    `);

    const schemaResult = ensureDatabaseSchema(runner);

    expect(schemaResult.previousVersion).toBe(0);
    expect(schemaResult.currentVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(schemaResult.rebuiltTables).toEqual(["progressions", "exercises"]);
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);

    // Nach der Reparatur muss das komplette Seeding ohne Fehler durchlaufen
    const seedResult = seedDatabase(db);
    expect(seedResult.exercisesProcessed).toBe(
      bundledKnowledgeBase.exercises.length
    );
    expect(seedResult.progressionsProcessed).toBe(
      bundledKnowledgeBase.progressions.length
    );
    expect(db.select().from(exercises).all()).toHaveLength(
      bundledKnowledgeBase.exercises.length
    );
    expect(db.select().from(progressions).all()).toHaveLength(
      bundledKnowledgeBase.progressions.length
    );
    expect(db.select().from(course_templates).all()).toHaveLength(
      bundledKnowledgeBase.course_templates.length
    );
  });

  it("preserves all existing user data when schema already matches (including pre-versioned v0 DBs)", () => {
    ensureDatabaseSchema(runner);
    seedDatabase(db);

    // Simuliere eine gültige P1.2–P1.6-Datenbank, die noch user_version = 0 hat
    sqlite.exec("PRAGMA user_version = 0;");

    db.insert(custom_timer_presets)
      .values({
        preset_id: "custom_abend_fokus",
        label: "Abend-Fokus",
        inhale_sec: 4,
        hold_in_sec: 2,
        exhale_sec: 8,
        hold_out_sec: 0,
        target_type: "minutes",
        target_value: 8,
        is_default: false,
      })
      .run();

    db.insert(active_session_state)
      .values({
        session_id: "session_keep_me",
        mode: "free_timer",
        status: "paused",
        current_block_index: 0,
        remaining_seconds: 145,
        updated_at: "2026-12-11T10:00:00.000Z",
      })
      .run();

    const secondRun = ensureDatabaseSchema(runner);

    expect(secondRun).toEqual({
      previousVersion: 0,
      currentVersion: CURRENT_SCHEMA_VERSION,
      rebuiltTables: [],
    });
    expect(sqlite.pragma("user_version", { simple: true })).toBe(
      CURRENT_SCHEMA_VERSION
    );

    const presets = getTimerPresets(db);
    expect(presets.some((p) => p.preset_id === "custom_abend_fokus")).toBe(
      true
    );
    expect(db.select().from(active_session_state).all()).toHaveLength(1);
    expect(
      db.select().from(active_session_state).all()[0].remaining_seconds
    ).toBe(145);
  });

  it("rebuilds only mismatched tables while preserving intact user tables", () => {
    // Valide Tabelle custom_timer_presets + veraltete Tabelle exercises
    ensureDatabaseSchema(runner);
    db.insert(custom_timer_presets)
      .values({
        preset_id: "custom_preserve_me",
        label: "Morgen-Ruhe",
        inhale_sec: 4,
        hold_in_sec: 4,
        exhale_sec: 6,
        hold_out_sec: 0,
        target_type: "rounds",
        target_value: 10,
        is_default: false,
      })
      .run();

    sqlite.pragma("foreign_keys = OFF");
    sqlite.exec("DROP TABLE exercises;");
    sqlite.exec(`
      CREATE TABLE exercises (
        exercise_id TEXT PRIMARY KEY NOT NULL,
        name_de TEXT NOT NULL,
        legacy_required TEXT NOT NULL
      );
    `);
    sqlite.pragma("foreign_keys = ON");

    const result = ensureDatabaseSchema(runner);

    expect(result.rebuiltTables).toEqual(["progressions", "exercises"]);
    expect(
      getTimerPresets(db).some((p) => p.preset_id === "custom_preserve_me")
    ).toBe(true);

    seedDatabase(db);
    expect(getAllExercises(db)).toHaveLength(
      bundledKnowledgeBase.exercises.length
    );
  });

  it("rebuilds a table whose primary key constraint does not match DATA_CONTRACT", () => {
    // Gleiche Spaltennamen, aber exercise_id ist KEIN PRIMARY KEY -> würde ON CONFLICT crashen
    sqlite.exec(`
      CREATE TABLE exercises (
        exercise_id TEXT NOT NULL,
        name_de TEXT NOT NULL,
        name_sanskrit TEXT,
        category TEXT NOT NULL,
        goals_json TEXT NOT NULL,
        target_areas_json TEXT NOT NULL,
        difficulty INTEGER NOT NULL,
        contraindications_json TEXT NOT NULL,
        anatomical_cues_json TEXT NOT NULL,
        audio_asset_key TEXT NOT NULL
      );
    `);

    const result = ensureDatabaseSchema(runner);
    expect(result.rebuiltTables).toEqual(["progressions", "exercises"]);

    // ON CONFLICT(exercise_id) in seedDatabase muss jetzt fehlerfrei funktionieren
    expect(() => seedDatabase(db)).not.toThrow();
    expect(getAllExercises(db)).toHaveLength(
      bundledKnowledgeBase.exercises.length
    );
  });

  it("keeps EXPECTED_TABLE_SPECS 100% in sync with Drizzle schema and CREATE_TABLES_SQL", () => {
    ensureDatabaseSchema(runner);

    const schemaTables = Object.keys(schema).sort();
    const specTables = Object.keys(EXPECTED_TABLE_SPECS).sort();
    expect(specTables).toEqual(schemaTables);

    for (const tableName of specTables as AppTableName[]) {
      const rows = sqlite
        .prepare(`PRAGMA table_info("${tableName}")`)
        .all() as Array<{ name: string; pk: number }>;

      const actualColumns = rows.map((row) => row.name);
      const actualPrimaryKeys = rows
        .filter((row) => row.pk > 0)
        .map((row) => row.name);

      expect(actualColumns).toEqual(EXPECTED_TABLE_SPECS[tableName].columns);
      expect(actualPrimaryKeys).toEqual([
        EXPECTED_TABLE_SPECS[tableName].primaryKey,
      ]);
    }
  });

  it("rolls back cleanly and re-enables foreign keys if DDL execution throws", () => {
    let failOnCreate = false;
    const flakyRunner: SqlRunner = {
      execSync(sql: string) {
        if (failOnCreate && sql.startsWith("CREATE TABLE")) {
          throw new Error("Simulated SQLite DDL failure");
        }
        sqlite.exec(sql);
      },
      getAllSync<T>(sql: string): T[] {
        return sqlite.prepare(sql).all() as T[];
      },
    };

    failOnCreate = true;
    expect(() => ensureDatabaseSchema(flakyRunner)).toThrow(
      "Simulated SQLite DDL failure"
    );

    // Foreign keys müssen im finally-Block wieder aktiviert worden sein
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(sqlite.pragma("user_version", { simple: true })).toBe(0);
  });
});
