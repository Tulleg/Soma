import {
  INITIAL_SESSION_STATE,
  MIN_BLOCK_REMAINING_SECONDS,
  createFreeTimerSession,
  getCurrentBlock,
  getCurrentBreathPattern,
  getCurrentBreathPhase,
  sessionReducer,
  type SessionAction,
  type SessionDefinition,
  type SessionState,
} from "@/engine/sessionMachine";

function dispatchAll(
  initial: SessionState,
  actions: SessionAction[]
): SessionState {
  return actions.reduce(sessionReducer, initial);
}

const TWO_BLOCK_PLAN_SESSION: SessionDefinition = {
  sessionId: "plan_w1_d1",
  mode: "plan",
  title: "Woche 1 — Vagus & Hüfte",
  transitionDurationSeconds: 3,
  blocks: [
    {
      blockId: "b0",
      exerciseId: "pranayama_nadi_shodhana",
      nameDe: "Wechselatmung",
      durationSeconds: 4,
      breathRatio: "4-0-8",
      anatomicalCues: ["Aufrecht sitzen, Schultern entspannt."],
      audioAssetKey: "pranayama_nadi_shodhana",
    },
    {
      blockId: "b1",
      exerciseId: "asana_malasana",
      nameDe: "Tiefe Hocke",
      durationSeconds: 3,
      breathRatio: null,
      anatomicalCues: ["Fersen geerdet, Brustbein aufrichten."],
      audioAssetKey: "asana_malasana",
    },
  ],
};

describe("sessionMachine deterministic reducer (P1.3)", () => {
  it("runs a complete 2-block session happy path through transition to completed", () => {
    let state = sessionReducer(INITIAL_SESSION_STATE, {
      type: "LOAD_SESSION",
      session: TWO_BLOCK_PLAN_SESSION,
    });

    expect(state.status).toBe("idle");
    expect(state.mode).toBe("plan");
    expect(state.currentBlockIndex).toBe(0);
    expect(state.remainingSeconds).toBe(4);
    expect(getCurrentBlock(state)?.exerciseId).toBe("pranayama_nadi_shodhana");
    expect(getCurrentBreathPhase(state)).toBeNull(); // idle

    state = sessionReducer(state, { type: "START" });
    expect(state.status).toBe("running");
    expect(getCurrentBreathPhase(state)?.phase).toBe("inhale");

    // 3 ticks into block 0 -> 1s remaining
    state = dispatchAll(state, [
      { type: "TICK" },
      { type: "TICK" },
      { type: "TICK" },
    ]);
    expect(state.status).toBe("running");
    expect(state.currentBlockIndex).toBe(0);
    expect(state.remainingSeconds).toBe(1);
    expect(state.blockElapsedSeconds).toBe(3);
    expect(state.actualDurationSeconds).toBe(3);

    // 4th tick finishes block 0 -> enters transition to block 1
    state = sessionReducer(state, { type: "TICK" });
    expect(state.status).toBe("transition");
    expect(state.currentBlockIndex).toBe(1);
    expect(state.remainingSeconds).toBe(3); // full duration of block 1 ready
    expect(state.transitionRemainingSeconds).toBe(3);
    expect(state.actualDurationSeconds).toBe(4);
    expect(getCurrentBlock(state)?.exerciseId).toBe("asana_malasana");
    expect(getCurrentBreathPhase(state)).toBeNull(); // during transition

    // 2 ticks in transition -> still transition with 1s left
    state = dispatchAll(state, [{ type: "TICK" }, { type: "TICK" }]);
    expect(state.status).toBe("transition");
    expect(state.transitionRemainingSeconds).toBe(1);
    expect(state.actualDurationSeconds).toBe(4); // transition not counted as exercise time

    // 3rd transition tick -> enters running on block 1
    state = sessionReducer(state, { type: "TICK" });
    expect(state.status).toBe("running");
    expect(state.currentBlockIndex).toBe(1);
    expect(state.remainingSeconds).toBe(3);
    expect(state.transitionRemainingSeconds).toBe(0);
    expect(getCurrentBreathPattern(state)).toBeNull(); // breathRatio === null

    // 3 ticks finish block 1 -> completed
    state = dispatchAll(state, [
      { type: "TICK" },
      { type: "TICK" },
      { type: "TICK" },
    ]);
    expect(state.status).toBe("completed");
    expect(state.currentBlockIndex).toBe(1);
    expect(state.remainingSeconds).toBe(0);
    expect(state.actualDurationSeconds).toBe(7);

    // Further ticks after completion are no-ops
    const afterExtraTick = sessionReducer(state, { type: "TICK" });
    expect(afterExtraTick).toEqual(state);
  });

  it("supports all 3 DATA_CONTRACT modes: plan, single_exercise, and free_timer", () => {
    // 1. single_exercise
    const singleSession: SessionDefinition = {
      sessionId: "single_001",
      mode: "single_exercise",
      blocks: [
        {
          blockId: "s0",
          exerciseId: "bandha_mula_bandha",
          nameDe: "Beckenboden-Aktivierung",
          durationSeconds: 10,
          breathRatio: "4-4-4-4",
          anatomicalCues: ["Beckenboden sanft nach innen oben ziehen."],
        },
      ],
    };

    let singleState = dispatchAll(INITIAL_SESSION_STATE, [
      { type: "LOAD_SESSION", session: singleSession },
      { type: "START" },
      { type: "TICK", seconds: 10 },
    ]);
    expect(singleState.mode).toBe("single_exercise");
    expect(singleState.status).toBe("completed");
    expect(singleState.actualDurationSeconds).toBe(10);

    // 2. free_timer (rounds)
    const roundsTimer = createFreeTimerSession({
      sessionId: "timer_rounds_1",
      label: "Box-Breathing",
      inhaleSec: 4,
      holdInSec: 4,
      exhaleSec: 4,
      holdOutSec: 4,
      targetType: "rounds",
      targetValue: 3, // 3 * 16s = 48s
    });
    expect(roundsTimer.mode).toBe("free_timer");
    expect(roundsTimer.blocks[0].durationSeconds).toBe(48);
    expect(roundsTimer.blocks[0].breathRatio).toBe("4-4-4-4");

    // 3. free_timer (minutes)
    const minutesTimer = createFreeTimerSession({
      sessionId: "timer_min_1",
      label: "Vagus-Reset",
      inhaleSec: 4,
      holdInSec: 0,
      exhaleSec: 8,
      holdOutSec: 0,
      targetType: "minutes",
      targetValue: 5, // 300s
    });
    expect(minutesTimer.mode).toBe("free_timer");
    expect(minutesTimer.blocks[0].durationSeconds).toBe(300);
    expect(minutesTimer.blocks[0].breathRatio).toBe("4-0-8");

    const timerState = dispatchAll(INITIAL_SESSION_STATE, [
      { type: "LOAD_SESSION", session: minutesTimer },
      { type: "START" },
      { type: "TICK", seconds: 4 },
    ]);
    expect(timerState.remainingSeconds).toBe(296);
    expect(getCurrentBreathPhase(timerState)?.phase).toBe("exhale");
  });

  it("preserves exact remaining seconds across PAUSE and RESUME (both running and transition)", () => {
    let state = dispatchAll(INITIAL_SESSION_STATE, [
      { type: "LOAD_SESSION", session: TWO_BLOCK_PLAN_SESSION },
      { type: "START" },
      { type: "TICK", seconds: 2 },
      { type: "PAUSE" },
    ]);

    expect(state.status).toBe("paused");
    expect(state.remainingSeconds).toBe(2);
    expect(state.blockElapsedSeconds).toBe(2);

    // Ticks while paused are ignored
    state = sessionReducer(state, { type: "TICK", seconds: 10 });
    expect(state.status).toBe("paused");
    expect(state.remainingSeconds).toBe(2);
    expect(state.actualDurationSeconds).toBe(2);

    // Resume continues at exact second
    state = sessionReducer(state, { type: "RESUME" });
    expect(state.status).toBe("running");
    expect(state.remainingSeconds).toBe(2);

    // Finish block 0 -> transition -> pause during transition -> resume transition
    state = dispatchAll(state, [
      { type: "TICK", seconds: 2 },
      { type: "TICK", seconds: 1 }, // transitionRemainingSeconds = 2
      { type: "PAUSE" },
    ]);
    expect(state.status).toBe("paused");
    expect(state.pausedFromStatus).toBe("transition");
    expect(state.transitionRemainingSeconds).toBe(2);

    state = sessionReducer(state, { type: "RESUME" });
    expect(state.status).toBe("transition");
    expect(state.transitionRemainingSeconds).toBe(2);
  });

  it("clamps ADJUST_DURATION safely above 0 seconds and updates block duration cleanly", () => {
    let state = dispatchAll(INITIAL_SESSION_STATE, [
      { type: "LOAD_SESSION", session: TWO_BLOCK_PLAN_SESSION },
      { type: "START" },
      { type: "TICK", seconds: 1 }, // remaining = 3, elapsed = 1
    ]);

    // +30s
    state = sessionReducer(state, {
      type: "ADJUST_DURATION",
      deltaSeconds: 30,
    });
    expect(state.remainingSeconds).toBe(33);
    expect(state.currentBlockDurationSeconds).toBe(34);

    // -100s would go deeply negative -> clamped to MIN_BLOCK_REMAINING_SECONDS (> 0)
    state = sessionReducer(state, {
      type: "ADJUST_DURATION",
      deltaSeconds: -100,
    });
    expect(state.remainingSeconds).toBe(MIN_BLOCK_REMAINING_SECONDS);
    expect(state.remainingSeconds).toBeGreaterThan(0);
    expect(state.currentBlockDurationSeconds).toBe(
      state.blockElapsedSeconds + state.remainingSeconds
    );

    // ADJUST_DURATION also works while paused
    state = sessionReducer(state, { type: "PAUSE" });
    state = sessionReducer(state, {
      type: "ADJUST_DURATION",
      deltaSeconds: 15,
    });
    expect(state.remainingSeconds).toBe(MIN_BLOCK_REMAINING_SECONDS + 15);

    // No-op in idle / completed
    const idleAdjusted = sessionReducer(INITIAL_SESSION_STATE, {
      type: "ADJUST_DURATION",
      deltaSeconds: 30,
    });
    expect(idleAdjusted).toEqual(INITIAL_SESSION_STATE);
  });

  it("handles SKIP_BLOCK mid-session and completes cleanly on the last block", () => {
    let state = dispatchAll(INITIAL_SESSION_STATE, [
      { type: "LOAD_SESSION", session: TWO_BLOCK_PLAN_SESSION },
      { type: "START" },
      { type: "TICK", seconds: 1 },
      { type: "SKIP_BLOCK" },
    ]);

    expect(state.status).toBe("running");
    expect(state.currentBlockIndex).toBe(1);
    expect(state.remainingSeconds).toBe(3);
    expect(state.blockElapsedSeconds).toBe(0);
    expect(state.actualDurationSeconds).toBe(1);

    // Skip on last block -> completed cleanly
    state = sessionReducer(state, { type: "SKIP_BLOCK" });
    expect(state.status).toBe("completed");
    expect(state.remainingSeconds).toBe(0);
    expect(state.currentBlockIndex).toBe(1);
    expect(state.actualDurationSeconds).toBe(1);
  });

  it("preserves paused status when SKIP_BLOCK is called while paused on non-last block", () => {
    const state = dispatchAll(INITIAL_SESSION_STATE, [
      { type: "LOAD_SESSION", session: TWO_BLOCK_PLAN_SESSION },
      { type: "START" },
      { type: "PAUSE" },
      { type: "SKIP_BLOCK" },
    ]);

    expect(state.status).toBe("paused");
    expect(state.currentBlockIndex).toBe(1);
    expect(state.remainingSeconds).toBe(3);
  });

  it("handles ABORT by resetting cleanly to INITIAL_SESSION_STATE", () => {
    const state = dispatchAll(INITIAL_SESSION_STATE, [
      { type: "LOAD_SESSION", session: TWO_BLOCK_PLAN_SESSION },
      { type: "START" },
      { type: "TICK", seconds: 2 },
      { type: "ABORT" },
    ]);

    expect(state).toEqual(INITIAL_SESSION_STATE);
  });

  it("handles RESTORE_STATE and edge case RESUME at remaining_seconds === 0", () => {
    // Edge case 1: Paused at remaining_seconds === 0 on block 0 (non-last)
    let state = sessionReducer(INITIAL_SESSION_STATE, {
      type: "RESTORE_STATE",
      session: TWO_BLOCK_PLAN_SESSION,
      snapshot: {
        session_id: "plan_w1_d1",
        mode: "plan",
        status: "paused",
        current_block_index: 0,
        remaining_seconds: 0,
        updated_at: "2026-12-11T09:00:00.000Z",
      },
    });

    expect(state.status).toBe("paused");
    expect(state.currentBlockIndex).toBe(0);
    expect(state.remainingSeconds).toBe(0);
    expect(state.actualDurationSeconds).toBe(4);

    // Resuming at 0 seconds on non-last block advances cleanly into transition for block 1
    state = sessionReducer(state, { type: "RESUME" });
    expect(state.status).toBe("transition");
    expect(state.currentBlockIndex).toBe(1);
    expect(state.remainingSeconds).toBe(3);
    expect(state.transitionRemainingSeconds).toBe(3);

    // Edge case 2: Paused at remaining_seconds === 0 on LAST block -> RESUME completes cleanly
    let lastZeroState = sessionReducer(INITIAL_SESSION_STATE, {
      type: "RESTORE_STATE",
      session: TWO_BLOCK_PLAN_SESSION,
      snapshot: {
        session_id: "plan_w1_d1",
        mode: "plan",
        status: "paused",
        current_block_index: 1,
        remaining_seconds: 0,
        updated_at: "2026-12-11T09:05:00.000Z",
      },
    });
    expect(lastZeroState.status).toBe("paused");
    expect(lastZeroState.remainingSeconds).toBe(0);

    lastZeroState = sessionReducer(lastZeroState, { type: "RESUME" });
    expect(lastZeroState.status).toBe("completed");
    expect(lastZeroState.remainingSeconds).toBe(0);
    expect(lastZeroState.actualDurationSeconds).toBe(7);

    // Edge case 3: Interrupted "running" snapshot restores safely as "paused"
    const interrupted = sessionReducer(INITIAL_SESSION_STATE, {
      type: "RESTORE_STATE",
      session: TWO_BLOCK_PLAN_SESSION,
      snapshot: {
        session_id: "plan_w1_d1",
        mode: "plan",
        status: "running",
        current_block_index: 1,
        remaining_seconds: 2,
      },
    });
    expect(interrupted.status).toBe("paused");
    expect(interrupted.currentBlockIndex).toBe(1);
    expect(interrupted.remainingSeconds).toBe(2);
    expect(interrupted.blockElapsedSeconds).toBe(1);
    expect(interrupted.actualDurationSeconds).toBe(5); // 4s from block 0 + 1s from block 1
  });

  it("handles empty blocks safely without crashing", () => {
    const emptySession: SessionDefinition = {
      sessionId: "empty_1",
      mode: "plan",
      blocks: [],
    };

    const loaded = sessionReducer(INITIAL_SESSION_STATE, {
      type: "LOAD_SESSION",
      session: emptySession,
    });
    expect(loaded).toEqual(INITIAL_SESSION_STATE);

    const started = sessionReducer(loaded, { type: "START" });
    expect(started.status).toBe("idle");
  });
});
