import { act, renderHook } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  CREATE_TABLES_SQL,
  getActiveUserPlan,
  getAllProgressions,
  getProgressionsForExercise,
  saveUserPlan,
  schema,
  seedDatabase,
  updateUserPlanCurrentWeek,
  type AppDatabase,
  type GeneratedPlan,
} from "@/db";
import {
  applyProgressionToSession,
  buildPlanSessionDefinition,
  buildPlanSessionId,
  evaluateWeeklyProgression,
  evaluateWeeklyProgressionForPlan,
  getNextPlanSessionDefinition,
  getPlanProgressSummary,
  resolveSessionById,
  type ProgressionEntryLike,
  type SessionLogLike,
} from "@/engine";
import { useSessionPlayer } from "@/hooks/useSessionPlayer";

function createTestDatabase(): { sqlite: Database.Database; db: AppDatabase } {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  for (const sqlStatement of CREATE_TABLES_SQL) {
    sqlite.exec(sqlStatement);
  }
  const db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  return { sqlite, db };
}

function createSamplePlan(overrides: Partial<GeneratedPlan> = {}): GeneratedPlan {
  return {
    plan_id: "plan_test_4w_l1_10m",
    created_at: "2026-12-11T08:00:00.000Z",
    total_weeks: 4,
    current_week: 1,
    profile_summary: {
      goals: ["stress_relief"],
      session_minutes: 10,
      level: 1,
      applied_contraindications: [],
    },
    generator_mode: "offline_fallback",
    weeks: [1, 2, 3, 4].map((weekNumber) => ({
      week_number: weekNumber,
      week_focus: `Woche ${weekNumber}: Nervensystem-Regulation`,
      progression_note: `Steigerungsstufe Woche ${weekNumber}.`,
      sessions: [1, 3, 5].map((dayOfWeek, idx) => ({
        session_id: `w${weekNumber}_s${idx + 1}_d${dayOfWeek}`,
        day_of_week: dayOfWeek,
        title: `W${weekNumber} · Einheit ${idx + 1}`,
        focus: "Ruhige Atemführung und funktionelle Mobilisation.",
        estimated_minutes: 10,
        blocks: [
          {
            exercise_id: "pranayama_nadi_shodhana",
            duration_seconds: 180,
            breath_ratio: "4-4-8",
          },
          {
            exercise_id: "asana_balasana",
            duration_seconds: 120,
            breath_ratio: null,
          },
        ],
      })),
    })),
    ...overrides,
  };
}

describe("progressionEngine & user_plans SQLite-Persistenz (P2.4)", () => {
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
  });

  describe("applyProgressionToSession", () => {
    const sampleProgressions: ProgressionEntryLike[] = [
      {
        exercise_id: "pranayama_nadi_shodhana",
        week_number: 1,
        duration_seconds: 180,
        breath_ratio: "4-4-8",
      },
      {
        exercise_id: "pranayama_nadi_shodhana",
        week_number: 4,
        duration_seconds: 300,
        breath_ratio: "4-8-8",
      },
      {
        exercise_id: "bandha_mula_bandha",
        week_number: 2,
        duration_seconds: 150,
        breath_ratio: "4-2-6",
      },
      {
        exercise_id: "bandha_mula_bandha",
        week_number: 4,
        duration_seconds: 240,
        breath_ratio: "4-4-8",
      },
    ];

    it("selects exact duration_seconds and breath_ratio for week 1 vs week 4", () => {
      const blocks = [
        {
          exercise_id: "pranayama_nadi_shodhana",
          duration_seconds: 120,
          breath_ratio: null,
        },
      ];

      const week1 = applyProgressionToSession(blocks, sampleProgressions, 1);
      expect(week1[0]).toMatchObject({
        exercise_id: "pranayama_nadi_shodhana",
        duration_seconds: 180,
        breath_ratio: "4-4-8",
        applied_week_number: 1,
      });

      const week4 = applyProgressionToSession(blocks, sampleProgressions, 4);
      expect(week4[0]).toMatchObject({
        exercise_id: "pranayama_nadi_shodhana",
        duration_seconds: 300,
        breath_ratio: "4-8-8",
        applied_week_number: 4,
      });
    });

    it("falls back to highest progression <= currentWeek when no exact week entry exists", () => {
      const blocks = [
        { exercise_id: "pranayama_nadi_shodhana" },
        { exercise_id: "bandha_mula_bandha" },
        {
          exercise_id: "exercise_without_progression",
          duration_seconds: 95,
          breath_ratio: "4-0-6",
        },
      ];

      // Woche 3: kein exakter Eintrag -> nimmt Woche 1 für nadi_shodhana & Woche 2 für mula_bandha
      const week3 = applyProgressionToSession(blocks, sampleProgressions, 3);
      expect(week3[0]).toMatchObject({
        duration_seconds: 180,
        breath_ratio: "4-4-8",
        applied_week_number: 1,
      });
      expect(week3[1]).toMatchObject({
        duration_seconds: 150,
        breath_ratio: "4-2-6",
        applied_week_number: 2,
      });
      expect(week3[2]).toMatchObject({
        duration_seconds: 95,
        breath_ratio: "4-0-6",
        applied_week_number: null,
      });

      // Woche 1 für Übung deren erste Stufe erst in Woche 2 liegt -> niedrigste verfügbare Stufe
      const week1 = applyProgressionToSession(
        [{ exercise_id: "bandha_mula_bandha" }],
        sampleProgressions,
        1
      );
      expect(week1[0]).toMatchObject({
        duration_seconds: 150,
        breath_ratio: "4-2-6",
        applied_week_number: 2,
      });
    });

    it("works against real seeded SQLite progressions across weeks 1 and 4", () => {
      const allProgressions = getAllProgressions(db);
      // Finde eine reale Übung aus der Wissensdatenbank mit mehreren Wochenstufen
      const counts = new Map<string, number>();
      for (const entry of allProgressions) {
        counts.set(entry.exercise_id, (counts.get(entry.exercise_id) ?? 0) + 1);
      }
      const multiStageId = Array.from(counts.entries()).find(
        ([, count]) => count >= 2
      )?.[0];
      expect(multiStageId).toBeDefined();

      const stages = getProgressionsForExercise(db, multiStageId!);
      const firstStage = stages[0];
      const lastStage = stages[stages.length - 1];

      const early = applyProgressionToSession(
        [{ exercise_id: multiStageId! }],
        stages,
        firstStage.week_number
      );
      const late = applyProgressionToSession(
        [{ exercise_id: multiStageId! }],
        stages,
        lastStage.week_number
      );

      expect(early[0].duration_seconds).toBe(firstStage.duration_seconds);
      expect(early[0].breath_ratio).toBe(firstStage.breath_ratio);
      expect(late[0].duration_seconds).toBe(lastStage.duration_seconds);
      expect(late[0].breath_ratio).toBe(lastStage.breath_ratio);
    });
  });

  describe("SQLite user_plans CRUD (saveUserPlan & getActiveUserPlan)", () => {
    it("saves, loads, and updates current_week cleanly in SQLite", () => {
      expect(getActiveUserPlan(db)).toBeNull();

      const plan = createSamplePlan();
      const saved = saveUserPlan(db, plan);
      expect(saved.plan_id).toBe(plan.plan_id);
      expect(saved.current_week).toBe(1);
      expect(saved.total_weeks).toBe(4);

      const loaded = getActiveUserPlan(db);
      expect(loaded).not.toBeNull();
      expect(loaded?.plan_id).toBe(plan.plan_id);
      expect(loaded?.plan.weeks).toHaveLength(4);

      const bumped = updateUserPlanCurrentWeek(db, plan.plan_id, 3);
      expect(bumped?.current_week).toBe(3);
      expect(getActiveUserPlan(db)?.current_week).toBe(3);

      // Kappung bei total_weeks (darf 4 nicht überschreiten)
      const capped = updateUserPlanCurrentWeek(db, plan.plan_id, 99);
      expect(capped?.current_week).toBe(4);
    });

    it("returns null gracefully when stored plan_json is corrupted", () => {
      sqlite
        .prepare(
          "INSERT INTO user_plans (plan_id, created_at, total_weeks, current_week, plan_json) VALUES (?, ?, ?, ?, ?)"
        )
        .run("broken_plan", "2026-12-11T08:00:00.000Z", 4, 1, "{not-valid-json");

      expect(getActiveUserPlan(db)).toBeNull();
    });
  });

  describe("evaluateWeeklyProgression", () => {
    it("advances current_week from 1 to 2 after 3 completed plan sessions and ignores non-plan logs", () => {
      const saved = saveUserPlan(db, createSamplePlan());

      // 3 free_timer / single_exercise Logs dürfen KEIN Hochstufen auslösen
      const nonPlanLogs: SessionLogLike[] = [
        {
          session_id: "w1_s1_d1",
          mode: "free_timer",
          completed_at: "2026-12-11T09:00:00.000Z",
        },
        {
          session_id: "w1_s2_d3",
          mode: "single_exercise",
          completed_at: "2026-12-11T10:00:00.000Z",
        },
        {
          session_id: "w1_s3_d5",
          mode: "free_timer",
          completed_at: "2026-12-11T11:00:00.000Z",
        },
      ];

      const afterNonPlan = evaluateWeeklyProgression(
        saved.plan_id,
        nonPlanLogs,
        { db }
      );
      expect(afterNonPlan).toMatchObject({
        previousWeek: 1,
        currentWeek: 1,
        completedInWeek: 0,
        advanced: false,
        planCompleted: false,
      });

      // 2 abgeschlossene Plan-Sessions -> bleibt in Woche 1
      const twoPlanLogs: SessionLogLike[] = [
        {
          session_id: buildPlanSessionId(saved.plan_id, "w1_s1_d1"),
          mode: "plan",
          completed_at: "2026-12-11T09:00:00.000Z",
        },
        {
          session_id: "w1_s2_d3",
          mode: "plan",
          completed_at: "2026-12-12T09:00:00.000Z",
        },
      ];

      const afterTwo = evaluateWeeklyProgression(saved.plan_id, twoPlanLogs, {
        db,
      });
      expect(afterTwo).toMatchObject({
        previousWeek: 1,
        currentWeek: 1,
        completedInWeek: 2,
        advanced: false,
      });
      expect(getActiveUserPlan(db)?.current_week).toBe(1);

      // 3. Plan-Session abgeschlossen -> stuft automatisch auf Woche 2 hoch!
      const threePlanLogs: SessionLogLike[] = [
        ...twoPlanLogs,
        {
          session_id: buildPlanSessionId(saved.plan_id, "w1_s3_d5"),
          mode: "plan",
          completed_at: "2026-12-13T09:00:00.000Z",
        },
      ];

      const afterThree = evaluateWeeklyProgression(
        saved.plan_id,
        threePlanLogs,
        { db }
      );
      expect(afterThree).toMatchObject({
        previousWeek: 1,
        currentWeek: 2,
        completedInWeek: 3,
        weeklyTarget: 3,
        advanced: true,
        planCompleted: false,
      });
      expect(getActiveUserPlan(db)?.current_week).toBe(2);

      // Erneuter Aufruf mit denselben Woche-1-Logs darf Woche 2 NICHT erneut hochstufen
      const recheckWeek2 = evaluateWeeklyProgression(
        saved.plan_id,
        threePlanLogs,
        { db }
      );
      expect(recheckWeek2).toMatchObject({
        previousWeek: 2,
        currentWeek: 2,
        completedInWeek: 0,
        advanced: false,
      });
    });

    it("stops cleanly at total_weeks (week 4) and ignores logs from before plan creation", () => {
      const saved = saveUserPlan(
        db,
        createSamplePlan({
          current_week: 4,
          created_at: "2026-12-11T12:00:00.000Z",
        })
      );

      // Logs aus der Zeit VOR Erstellung des Plans zählen nicht
      const oldLogs: SessionLogLike[] = [
        {
          session_id: "w4_s1_d1",
          mode: "plan",
          completed_at: "2026-12-10T09:00:00.000Z",
        },
        {
          session_id: "w4_s2_d3",
          mode: "plan",
          completed_at: "2026-12-10T10:00:00.000Z",
        },
        {
          session_id: "w4_s3_d5",
          mode: "plan",
          completed_at: "2026-12-10T11:00:00.000Z",
        },
      ];

      const withOldLogs = evaluateWeeklyProgressionForPlan(saved, oldLogs);
      expect(withOldLogs.completedInWeek).toBe(0);
      expect(withOldLogs.planCompleted).toBe(false);

      // 3 gültige Logs in Woche 4 -> bleibt bei Woche 4 (total_weeks) und meldet planCompleted: true
      const week4Logs: SessionLogLike[] = [
        {
          session_id: "w4_s1_d1",
          mode: "plan",
          completed_at: "2026-12-12T09:00:00.000Z",
        },
        {
          session_id: "w4_s2_d3",
          mode: "plan",
          completed_at: "2026-12-13T09:00:00.000Z",
        },
        {
          session_id: "w4_s3_d5",
          mode: "plan",
          completed_at: "2026-12-14T09:00:00.000Z",
        },
      ];

      const finalResult = evaluateWeeklyProgression(saved.plan_id, week4Logs, {
        db,
      });
      expect(finalResult).toMatchObject({
        previousWeek: 4,
        currentWeek: 4,
        totalWeeks: 4,
        completedInWeek: 3,
        advanced: false,
        planCompleted: true,
      });
      expect(getActiveUserPlan(db)?.current_week).toBe(4);
    });
  });

  describe("Player-Hook & Session-Loader Integration", () => {
    it("automatically advances current_week when completing the 3rd plan session via useSessionPlayer", async () => {
      const saved = saveUserPlan(db, createSamplePlan());

      // 2 abgeschlossene Sessions bereits in session_logs eintragen
      const nowBase = Date.parse("2026-12-11T10:00:00.000Z");
      const { result } = await renderHook(() =>
        useSessionPlayer({
          db,
          now: () => nowBase,
          autoLoadPersistedState: false,
        })
      );

      for (const sid of ["w1_s1_d1", "w1_s2_d3", "w1_s3_d5"]) {
        const planSession = saved.plan.weeks[0].sessions.find(
          (s) => s.session_id === sid
        )!;
        const definition = buildPlanSessionDefinition(db, saved, 1, planSession);
        expect(definition).not.toBeNull();

        await act(async () => {
          result.current.loadSession({
            ...definition!,
            blocks: [definition!.blocks[0]],
          });
        });
        await act(async () => {
          result.current.start();
        });
        await act(async () => {
          result.current.skipBlock();
        });
      }

      // Nach der 3. abgeschlossenen Plan-Session steht der Plan automatisch auf Woche 2
      expect(getActiveUserPlan(db)?.current_week).toBe(2);
      expect(result.current.lastProgressionResult).toMatchObject({
        previousWeek: 1,
        currentWeek: 2,
        advanced: true,
      });
    });

    it("resolves paused plan sessions from user_plans via resolveSessionById and tracks next session", () => {
      const saved = saveUserPlan(db, createSamplePlan());
      const compositeId = buildPlanSessionId(saved.plan_id, "w1_s2_d3");

      const resolved = resolveSessionById(db, compositeId, "plan");
      expect(resolved).not.toBeNull();
      expect(resolved?.mode).toBe("plan");
      expect(resolved?.sessionId).toBe(compositeId);
      expect(resolved?.title).toBe("W1 · Einheit 2");

      const summaryBefore = getPlanProgressSummary(saved, []);
      expect(summaryBefore.nextSession.session_id).toBe("w1_s1_d1");

      const nextAfterFirst = getNextPlanSessionDefinition(db, saved, [
        {
          session_id: buildPlanSessionId(saved.plan_id, "w1_s1_d1"),
          mode: "plan",
          completed_at: "2026-12-11T09:00:00.000Z",
        },
      ]);
      expect(nextAfterFirst?.planSession.session_id).toBe("w1_s2_d3");
      expect(nextAfterFirst?.sessionDefinition.mode).toBe("plan");
    });
  });
});
