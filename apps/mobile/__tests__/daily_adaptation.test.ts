import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  CREATE_TABLES_SQL,
  getAllExercises,
  getAllProgressions,
  schema,
  seedDatabase,
  type AppDatabase,
  type ExerciseRecord,
} from "@/db";
import {
  HIGH_STRESS_MAX_ASANA_DIFFICULTY,
  MAX_LOW_TIME_SECONDS,
  adaptSessionForMood,
  formatSessionLogDate,
  formatSessionModeLabel,
  formatStressSummary,
  type SessionDefinition,
} from "@/engine";

function createSeededTestDb(): { sqlite: Database.Database; db: AppDatabase } {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  for (const sqlStatement of CREATE_TABLES_SQL) {
    sqlite.exec(sqlStatement);
  }
  const db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  seedDatabase(db);
  return { sqlite, db };
}

function makeExercise(
  overrides: Partial<ExerciseRecord> & { exercise_id: string }
): ExerciseRecord {
  return {
    exercise_id: overrides.exercise_id,
    name_de: overrides.name_de ?? overrides.exercise_id,
    name_sanskrit: overrides.name_sanskrit ?? null,
    category: overrides.category ?? "asana",
    goals: overrides.goals ?? ["mobility"],
    target_areas: overrides.target_areas ?? ["Rücken"],
    difficulty: overrides.difficulty ?? 2,
    contraindications: overrides.contraindications ?? [],
    anatomical_cues: overrides.anatomical_cues ?? [
      "Wirbelsäule lang aufrichten und ruhig atmen.",
    ],
    audio_asset_key: overrides.audio_asset_key ?? overrides.exercise_id,
  };
}

const SYNTHETIC_CATALOG: ExerciseRecord[] = [
  makeExercise({
    exercise_id: "asana_hard_flow",
    name_de: "Kräftige Stützfolge",
    category: "asana",
    difficulty: 4,
    goals: ["core_stability"],
    contraindications: ["akute_handgelenksverletzung"],
  }),
  makeExercise({
    exercise_id: "asana_moderate_hard",
    name_de: "Tiefer Ausfallschritt intensiv",
    category: "asana",
    difficulty: 3,
    goals: ["mobility"],
    contraindications: ["akute_kniebeschwerden"],
  }),
  makeExercise({
    exercise_id: "asana_gentle_hip",
    name_de: "Sanfte Hüftöffnung",
    category: "asana",
    difficulty: 1,
    goals: ["mobility", "male_stamina"],
    contraindications: [],
  }),
  makeExercise({
    exercise_id: "bandha_mula_basis",
    name_de: "Beckenboden-Wahrnehmung",
    category: "bandha",
    difficulty: 1,
    goals: ["male_stamina"],
    contraindications: [],
  }),
  makeExercise({
    exercise_id: "pranayama_nadi_shodhana",
    name_de: "Wechselatmung",
    category: "pranayama",
    difficulty: 1,
    goals: ["stress_relief", "sleep"],
    contraindications: [
      "akute_nasennebenhoehlenentzuendung",
      "bluthochdruck_unbehandelt",
    ],
  }),
  makeExercise({
    exercise_id: "pranayama_bauchatmung",
    name_de: "Ruhige Bauchatmung",
    category: "pranayama",
    difficulty: 1,
    goals: ["stress_relief", "sleep"],
    contraindications: [],
  }),
  makeExercise({
    exercise_id: "pranayama_kapalabhati",
    name_de: "Stoßatmung",
    category: "pranayama",
    difficulty: 3,
    goals: ["general_wellbeing"],
    contraindications: ["bluthochdruck_unbehandelt"],
  }),
  makeExercise({
    exercise_id: "relaxation_shavasana_anspannen_loslassen",
    name_de: "Ruhige Schlussentspannung",
    category: "relaxation",
    difficulty: 1,
    goals: ["stress_relief", "sleep"],
    contraindications: [],
  }),
  makeExercise({
    exercise_id: "relaxation_pmr_liegen",
    name_de: "PMR im Liegen",
    category: "relaxation",
    difficulty: 1,
    goals: ["stress_relief"],
    contraindications: ["bluthochdruck_unbehandelt"],
  }),
];

const LONG_PLANNED_SESSION: SessionDefinition = {
  sessionId: "plan_1__w1_s1",
  mode: "plan",
  title: "W1 · Kraft & Mobilität",
  transitionDurationSeconds: 5,
  blocks: [
    {
      blockId: "b0",
      exerciseId: "pranayama_kapalabhati",
      nameDe: "Stoßatmung",
      durationSeconds: 240,
      breathRatio: "2-0-2",
      anatomicalCues: ["Aktiv ausatmen."],
    },
    {
      blockId: "b1",
      exerciseId: "asana_hard_flow",
      nameDe: "Kräftige Stützfolge",
      durationSeconds: 360,
      breathRatio: null,
      anatomicalCues: ["Rumpf stabil halten."],
    },
    {
      blockId: "b2",
      exerciseId: "asana_moderate_hard",
      nameDe: "Tiefer Ausfallschritt intensiv",
      durationSeconds: 360,
      breathRatio: null,
      anatomicalCues: ["Knie über Sprunggelenk ausrichten."],
    },
    {
      blockId: "b3",
      exerciseId: "bandha_mula_basis",
      nameDe: "Beckenboden-Wahrnehmung",
      durationSeconds: 300,
      breathRatio: null,
      anatomicalCues: ["Sanft anspannen und vollständig lösen."],
    },
    {
      blockId: "b4",
      exerciseId: "asana_gentle_hip",
      nameDe: "Sanfte Hüftöffnung",
      durationSeconds: 300,
      breathRatio: null,
      anatomicalCues: ["Hüfte ohne Druck entspannen."],
    },
    {
      blockId: "b5",
      exerciseId: "relaxation_shavasana_anspannen_loslassen",
      nameDe: "Ruhige Schlussentspannung",
      durationSeconds: 240,
      breathRatio: null,
      anatomicalCues: ["Kiefer und Schultern bewusst lösen."],
    },
  ],
};

describe("dailyAdaptation Engine (P4.2)", () => {
  it('returns an unchanged deep copy for mood "normal"', () => {
    const result = adaptSessionForMood(
      LONG_PLANNED_SESSION,
      "normal",
      SYNTHETIC_CATALOG,
      []
    );

    expect(result.mood).toBe("normal");
    expect(result.isAdapted).toBe(false);
    expect(result.summaryLabel).toBeNull();
    expect(result.session.sessionId).toBe(LONG_PLANNED_SESSION.sessionId);
    expect(result.session.blocks).toHaveLength(
      LONG_PLANNED_SESSION.blocks.length
    );
    expect(result.session.blocks.map((b) => b.exerciseId)).toEqual(
      LONG_PLANNED_SESSION.blocks.map((b) => b.exerciseId)
    );
    // Deep clone check: mutating returned session does not mutate original
    result.session.blocks[0]!.durationSeconds = 999;
    expect(LONG_PLANNED_SESSION.blocks[0]!.durationSeconds).toBe(240);
  });

  it('removes strenuous asanas (difficulty >= 3) and prioritizes pranayama + relaxation in "high_stress"', () => {
    const result = adaptSessionForMood(
      LONG_PLANNED_SESSION,
      "high_stress",
      SYNTHETIC_CATALOG,
      []
    );

    expect(result.mood).toBe("high_stress");
    expect(result.isAdapted).toBe(true);
    expect(result.focusLabel).toBe("Nervensystem-Reset");
    expect(result.summaryLabel).toMatch(
      /^Angepasst: \d+ Min\. · Fokus Nervensystem-Reset$/
    );
    // Keeps original plan sessionId so completing still counts for progression
    expect(result.session.sessionId).toBe(LONG_PLANNED_SESSION.sessionId);

    const byId = new Map(SYNTHETIC_CATALOG.map((e) => [e.exercise_id, e]));
    const adaptedIds = result.session.blocks
      .map((b) => b.exerciseId)
      .filter((id): id is string => id !== null);

    // No strenuous asanas (difficulty >= 3) or activating Kapalabhati
    expect(adaptedIds).not.toContain("asana_hard_flow");
    expect(adaptedIds).not.toContain("asana_moderate_hard");
    expect(adaptedIds).not.toContain("pranayama_kapalabhati");
    for (const id of adaptedIds) {
      const ex = byId.get(id);
      if (ex?.category === "asana") {
        expect(ex.difficulty).toBeLessThanOrEqual(
          HIGH_STRESS_MAX_ASANA_DIFFICULTY
        );
      }
    }

    // Prioritizes calming pranayama (Wechselatmung) and relaxation
    expect(adaptedIds).toContain("pranayama_nadi_shodhana");
    expect(adaptedIds).toContain("relaxation_shavasana_anspannen_loslassen");

    const categories = adaptedIds.map((id) => byId.get(id)?.category);
    expect(categories).toContain("pranayama");
    expect(categories).toContain("relaxation");
    expect(result.removedExerciseIds).toEqual(
      expect.arrayContaining(["asana_hard_flow", "asana_moderate_hard"])
    );
  });

  it("strictly enforces user contraindications (including aliases) during high_stress adaptation", () => {
    // Bluthochdruck blocks Wechselatmung (bluthochdruck_unbehandelt) & PMR im Liegen
    const result = adaptSessionForMood(
      LONG_PLANNED_SESSION,
      "high_stress",
      SYNTHETIC_CATALOG,
      ["bluthochdruck"]
    );

    const adaptedIds = result.session.blocks
      .map((b) => b.exerciseId)
      .filter((id): id is string => id !== null);

    expect(adaptedIds).not.toContain("pranayama_nadi_shodhana");
    expect(adaptedIds).not.toContain("pranayama_kapalabhati");
    expect(adaptedIds).not.toContain("relaxation_pmr_liegen");
    // Safe calming breath fallback selected instead
    expect(adaptedIds).toContain("pranayama_bauchatmung");
    expect(adaptedIds).toContain("relaxation_shavasana_anspannen_loslassen");

    // Sinusitis alias also blocks Wechselatmung
    const sinusResult = adaptSessionForMood(
      LONG_PLANNED_SESSION,
      "high_stress",
      SYNTHETIC_CATALOG,
      ["sinusitis"]
    );
    const sinusIds = sinusResult.session.blocks.map((b) => b.exerciseId);
    expect(sinusIds).not.toContain("pranayama_nadi_shodhana");
    expect(sinusIds).toContain("pranayama_bauchatmung");
  });

  it("verifies safety against the full seeded 100-exercise SQLite knowledge base", () => {
    const { sqlite, db } = createSeededTestDb();
    try {
      const allExercises = getAllExercises(db);
      const allProgressions = getAllProgressions(db);
      const byId = new Map(allExercises.map((e) => [e.exercise_id, e]));

      const hardAsanas = allExercises.filter(
        (ex) => ex.category === "asana" && ex.difficulty >= 3
      );
      expect(hardAsanas.length).toBeGreaterThan(0);

      const sessionWithHardAsana: SessionDefinition = {
        sessionId: "plan_real__w1_s1",
        mode: "plan",
        title: "Intensive Einheit",
        blocks: [
          ...hardAsanas.slice(0, 2).map((ex, idx) => ({
            blockId: `hard_${idx}`,
            exerciseId: ex.exercise_id,
            nameDe: ex.name_de,
            durationSeconds: 360,
            breathRatio: null,
            anatomicalCues: ex.anatomical_cues,
            audioAssetKey: ex.audio_asset_key,
          })),
          {
            blockId: "breath_0",
            exerciseId: "pranayama_nadi_shodhana",
            nameDe: "Wechselatmung",
            durationSeconds: 300,
            breathRatio: "4-4-8",
            anatomicalCues: ["Ruhig durch die Nase atmen."],
            audioAssetKey: "pranayama_nadi_shodhana",
          },
        ],
      };

      const adapted = adaptSessionForMood(
        sessionWithHardAsana,
        "high_stress",
        allExercises,
        ["bluthochdruck_unbehandelt", "akute_kniebeschwerden"],
        { progressions: allProgressions }
      );

      expect(adapted.session.blocks.length).toBeGreaterThanOrEqual(2);

      for (const block of adapted.session.blocks) {
        if (!block.exerciseId) continue;
        const ex = byId.get(block.exerciseId);
        expect(ex).toBeDefined();
        expect(ex!.contraindications).not.toContain("bluthochdruck_unbehandelt");
        expect(ex!.contraindications).not.toContain("akute_kniebeschwerden");
        if (ex!.category === "asana") {
          expect(ex!.difficulty).toBeLessThan(3);
        }
      }
    } finally {
      sqlite.close();
    }
  });

  it('shortens a 30-minute session cleanly to <= 10 minutes in "low_time" while keeping >= 1 breath and >= 1 core exercise', () => {
    const result = adaptSessionForMood(
      LONG_PLANNED_SESSION,
      "low_time",
      SYNTHETIC_CATALOG,
      ["akute_kniebeschwerden"]
    );

    expect(result.mood).toBe("low_time");
    expect(result.isAdapted).toBe(true);
    expect(result.summaryLabel).toMatch(
      /^Angepasst: \d+ Min\. · Fokus Kompakte Kernroutine$/
    );

    const totalSeconds = result.session.blocks.reduce(
      (sum, b) => sum + b.durationSeconds,
      0
    );
    expect(totalSeconds).toBeGreaterThan(0);
    expect(totalSeconds).toBeLessThanOrEqual(MAX_LOW_TIME_SECONDS);
    expect(result.durationMinutes).toBeLessThanOrEqual(10);

    const byId = new Map(SYNTHETIC_CATALOG.map((e) => [e.exercise_id, e]));
    const hasBreath = result.session.blocks.some((b) => {
      const ex = b.exerciseId ? byId.get(b.exerciseId) : undefined;
      return b.breathRatio !== null || ex?.category === "pranayama";
    });
    const hasCore = result.session.blocks.some((b) => {
      const ex = b.exerciseId ? byId.get(b.exerciseId) : undefined;
      return (
        ex?.category === "asana" ||
        ex?.category === "bandha" ||
        ex?.category === "warmup"
      );
    });

    expect(hasBreath).toBe(true);
    expect(hasCore).toBe(true);

    // Contraindicated knee exercise is excluded even in low_time
    expect(result.session.blocks.map((b) => b.exerciseId)).not.toContain(
      "asana_moderate_hard"
    );
  });

  it("is deterministic and falls back safely when every catalog exercise is contraindicated", () => {
    const restrictedCatalog = [
      makeExercise({
        exercise_id: "blocked_only",
        category: "asana",
        difficulty: 4,
        contraindications: ["spezial_kontra"],
      }),
    ];
    const blockedSession: SessionDefinition = {
      sessionId: "plan_blocked",
      mode: "plan",
      title: "Blockiert",
      blocks: [
        {
          blockId: "b0",
          exerciseId: "blocked_only",
          nameDe: "Blockierte Übung",
          durationSeconds: 300,
          breathRatio: null,
          anatomicalCues: ["Hinweis"],
        },
      ],
    };

    const run1 = adaptSessionForMood(
      blockedSession,
      "high_stress",
      restrictedCatalog,
      ["spezial_kontra"]
    );
    const run2 = adaptSessionForMood(
      blockedSession,
      "high_stress",
      restrictedCatalog,
      ["spezial_kontra"]
    );

    expect(run1).toEqual(run2);
    expect(run1.session.blocks).toHaveLength(1);
    expect(run1.session.blocks[0]!.exerciseId).toBeNull();
    expect(run1.session.blocks[0]!.breathRatio).toBe("4-0-8");
  });

  it("formats session mode, date, and stress change labels soberly", () => {
    expect(formatSessionModeLabel("plan")).toBe("Wochenplan");
    expect(formatSessionModeLabel("single_exercise")).toBe("Einzelübung");
    expect(formatSessionModeLabel("free_timer")).toBe("Freier Atemtimer");

    expect(formatSessionLogDate("2026-12-11T10:30:00.000Z")).toMatch(
      /^\d{2}\.12\.2026$/
    );
    expect(formatSessionLogDate("invalid-date")).toBe("invalid-da");

    expect(formatStressSummary(4, 2)).toBe("Stress 4 → 2");
    expect(formatStressSummary(null, 2)).toBe("Stress danach 2/5");
    expect(formatStressSummary(4, null)).toBe("Stress davor 4/5");
    expect(formatStressSummary(null, null)).toBeNull();
  });
});
