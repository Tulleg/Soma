import { fireEvent, render } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import React from "react";

import HeuteScreen from "@/app/(tabs)/index";
import ProfileScreen from "@/app/(tabs)/profile";
import PlayerScreen from "@/app/player";
import {
  CREATE_TABLES_SQL,
  getAllExercises,
  saveUserProfile,
  schema,
  seedDatabase,
  type AppDatabase,
} from "@/db";
import {
  MAX_LOW_TIME_SECONDS,
  getPendingPlayerSession,
  getSessionLogs,
  recordCompletedSession,
  setPendingPlayerSession,
  updateSessionLogFeedback,
  type SessionDefinition,
} from "@/engine";
import { generateAndSavePlan } from "@/services/planApi";

const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
  }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: (callback: () => void) => {
    const ReactRef = require("react");
    ReactRef.useEffect(() => {
      callback();
    }, [callback]);
  },
}));

jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));

jest.mock("react-native-reanimated", () => {
  const ReactMock = require("react");
  const { View } = require("react-native");
  const AnimatedView = ReactMock.forwardRef(
    (
      props: { children?: React.ReactNode; [key: string]: unknown },
      ref: unknown
    ) => ReactMock.createElement(View, { ...props, ref }, props.children)
  );
  return {
    __esModule: true,
    default: {
      View: AnimatedView,
    },
    View: AnimatedView,
    Easing: {
      inOut: (fn: unknown) => fn,
      out: (fn: unknown) => fn,
      sin: (v: number) => v,
      quad: (v: number) => v,
    },
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (factory: () => Record<string, unknown>) => factory(),
    withTiming: (toValue: number) => toValue,
    cancelAnimation: jest.fn(),
  };
});

function createTestDatabase(): { sqlite: Database.Database; db: AppDatabase } {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  for (const sqlStatement of CREATE_TABLES_SQL) {
    sqlite.exec(sqlStatement);
  }
  const db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  seedDatabase(db);
  return { sqlite, db };
}

const SINGLE_BLOCK_TEST_SESSION: SessionDefinition = {
  sessionId: "plan_biofeedback_test",
  mode: "plan",
  title: "Nervensystem-Reset · 10 Min.",
  transitionDurationSeconds: 0,
  stressBefore: 4,
  blocks: [
    {
      blockId: "b0",
      exerciseId: "pranayama_bauchatmung",
      nameDe: "Ruhige Bauchatmung",
      durationSeconds: 60,
      breathRatio: "4-0-6",
      anatomicalCues: ["Bauchdecke entspannt heben und senken."],
    },
  ],
};

describe("Biofeedback Persistence, Tagesform-Check UI & Profil-Historie (P4.2 & P4.3)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    jest.clearAllMocks();
    setPendingPlayerSession(null);
    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
  });

  afterEach(() => {
    sqlite.close();
  });

  describe("SQLite Biofeedback Persistence (updateSessionLogFeedback)", () => {
    it("persists stress_before, stress_after, and hrv_note in session_logs and normalizes empty notes", () => {
      const createdLog = recordCompletedSession(db, {
        log_id: "log_bf_1",
        session_id: "plan_1__w1_s1",
        mode: "plan",
        completed_at: "2026-12-11T10:00:00.000Z",
        actual_duration_seconds: 600,
        stress_before: 4,
      });

      expect(createdLog.stress_before).toBe(4);
      expect(createdLog.stress_after).toBeNull();
      expect(createdLog.hrv_note).toBeNull();

      const updated = updateSessionLogFeedback(
        "log_bf_1",
        {
          stressAfter: 2,
          hrvNote: "  Garmin HRV 64 ms, Puls ruhig  ",
        },
        db
      );

      expect(updated).toEqual({
        log_id: "log_bf_1",
        session_id: "plan_1__w1_s1",
        mode: "plan",
        completed_at: "2026-12-11T10:00:00.000Z",
        actual_duration_seconds: 600,
        stress_before: 4,
        stress_after: 2,
        hrv_note: "Garmin HRV 64 ms, Puls ruhig",
      });

      const reloaded = getSessionLogs(db, 5);
      expect(reloaded).toHaveLength(1);
      expect(reloaded[0]).toEqual(updated);

      // Whitespace-only note clears cleanly to null
      const clearedNote = updateSessionLogFeedback(
        "log_bf_1",
        { hrvNote: "   " },
        db
      );
      expect(clearedNote?.hrv_note).toBeNull();
      expect(clearedNote?.stress_after).toBe(2);
    });

    it("returns null for unknown logId and rejects out-of-range stress ratings", () => {
      expect(
        updateSessionLogFeedback("nonexistent_log", { stressAfter: 3 }, db)
      ).toBeNull();

      recordCompletedSession(db, {
        log_id: "log_bf_validation",
        session_id: "timer_vagus",
        mode: "free_timer",
        completed_at: "2026-12-11T11:00:00.000Z",
        actual_duration_seconds: 300,
      });

      expect(() =>
        updateSessionLogFeedback(
          "log_bf_validation",
          { stressAfter: 6 },
          db
        )
      ).toThrow();
      expect(() =>
        updateSessionLogFeedback(
          "log_bf_validation",
          { stressBefore: 0 },
          db
        )
      ).toThrow();
    });
  });

  describe("HeuteScreen Tagesform-Check UI (P4.2)", () => {
    it("renders 3 mood chips, adapts Hero card for 'Stress hoch' & 'Wenig Zeit', respects contraindications, and passes stress_before to player", async () => {
      saveUserProfile(db, {
        goals: ["mobility", "stress_relief"],
        sessionMinutes: 20,
        level: 2,
        contraindications: ["bluthochdruck_unbehandelt"],
        disclaimerAcceptedAt: "2026-12-11T08:00:00.000Z",
      });

      await generateAndSavePlan(
        db,
        {
          goals: ["mobility", "stress_relief"],
          sessionMinutes: 20,
          level: 2,
          contraindications: ["bluthochdruck_unbehandelt"],
        },
        { forceOfflineFallback: true }
      );

      const view = await render(<HeuteScreen db={db} />);

      expect(view.getByTestId("heute-daily-mood-section")).toBeTruthy();
      expect(view.getByTestId("heute-mood-chip-normal")).toBeTruthy();
      expect(view.getByTestId("heute-mood-chip-high_stress")).toBeTruthy();
      expect(view.getByTestId("heute-mood-chip-low_time")).toBeTruthy();
      expect(view.queryByTestId("heute-adapted-summary")).toBeNull();

      // Switch to "Stress hoch" -> adapts Hero card + pre-selects stress_before = 4
      await fireEvent.press(view.getByTestId("heute-mood-chip-high_stress"));

      const stressSummary = view.getByTestId("heute-adapted-summary");
      expect(stressSummary.props.children).toMatch(
        /^Angepasst: \d+ Min\. · Fokus Nervensystem-Reset$/
      );
      expect(
        view.getByTestId("heute-stress-before-4").props.accessibilityState
      ).toEqual({ selected: true });

      // Start session -> adapted session is queued with stressBefore = 4 and zero contraindicated exercises
      await fireEvent.press(
        view.getByRole("button", { name: "Einheit starten" })
      );
      const pendingStressSession = getPendingPlayerSession();
      expect(pendingStressSession).not.toBeNull();
      expect(pendingStressSession?.stressBefore).toBe(4);

      const exerciseMap = new Map(
        getAllExercises(db).map((ex) => [ex.exercise_id, ex])
      );
      for (const block of pendingStressSession!.blocks) {
        if (!block.exerciseId) continue;
        const ex = exerciseMap.get(block.exerciseId);
        expect(ex?.contraindications).not.toContain("bluthochdruck_unbehandelt");
      }

      // Switch to "Wenig Zeit" -> adapts Hero card to <= 10 Min. & overrides stress_before to 3
      setPendingPlayerSession(null);
      await fireEvent.press(view.getByTestId("heute-mood-chip-low_time"));
      expect(
        view.getByTestId("heute-adapted-summary").props.children
      ).toMatch(/^Angepasst: \d+ Min\. · Fokus Kompakte Kernroutine$/);

      await fireEvent.press(view.getByTestId("heute-stress-before-3"));
      await fireEvent.press(
        view.getByRole("button", { name: "Einheit starten" })
      );

      const pendingLowTime = getPendingPlayerSession();
      expect(pendingLowTime).not.toBeNull();
      expect(pendingLowTime?.stressBefore).toBe(3);
      const totalSeconds = pendingLowTime!.blocks.reduce(
        (sum, b) => sum + b.durationSeconds,
        0
      );
      expect(totalSeconds).toBeLessThanOrEqual(MAX_LOW_TIME_SECONDS);
    });
  });

  describe("PlayerScreen Completed Biofeedback Flow (P4.3)", () => {
    it("saves stress_after and hrv_note into SQLite on 'Speichern & fertig' and exits cleanly", async () => {
      const onExit = jest.fn();
      const view = await render(
        <PlayerScreen
          initialSession={SINGLE_BLOCK_TEST_SESSION}
          db={db}
          onExit={onExit}
        />
      );

      // Skip single block -> enters completed screen
      await fireEvent.press(
        view.getByRole("button", { name: "Übung überspringen" })
      );

      expect(view.getByTestId("completed-biofeedback-card")).toBeTruthy();
      expect(view.getByTestId("completed-stress-before-meta")).toBeTruthy();

      // Select stress_after = 2 and enter HRV note
      await fireEvent.press(view.getByTestId("biofeedback-stress-after-2"));
      await fireEvent.changeText(
        view.getByTestId("biofeedback-hrv-note-input"),
        "Garmin HRV 64 ms, Puls ruhig"
      );

      await fireEvent.press(
        view.getByRole("button", { name: "Speichern & fertig" })
      );

      expect(onExit).toHaveBeenCalledTimes(1);
      const logs = getSessionLogs(db);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        session_id: "plan_biofeedback_test",
        stress_before: 4,
        stress_after: 2,
        hrv_note: "Garmin HRV 64 ms, Puls ruhig",
      });
    });

    it("exits cleanly on 'Ohne Notiz beenden' without requiring any biofeedback input", async () => {
      const onExit = jest.fn();
      const view = await render(
        <PlayerScreen
          initialSession={{
            ...SINGLE_BLOCK_TEST_SESSION,
            stressBefore: null,
          }}
          db={db}
          onExit={onExit}
        />
      );

      await fireEvent.press(
        view.getByRole("button", { name: "Übung überspringen" })
      );

      await fireEvent.press(
        view.getByRole("button", { name: "Ohne Notiz beenden" })
      );

      expect(onExit).toHaveBeenCalledTimes(1);
      const logs = getSessionLogs(db);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        session_id: "plan_biofeedback_test",
        stress_before: null,
        stress_after: null,
        hrv_note: null,
      });
    });
  });

  describe("ProfileScreen Recent 5 Sessions List (P4.3)", () => {
    it("shows calm empty state when no session logs exist", async () => {
      const view = await render(<ProfileScreen db={db} />);
      expect(view.getByTestId("profile-recent-sessions-card")).toBeTruthy();
      expect(view.getByTestId("profile-recent-sessions-empty")).toBeTruthy();
    });

    it("renders strictly the latest 5 completed sessions with tabular-nums duration, stress delta, and HRV note", async () => {
      for (let i = 1; i <= 7; i += 1) {
        recordCompletedSession(db, {
          log_id: `log_recent_${i}`,
          session_id: `session_${i}`,
          mode: i % 3 === 0 ? "free_timer" : i % 2 === 0 ? "single_exercise" : "plan",
          completed_at: `2026-12-0${i}T09:00:00.000Z`,
          actual_duration_seconds: i * 120,
          stress_before: i === 7 ? 4 : null,
          stress_after: i === 7 ? 2 : null,
          hrv_note: i === 7 ? "Garmin HRV 68 ms, ruhiger Puls" : null,
        });
      }

      const view = await render(<ProfileScreen db={db} />);

      // Exactly 5 latest items shown (indices 0..4), 6th item absent
      expect(view.getByTestId("profile-session-log-0")).toBeTruthy();
      expect(view.getByTestId("profile-session-log-4")).toBeTruthy();
      expect(view.queryByTestId("profile-session-log-5")).toBeNull();

      // Latest log (#7: 840s = 14 Min., Stress 4 -> 2, HRV note) is first
      const firstDuration = view.getByTestId("profile-session-duration-0");
      expect(firstDuration.props.children).toBe("14 Min.");
      expect(firstDuration.props.style).toEqual(
        expect.objectContaining({ fontVariant: ["tabular-nums"] })
      );
      expect(view.getByTestId("profile-session-stress-0").props.children).toBe(
        "Stress 4 → 2"
      );
      expect(view.getByTestId("profile-session-hrv-0").props.children).toBe(
        "Garmin HRV 68 ms, ruhiger Puls"
      );
    });
  });
});
