import { act, fireEvent, render } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as KeepAwake from "expo-keep-awake";
import React from "react";

import HeuteScreen from "@/app/(tabs)/index";
import PlayerScreen, {
  PLAYER_KEEP_AWAKE_TAG,
  getBandhaPhaseHint,
} from "@/app/player";
import { BreathCircle } from "@/components/BreathCircle";
import { THEME_TOKENS } from "@/constants/theme";
import { CREATE_TABLES_SQL, schema, seedDatabase, type AppDatabase } from "@/db";
import {
  getActiveSessionState,
  getPendingPlayerSession,
  getSessionLogs,
  parseBreathRatio,
  saveActiveSessionState,
  setPendingPlayerSession,
  type SessionDefinition,
} from "@/engine";

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockRouteParams: Record<string, string | undefined> = {};

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
  }),
  useLocalSearchParams: () => mockRouteParams,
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
  return { sqlite, db };
}

const TEST_SESSION: SessionDefinition = {
  sessionId: "plan_test_session",
  mode: "plan",
  title: "Atemregulation & Mobilität",
  transitionDurationSeconds: 3,
  blocks: [
    {
      blockId: "block_0",
      exerciseId: "pranayama_nadi_shodhana",
      nameDe: "Wechselatmung",
      nameSanskrit: "Nadi Shodhana",
      durationSeconds: 45,
      breathRatio: "4-8-8",
      anatomicalCues: [
        "Aufrecht sitzen, Schultern entspannt nach hinten unten sinken lassen.",
        "Rechtes Nasenloch sanft schließen und langsam links einatmen.",
        "Dritter Hinweis darf nicht gleichzeitig eingeblendet werden.",
        "Vierter Hinweis ebenfalls ausgeblendet.",
      ],
    },
    {
      blockId: "block_1",
      exerciseId: "asana_balasana",
      nameDe: "Kindeshaltung",
      nameSanskrit: "Balasana",
      durationSeconds: 60,
      breathRatio: null,
      anatomicalCues: ["Becken Richtung Fersen sinken lassen."],
    },
  ],
};

describe("BreathCircle, PlayerScreen & Heute Integration (P1.4 & P1.5)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockRouteParams = {};
    setPendingPlayerSession(null);

    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
  });

  afterEach(() => {
    jest.useRealTimers();
    sqlite.close();
  });

  describe("BreathCircle (P1.4)", () => {
    it("renders Einatmen / Halten / Ausatmen / Pause with brand-primary and accent-warm colors and tabular-nums", async () => {
      const pattern = parseBreathRatio("4-4-4-4")!;

      const inhaleView = await render(
        <BreathCircle
          breathPattern={pattern}
          breathPhase={{
            phase: "inhale",
            phaseDurationSec: 4,
            phaseElapsedSec: 1,
            phaseRemainingSec: 3,
            phaseProgress: 0.25,
            cycleIndex: 0,
            cycleElapsedSec: 1,
          }}
          status="running"
          remainingSeconds={44}
        />
      );

      expect(inhaleView.getByTestId("breath-phase-label").props.children).toBe(
        "Einatmen"
      );
      expect(
        inhaleView.getByTestId("breath-phase-label").props.style.color
      ).toBe(THEME_TOKENS.light.brandPrimary);
      expect(
        inhaleView.getByTestId("breath-phase-countdown").props.children
      ).toBe(3);
      expect(
        inhaleView.getByTestId("breath-phase-countdown").props.style
      ).toEqual(expect.objectContaining({ fontVariant: ["tabular-nums"] }));
      expect(
        inhaleView.getByTestId("breath-block-remaining").props.style
      ).toEqual(expect.objectContaining({ fontVariant: ["tabular-nums"] }));
      await inhaleView.unmount();

      // Hold phase uses accent-warm token
      const holdView = await render(
        <BreathCircle
          breathPattern={pattern}
          breathPhase={{
            phase: "hold_in",
            phaseDurationSec: 4,
            phaseElapsedSec: 0,
            phaseRemainingSec: 4,
            phaseProgress: 0,
            cycleIndex: 0,
            cycleElapsedSec: 4,
          }}
          status="running"
          remainingSeconds={40}
        />
      );
      expect(holdView.getByTestId("breath-phase-label").props.children).toBe(
        "Halten"
      );
      expect(
        holdView.getByTestId("breath-phase-label").props.style.color
      ).toBe(THEME_TOKENS.light.accentWarm);
      await holdView.unmount();

      // Exhale & hold_out (Pause)
      const pausePhaseView = await render(
        <BreathCircle
          breathPattern={pattern}
          breathPhase={{
            phase: "hold_out",
            phaseDurationSec: 4,
            phaseElapsedSec: 0,
            phaseRemainingSec: 4,
            phaseProgress: 0,
            cycleIndex: 0,
            cycleElapsedSec: 12,
          }}
          status="running"
          remainingSeconds={32}
        />
      );
      expect(
        pausePhaseView.getByTestId("breath-phase-label").props.children
      ).toBe("Pause");
      expect(
        pausePhaseView.getByTestId("breath-phase-label").props.style.color
      ).toBe(THEME_TOKENS.light.accentWarm);
      await pausePhaseView.unmount();
    });

    it("renders calm steady timer state without breath ratio meta when breathPattern is null", async () => {
      const view = await render(
        <BreathCircle
          breathPattern={null}
          breathPhase={null}
          status="running"
          remainingSeconds={90}
          blockProgress={0.25}
        />
      );

      expect(view.getByTestId("breath-phase-label").props.children).toBe(
        "Ruhiges Halten"
      );
      expect(view.getByTestId("breath-block-remaining").props.children).toBe(
        "01:30"
      );
      expect(view.getByTestId("steady-progress-fill")).toBeTruthy();
      expect(view.queryByTestId("breath-ratio-meta")).toBeNull();
    });
  });

  describe("PlayerScreen Controls, Cues & Wake-Lock (P1.4 & P1.5)", () => {
    it("renders exercise name, at most 2 anatomical cues, >=72px play/pause button, and controls", async () => {
      const view = await render(
        <PlayerScreen initialSession={TEST_SESSION} db={db} />
      );

      expect(view.getByTestId("player-exercise-title").props.children).toBe(
        "Wechselatmung"
      );
      // Max 2 cues visible simultaneously (3rd & 4th hidden)
      expect(view.getByTestId("player-cue-0")).toBeTruthy();
      expect(view.getByTestId("player-cue-1")).toBeTruthy();
      expect(view.queryByTestId("player-cue-2")).toBeNull();

      // Central Pause/Play button meets >= 72x72px requirement
      const playPauseBtn = view.getByTestId("player-play-pause-button");
      expect(playPauseBtn.props.style.width).toBeGreaterThanOrEqual(72);
      expect(playPauseBtn.props.style.height).toBeGreaterThanOrEqual(72);

      // Wake-lock activated while running
      expect(KeepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith(
        PLAYER_KEEP_AWAKE_TAG
      );
    });

    it("handles Pause/Play, +30s/-30s duration adjustment, Skip, Completed screen, and Wake-Lock deactivation", async () => {
      const onExit = jest.fn();
      let nowMs = Date.parse("2026-12-11T09:30:00.000Z");

      const view = await render(
        <PlayerScreen
          initialSession={TEST_SESSION}
          db={db}
          now={() => nowMs}
          onExit={onExit}
        />
      );

      // Initial remaining: 45s -> +30s => 75s (01:15)
      await fireEvent.press(
        view.getByRole("button", { name: "Dauer plus 30 Sekunden" })
      );
      expect(view.getByText("Restzeit 01:15")).toBeTruthy();

      // Press -30s three times -> clamped safely above 0 (00:01)
      const minusBtn = view.getByRole("button", {
        name: "Dauer minus 30 Sekunden",
      });
      await fireEvent.press(minusBtn); // 45s
      await fireEvent.press(minusBtn); // 15s
      await fireEvent.press(minusBtn); // clamped to 1s
      expect(view.getByText("Restzeit 00:01")).toBeTruthy();

      // Pause -> deactivates wake-lock and persists exact paused state in SQLite
      await fireEvent.press(view.getByRole("button", { name: "Pausieren" }));
      expect(KeepAwake.deactivateKeepAwake).toHaveBeenCalledWith(
        PLAYER_KEEP_AWAKE_TAG
      );
      expect(getActiveSessionState(db)).toMatchObject({
        session_id: "plan_test_session",
        status: "paused",
        current_block_index: 0,
        remaining_seconds: 1,
      });

      // Resume -> re-activates wake-lock
      await fireEvent.press(view.getByRole("button", { name: "Fortsetzen" }));
      expect(KeepAwake.activateKeepAwakeAsync).toHaveBeenCalledTimes(2);

      // Advance 1000ms -> finishes block 0 -> enters transition to block 1
      nowMs += 1000;
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(view.getByTestId("player-exercise-title").props.children).toBe(
        "Kindeshaltung"
      );

      // Skip last block -> completed screen & session_logs written & wake-lock deactivated
      await fireEvent.press(
        view.getByRole("button", { name: "Übung überspringen" })
      );

      expect(view.getByText("Einheit abgeschlossen")).toBeTruthy();
      expect(view.getByTestId("completed-duration-summary")).toBeTruthy();
      expect(getActiveSessionState(db)).toBeNull();
      expect(getSessionLogs(db)).toHaveLength(1);
      expect(KeepAwake.deactivateKeepAwake).toHaveBeenCalledWith(
        PLAYER_KEEP_AWAKE_TAG
      );

      // Exit button returns to Heute without requiring biofeedback input
      await fireEvent.press(
        view.getByRole("button", { name: "Ohne Notiz beenden" })
      );
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it("shows abort safety confirmation in status-warning and cleans up on confirm", async () => {
      const onExit = jest.fn();
      const view = await render(
        <PlayerScreen
          initialSession={TEST_SESSION}
          db={db}
          onExit={onExit}
        />
      );

      await fireEvent.press(
        view.getByRole("button", { name: "Einheit abbrechen" })
      );
      expect(view.getByTestId("abort-confirmation-card")).toBeTruthy();
      expect(view.getByText("Einheit wirklich abbrechen?")).toBeTruthy();

      // Dismiss keeps session active
      await fireEvent.press(
        view.getByRole("button", { name: "Weitermachen" })
      );
      expect(view.queryByTestId("abort-confirmation-card")).toBeNull();
      expect(onExit).not.toHaveBeenCalled();

      // Open again and confirm abort
      await fireEvent.press(
        view.getByRole("button", { name: "Einheit abbrechen" })
      );
      await fireEvent.press(
        view.getByRole("button", { name: "Ja, abbrechen" })
      );

      expect(onExit).toHaveBeenCalledTimes(1);
      expect(getActiveSessionState(db)).toBeNull();
      expect(getSessionLogs(db)).toHaveLength(0);
    });
  });

  describe("HeuteScreen <-> Player SQLite Integration (P1.5)", () => {
    it("starts a seeded starter session when no paused session exists", async () => {
      seedDatabase(db);

      const view = await render(<HeuteScreen db={db} />);
      const startBtn = view.getByRole("button", { name: "Einheit starten" });
      await fireEvent.press(startBtn);

      expect(mockPush).toHaveBeenCalledWith("/player");
      const pending = getPendingPlayerSession();
      expect(pending).not.toBeNull();
      expect(pending?.mode).toBe("plan");
      expect(pending?.blocks.length).toBeGreaterThan(0);
    });

    it("shows 'Fortsetzen bei MM:SS' when a paused session exists and restores directly into paused state", async () => {
      seedDatabase(db);

      saveActiveSessionState(db, {
        session_id: "plan_test_session",
        mode: "plan",
        status: "paused",
        current_block_index: 1,
        remaining_seconds: 125,
        updated_at: "2026-12-11T09:15:00.000Z",
      });

      const heuteView = await render(<HeuteScreen db={db} />);
      const resumeBtn = heuteView.getByRole("button", {
        name: "Fortsetzen bei 02:05",
      });
      await fireEvent.press(resumeBtn);

      expect(mockPush).toHaveBeenCalledWith({
        pathname: "/player",
        params: {
          resume: "1",
          sessionId: "plan_test_session",
          mode: "plan",
        },
      });
      await heuteView.unmount();

      // Opening PlayerScreen in resume mode restores directly into paused state at 02:05
      const playerView = await render(
        <PlayerScreen
          initialSession={TEST_SESSION}
          initialResume
          db={db}
        />
      );

      expect(
        playerView.getByTestId("player-exercise-title").props.children
      ).toBe("Kindeshaltung");
      expect(
        playerView.getByTestId("breath-block-remaining").props.children
      ).toBe("02:05");
      expect(
        playerView.getByRole("button", { name: "Fortsetzen" })
      ).toBeTruthy();
      // Not yet running -> wake-lock stays inactive while paused
      expect(KeepAwake.activateKeepAwakeAsync).not.toHaveBeenCalled();
    });
  });

  describe("Bandha Phase Hints below BreathCircle", () => {
    it("maps inhale/exhale/hold phases cleanly for standard Kegel and Reverse Kegel exercises", () => {
      expect(getBandhaPhaseHint("inhale", "bandha_kegel_atem_kopplung")).toBe(
        "Lösen / Weiten"
      );
      expect(getBandhaPhaseHint("exhale", "bandha_kegel_atem_kopplung")).toBe(
        "Sanft anziehen"
      );
      expect(getBandhaPhaseHint("hold_in", "bandha_kegel_kraft_ausdauer")).toBe(
        "Weite ruhig halten"
      );
      expect(getBandhaPhaseHint("hold_out", "bandha_kegel_kraft_ausdauer")).toBe(
        "Kurz halten, ohne zu pressen"
      );

      expect(
        getBandhaPhaseHint("inhale", "bandha_reverse_kegel_entspannung")
      ).toBe("Lösen / Weiten");
      expect(
        getBandhaPhaseHint("exhale", "bandha_reverse_kegel_entspannung")
      ).toBe("Passiv zurückfedern");
    });

    it("shows 'Lösen / Weiten' on inhale and 'Sanft anziehen' on exhale for bandha exercises and hides the hint for non-bandha", async () => {
      let nowMs = Date.parse("2026-12-11T10:00:00.000Z");

      const bandhaSession: SessionDefinition = {
        sessionId: "single_bandha_kegel_atem_kopplung_2m",
        mode: "single_exercise",
        title: "Atem-Beckenboden-Kopplung",
        transitionDurationSeconds: 0,
        blocks: [
          {
            blockId: "bandha_kegel_atem_kopplung_0",
            exerciseId: "bandha_kegel_atem_kopplung",
            category: "bandha",
            nameDe: "Atem-Beckenboden-Kopplung",
            nameSanskrit: null,
            durationSeconds: 120,
            breathRatio: "4-0-4-0",
            anatomicalCues: [
              "Einatmen: Beckenboden aktiv loslassen und absenken.",
              "Ausatmen: Sanft nach innen oben anziehen.",
            ],
          },
        ],
      };

      const bandhaView = await render(
        <PlayerScreen
          initialSession={bandhaSession}
          db={db}
          now={() => nowMs}
        />
      );

      // t=0s -> inhale phase
      const inhaleHint = bandhaView.getByTestId("player-bandha-phase-hint");
      expect(inhaleHint.props.children.join("")).toContain("Lösen / Weiten");

      // Advance 4s -> exhale phase (4-0-4-0)
      nowMs += 4000;
      await act(async () => {
        jest.advanceTimersByTime(4000);
      });

      const exhaleHint = bandhaView.getByTestId("player-bandha-phase-hint");
      expect(exhaleHint.props.children.join("")).toContain("Sanft anziehen");
      await bandhaView.unmount();

      // Non-bandha pranayama exercise must not display the bandha pelvic floor hint
      const nonBandhaView = await render(
        <PlayerScreen initialSession={TEST_SESSION} db={db} />
      );
      expect(
        nonBandhaView.queryByTestId("player-bandha-phase-hint")
      ).toBeNull();
      await nonBandhaView.unmount();
    });
  });
});
