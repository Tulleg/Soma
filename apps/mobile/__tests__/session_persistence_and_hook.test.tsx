import { act, renderHook } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import { CREATE_TABLES_SQL, schema, type AppDatabase } from "@/db";
import {
  clearActiveSessionState,
  getActiveSessionState,
  getSessionLogs,
  mapPlayerStatusToPersistedStatus,
  recordCompletedSession,
  saveActiveSessionState,
  type SessionDefinition,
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

const SAMPLE_SESSION: SessionDefinition = {
  sessionId: "plan_w1_session_a",
  mode: "plan",
  title: "Morgen-Routine",
  transitionDurationSeconds: 2,
  blocks: [
    {
      blockId: "block_0",
      exerciseId: "pranayama_nadi_shodhana",
      nameDe: "Wechselatmung",
      durationSeconds: 5,
      breathRatio: "4-0-8",
      anatomicalCues: ["Aufrecht sitzen."],
    },
    {
      blockId: "block_1",
      exerciseId: "asana_balasana",
      nameDe: "Kindeshaltung",
      durationSeconds: 4,
      breathRatio: null,
      anatomicalCues: ["Rücken lang und entspannt ablegen."],
    },
  ],
};

describe("SQLite Session Persistence & useSessionPlayer Hook (P1.3)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    jest.useFakeTimers();
    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
  });

  afterEach(() => {
    jest.useRealTimers();
    sqlite.close();
  });

  describe("sessionPersistence (SQLite)", () => {
    it("saves, reads, replaces, and clears active_session_state (including remaining_seconds === 0)", () => {
      expect(getActiveSessionState(db)).toBeNull();

      const saved = saveActiveSessionState(db, {
        session_id: "sess_1",
        mode: "single_exercise",
        status: "paused",
        current_block_index: 0,
        remaining_seconds: 42,
        updated_at: "2026-12-11T09:00:00.000Z",
      });

      expect(getActiveSessionState(db)).toEqual(saved);

      // Replacing with a new session keeps only one active row
      const replaced = saveActiveSessionState(db, {
        session_id: "sess_2",
        mode: "free_timer",
        status: "paused",
        current_block_index: 0,
        remaining_seconds: 0,
        updated_at: "2026-12-11T09:05:00.000Z",
      });
      expect(getActiveSessionState(db)).toEqual(replaced);

      clearActiveSessionState(db);
      expect(getActiveSessionState(db)).toBeNull();
    });

    it("maps in-memory 'transition' status to DATA_CONTRACT-compliant 'running'", () => {
      expect(mapPlayerStatusToPersistedStatus("transition")).toBe("running");
      expect(mapPlayerStatusToPersistedStatus("paused")).toBe("paused");
      expect(mapPlayerStatusToPersistedStatus("completed")).toBe("completed");
    });

    it("rejects invalid payloads via Zod before writing to SQLite", () => {
      expect(() =>
        saveActiveSessionState(db, {
          session_id: "sess_bad",
          mode: "invalid_mode" as never,
          status: "paused",
          current_block_index: 0,
          remaining_seconds: 10,
        })
      ).toThrow();

      expect(() =>
        saveActiveSessionState(db, {
          session_id: "sess_bad_neg",
          mode: "plan",
          status: "paused",
          current_block_index: 0,
          remaining_seconds: -5,
        })
      ).toThrow();

      expect(getActiveSessionState(db)).toBeNull();
    });

    it("atomically writes session_logs and clears active_session_state on completion", () => {
      saveActiveSessionState(db, {
        session_id: "plan_w1_session_a",
        mode: "plan",
        status: "paused",
        current_block_index: 1,
        remaining_seconds: 3,
      });

      const log = recordCompletedSession(db, {
        session_id: "plan_w1_session_a",
        mode: "plan",
        completed_at: "2026-12-11T09:10:00.000Z",
        actual_duration_seconds: 9,
      });

      expect(log.session_id).toBe("plan_w1_session_a");
      expect(log.mode).toBe("plan");
      expect(log.actual_duration_seconds).toBe(9);
      expect(getActiveSessionState(db)).toBeNull();

      const logs = getSessionLogs(db);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toEqual(log);
    });
  });

  describe("useSessionPlayer Hook", () => {
    it("persists paused state to SQLite and restores exact seconds on fresh hook mount", async () => {
      let currentTimeMs = Date.parse("2026-12-11T09:00:00.000Z");
      const virtualNow = () => currentTimeMs;

      const advanceClock = async (ms: number) => {
        currentTimeMs += ms;
        await act(async () => {
          jest.advanceTimersByTime(ms);
        });
      };

      const { result, unmount } = await renderHook(() =>
        useSessionPlayer({ db, now: virtualNow, tickIntervalMs: 250 })
      );

      await act(async () => {
        result.current.loadSession(SAMPLE_SESSION);
      });
      await act(async () => {
        result.current.start();
      });

      // Run for 3 seconds (5s -> 2s remaining in block 0)
      await advanceClock(3000);
      expect(result.current.state.status).toBe("running");
      expect(result.current.state.currentBlockIndex).toBe(0);
      expect(result.current.state.remainingSeconds).toBe(2);

      // Pause and verify SQLite row
      await act(async () => {
        result.current.pause();
      });

      const savedRow = getActiveSessionState(db);
      expect(savedRow).not.toBeNull();
      expect(savedRow?.session_id).toBe("plan_w1_session_a");
      expect(savedRow?.mode).toBe("plan");
      expect(savedRow?.status).toBe("paused");
      expect(savedRow?.current_block_index).toBe(0);
      expect(savedRow?.remaining_seconds).toBe(2);

      // Simulate app restart (unmount & mount new hook instance)
      await unmount();

      const { result: restoredResult } = await renderHook(() =>
        useSessionPlayer({ db, now: virtualNow, tickIntervalMs: 250 })
      );

      // Hook automatically discovered the paused session on mount
      expect(restoredResult.current.persistedSession).toEqual(savedRow);

      let didRestore = false;
      await act(async () => {
        didRestore = restoredResult.current.restoreSession(SAMPLE_SESSION);
      });
      expect(didRestore).toBe(true);
      expect(restoredResult.current.state.status).toBe("paused");
      expect(restoredResult.current.state.currentBlockIndex).toBe(0);
      expect(restoredResult.current.state.remainingSeconds).toBe(2);

      // Resume -> finish block 0 (2s) + transition (2s) + block 1 (4s) = 8s
      await act(async () => {
        restoredResult.current.resume();
      });
      await advanceClock(2000);
      expect(restoredResult.current.state.status).toBe("transition");
      expect(restoredResult.current.state.currentBlockIndex).toBe(1);

      // Block change was persisted to SQLite
      const afterBlockChange = getActiveSessionState(db);
      expect(afterBlockChange?.current_block_index).toBe(1);
      expect(afterBlockChange?.status).toBe("running");

      // Finish transition (2s) + block 1 (4s)
      await advanceClock(6000);
      expect(restoredResult.current.state.status).toBe("completed");
      expect(restoredResult.current.state.actualDurationSeconds).toBe(9);

      // active_session_state cleaned up & session_logs written automatically
      expect(getActiveSessionState(db)).toBeNull();
      expect(restoredResult.current.persistedSession).toBeNull();

      const logs = getSessionLogs(db);
      expect(logs).toHaveLength(1);
      expect(logs[0].session_id).toBe("plan_w1_session_a");
      expect(logs[0].mode).toBe("plan");
      expect(logs[0].actual_duration_seconds).toBe(9);
    });

    it("is drift-resistant when wall-clock time jumps ahead of interval ticks", async () => {
      let currentTimeMs = Date.parse("2026-12-11T10:00:00.000Z");
      const virtualNow = () => currentTimeMs;

      const { result } = await renderHook(() =>
        useSessionPlayer({ db, now: virtualNow, tickIntervalMs: 250 })
      );

      await act(async () => {
        result.current.loadSession(SAMPLE_SESSION);
      });
      await act(async () => {
        result.current.start();
      });

      // Simulate JS event loop stall / backgrounding: 3400ms wall time passes,
      // but only one 250ms interval callback fires!
      currentTimeMs += 3400;
      await act(async () => {
        jest.advanceTimersByTime(250);
      });

      expect(result.current.state.remainingSeconds).toBe(2); // 5 - 3 = 2
      expect(result.current.state.actualDurationSeconds).toBe(3);

      // Only 600ms more needed (not 1000ms!) to hit the 4th second -> zero drift!
      currentTimeMs += 600;
      await act(async () => {
        jest.advanceTimersByTime(250);
      });
      expect(result.current.state.remainingSeconds).toBe(1);
      expect(result.current.state.actualDurationSeconds).toBe(4);
    });

    it("clears active_session_state on ABORT without creating a session_logs entry", async () => {
      const currentTimeMs = Date.parse("2026-12-11T11:00:00.000Z");
      const { result } = await renderHook(() =>
        useSessionPlayer({ db, now: () => currentTimeMs, tickIntervalMs: 250 })
      );

      await act(async () => {
        result.current.loadSession(SAMPLE_SESSION);
      });
      await act(async () => {
        result.current.start();
      });
      await act(async () => {
        result.current.pause();
      });
      expect(getActiveSessionState(db)).not.toBeNull();

      await act(async () => {
        result.current.abort();
      });

      expect(result.current.state.status).toBe("idle");
      expect(getActiveSessionState(db)).toBeNull();
      expect(getSessionLogs(db)).toHaveLength(0);
    });

    it("completes and logs cleanly when resuming a persisted session at remaining_seconds === 0 on the last block", async () => {
      saveActiveSessionState(db, {
        session_id: "plan_w1_session_a",
        mode: "plan",
        status: "paused",
        current_block_index: 1,
        remaining_seconds: 0,
        updated_at: "2026-12-11T12:00:00.000Z",
      });

      const { result } = await renderHook(() =>
        useSessionPlayer({
          db,
          now: () => Date.parse("2026-12-11T12:01:00.000Z"),
        })
      );

      expect(result.current.persistedSession?.remaining_seconds).toBe(0);

      await act(async () => {
        result.current.restoreSession(SAMPLE_SESSION);
      });
      expect(result.current.state.status).toBe("paused");
      expect(result.current.state.remainingSeconds).toBe(0);

      await act(async () => {
        result.current.resume();
      });

      expect(result.current.state.status).toBe("completed");
      expect(getActiveSessionState(db)).toBeNull();
      const logs = getSessionLogs(db);
      expect(logs).toHaveLength(1);
      expect(logs[0].actual_duration_seconds).toBe(9);
    });
  });
});
