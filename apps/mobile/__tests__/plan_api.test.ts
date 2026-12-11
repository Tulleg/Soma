import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  CREATE_TABLES_SQL,
  GeneratedPlanSchema,
  getActiveUserPlan,
  getAllExercises,
  schema,
  seedDatabase,
  type AppDatabase,
  type GeneratedPlan,
} from "@/db";
import {
  DEFAULT_API_BASE_URL,
  filterSafeExercisesLocally,
  generateAndSavePlan,
  generateLocalFallbackPlan,
  generatePlanWithFallback,
  getApiBaseUrl,
  type PlanFetchLike,
} from "@/services/planApi";

function createTestDatabase(): { sqlite: Database.Database; db: AppDatabase } {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  for (const sqlStatement of CREATE_TABLES_SQL) {
    sqlite.exec(sqlStatement);
  }
  const db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  return { sqlite, db };
}

function buildValidApiPlan(exerciseId: string): GeneratedPlan {
  return {
    plan_id: "plan_api_stress_l1_10m_20261211",
    created_at: "2026-12-11T10:00:00.000Z",
    total_weeks: 4,
    current_week: 1,
    profile_summary: {
      goals: ["stress_relief"],
      session_minutes: 10,
      level: 1,
      applied_contraindications: [],
    },
    generator_mode: "llm",
    weeks: [1, 2, 3, 4].map((weekNumber) => ({
      week_number: weekNumber,
      week_focus: `Woche ${weekNumber}: Atemregulation & Ruhe`,
      progression_note: "Behutsame Steigerung von Dauer und Atemrhythmus.",
      sessions: [1, 3, 5].map((dayOfWeek, idx) => ({
        session_id: `w${weekNumber}_s${idx + 1}_d${dayOfWeek}`,
        day_of_week: dayOfWeek,
        title: `W${weekNumber} · API Einheit ${idx + 1}`,
        focus: "Nüchterne Atem- und Entspannungssequenz.",
        estimated_minutes: 10,
        blocks: [
          {
            exercise_id: exerciseId,
            duration_seconds: 180,
            breath_ratio: "4-0-8",
          },
        ],
      })),
    })),
  };
}

describe("planApi & Offline-Resilienz (P2.4)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
    seedDatabase(db);
  });

  afterEach(() => {
    sqlite.close();
    delete process.env.EXPO_PUBLIC_API_URL;
  });

  it("resolves API base URL from EXPO_PUBLIC_API_URL with default http://localhost:3000", () => {
    delete process.env.EXPO_PUBLIC_API_URL;
    expect(getApiBaseUrl()).toBe(DEFAULT_API_BASE_URL);

    process.env.EXPO_PUBLIC_API_URL = "https://api.example.com///";
    expect(getApiBaseUrl()).toBe("https://api.example.com");

    expect(getApiBaseUrl("http://192.168.1.20:3001/")).toBe(
      "http://192.168.1.20:3001"
    );
  });

  it("sends POST /api/generate-plan, validates valid API response with Zod, and saves to user_plans", async () => {
    const safeExercise = getAllExercises(db).find(
      (ex) => ex.contraindications.length === 0
    )!;
    const validApiPlan = buildValidApiPlan(safeExercise.exercise_id);

    const mockFetch = jest.fn<
      ReturnType<PlanFetchLike>,
      Parameters<PlanFetchLike>
    >(
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => validApiPlan,
        }) as unknown as Response
    );

    const result = await generateAndSavePlan(
      db,
      {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: [],
      },
      {
        baseUrl: "http://localhost:3000/",
        fetchImpl: mockFetch,
      }
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = mockFetch.mock.calls[0];
    expect(calledUrl).toBe("http://localhost:3000/api/generate-plan");
    expect(calledInit?.method).toBe("POST");
    expect(JSON.parse(String(calledInit?.body))).toEqual({
      goals: ["stress_relief"],
      sessionMinutes: 10,
      level: 1,
      contraindications: [],
    });

    expect(result.source).toBe("api");
    expect(result.plan.plan_id).toBe(validApiPlan.plan_id);

    const persisted = getActiveUserPlan(db);
    expect(persisted?.plan_id).toBe(validApiPlan.plan_id);
    expect(persisted?.current_week).toBe(1);
  });

  it("falls back seamlessly to local contraindication-filtered 4-week plan on network error", async () => {
    const failingFetch: PlanFetchLike = jest.fn(async () => {
      throw new Error("Network request failed");
    });

    const result = await generateAndSavePlan(
      db,
      {
        goals: ["stress_relief", "mobility"],
        sessionMinutes: 20,
        level: 2,
        contraindications: [
          "bluthochdruck_unbehandelt",
          "akute_kniebeschwerden",
        ],
      },
      {
        fetchImpl: failingFetch,
        now: () => new Date("2026-12-11T10:30:00.000Z"),
      }
    );

    expect(result.source).toBe("local_fallback");
    expect(result.plan.generator_mode).toBe("offline_fallback");
    expect(GeneratedPlanSchema.safeParse(result.plan).success).toBe(true);
    expect(result.plan.weeks).toHaveLength(4);

    // HARTER SAFETY-CHECK: Keine einzige Übung im 4-Wochen-Plan darf mit den
    // Kontraindikationen kollidieren!
    const allById = new Map(
      getAllExercises(db).map((ex) => [ex.exercise_id, ex])
    );
    const safeIds = new Set(
      filterSafeExercisesLocally(getAllExercises(db), [
        "bluthochdruck_unbehandelt",
        "akute_kniebeschwerden",
      ]).map((ex) => ex.exercise_id)
    );

    for (const week of result.plan.weeks) {
      expect(week.sessions.length).toBeGreaterThanOrEqual(3);
      for (const session of week.sessions) {
        for (const block of session.blocks) {
          expect(safeIds.has(block.exercise_id)).toBe(true);
          const ex = allById.get(block.exercise_id)!;
          expect(ex.contraindications).not.toContain(
            "bluthochdruck_unbehandelt"
          );
          expect(ex.contraindications).not.toContain("akute_kniebeschwerden");
        }
      }
    }

    // Gespeichert in SQLite user_plans
    const persisted = getActiveUserPlan(db);
    expect(persisted?.plan_id).toBe(result.plan.plan_id);
  });

  it("rejects malformed Zod payloads and unsafe API exercises and falls back cleanly", async () => {
    // Fall 1: Ungültige Server-Struktur (Zod-Fehler)
    const malformedFetch: PlanFetchLike = jest.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ plan_id: "BAD ID!", weeks: [] }),
        }) as unknown as Response
    );

    const malformedResult = await generatePlanWithFallback(
      db,
      {
        goals: ["sleep"],
        sessionMinutes: 10,
        level: 1,
        contraindications: [],
      },
      { fetchImpl: malformedFetch }
    );
    expect(malformedResult.source).toBe("local_fallback");
    expect(malformedResult.plan.weeks).toHaveLength(4);

    // Fall 2: Server gibt eine Übung zurück, die mit bluthochdruck_unbehandelt kollidiert
    const unsafeExercise = getAllExercises(db).find((ex) =>
      ex.contraindications.includes("bluthochdruck_unbehandelt")
    );
    expect(unsafeExercise).toBeDefined();

    const unsafeApiFetch: PlanFetchLike = jest.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => buildValidApiPlan(unsafeExercise!.exercise_id),
        }) as unknown as Response
    );

    const safeFallbackResult = await generatePlanWithFallback(
      db,
      {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: ["bluthochdruck_unbehandelt"],
      },
      { fetchImpl: unsafeApiFetch }
    );

    expect(safeFallbackResult.source).toBe("local_fallback");
    expect(safeFallbackResult.fallbackReason).toBe(
      "safety_or_catalog_mismatch"
    );
    const usedIds = safeFallbackResult.plan.weeks.flatMap((w) =>
      w.sessions.flatMap((s) => s.blocks.map((b) => b.exercise_id))
    );
    expect(usedIds).not.toContain(unsafeExercise!.exercise_id);
  });

  it("builds anatomically clean male_stamina local fallback combining bandha, pranayama, and hip/pelvis asana", () => {
    const plan = generateLocalFallbackPlan(
      db,
      {
        goals: ["male_stamina"],
        sessionMinutes: 20,
        level: 1,
        contraindications: [],
      },
      { now: () => new Date("2026-12-11T11:00:00.000Z") }
    );

    const allById = new Map(
      getAllExercises(db).map((ex) => [ex.exercise_id, ex])
    );

    const categoriesUsed = new Set<string>();
    const bandhaIdsUsed = new Set<string>();
    const allTexts: string[] = [];

    for (const week of plan.weeks) {
      allTexts.push(week.week_focus, week.progression_note);
      for (const session of week.sessions) {
        allTexts.push(session.title, session.focus);
        for (const block of session.blocks) {
          const ex = allById.get(block.exercise_id);
          if (ex) {
            categoriesUsed.add(ex.category);
            if (ex.category === "bandha") {
              bandhaIdsUsed.add(ex.exercise_id);
            }
          }
        }
      }
    }

    expect(categoriesUsed.has("bandha")).toBe(true);
    expect(categoriesUsed.has("pranayama")).toBe(true);
    expect(categoriesUsed.has("asana")).toBe(true);
    expect(bandhaIdsUsed.size).toBeGreaterThanOrEqual(4);
    expect(bandhaIdsUsed.has("bandha_reverse_kegels")).toBe(true);

    // Keine Esoterik-Begriffe
    const joinedText = allTexts.join(" ");
    expect(joinedText).not.toMatch(
      /\b(?:chakra|chakren|prana|kundalini|mantra|lotus|mandala|aura)\b/i
    );
  });
});
