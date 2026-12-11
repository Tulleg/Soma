import fs from "node:fs";
import path from "node:path";

import { fireEvent, render } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import React from "react";

import ExerciseDetailScreen from "@/app/exercises/[id]";
import PlayerScreen from "@/app/player";
import {
  ANIMATION_MANIFEST,
  EXERCISE_ANIMATION_KEYS,
  getExerciseAnimationAsset,
  type ExerciseAnimationData,
} from "@/assets/animations/animationManifest";
import knowledgeBase from "@/assets/data/yoga_knowledge_base.json";
import {
  ExerciseAnimation,
  FIGURE_STROKE_WIDTH,
  buildPelvicFocusArcPath,
  buildSkeletonSvgPath,
  interpolateAnimationFrame,
} from "@/components/ExerciseAnimation";
import { THEME_TOKENS } from "@/constants/theme";
import { CREATE_TABLES_SQL, schema, seedDatabase, type AppDatabase } from "@/db";
import {
  createFreeTimerSession,
  setPendingPlayerSession,
  type SessionDefinition,
} from "@/engine";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
let mockRouteParams: Record<string, string | undefined> = {};
let mockColorScheme: "light" | "dark" = "light";

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    back: mockBack,
  }),
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));

jest.mock("@/components/useColorScheme", () => ({
  useColorScheme: () => mockColorScheme,
}));

const ANIMATIONS_DIR = path.resolve(__dirname, "..", "assets", "animations");

const REQUIRED_JOINTS = [
  "head",
  "neck",
  "chest",
  "pelvis",
  "left_shoulder",
  "right_shoulder",
  "left_elbow",
  "right_elbow",
  "left_hand",
  "right_hand",
  "left_knee",
  "right_knee",
  "left_foot",
  "right_foot",
] as const;

function hexToSvgArgbPayload(hex: string): number {
  return Number.parseInt(`FF${hex.replace("#", "")}`, 16);
}

function expectSvgColor(actual: unknown, expectedHex: string): void {
  if (typeof actual === "string") {
    expect(actual.toUpperCase()).toBe(expectedHex.toUpperCase());
    return;
  }
  expect(actual).toEqual({
    type: 0,
    payload: hexToSvgArgbPayload(expectedHex),
  });
}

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

const ASANA_AND_BANDHA_SESSION: SessionDefinition = {
  sessionId: "plan_anim_test_session",
  mode: "plan",
  title: "Beckenboden & Mobilität",
  transitionDurationSeconds: 0,
  blocks: [
    {
      blockId: "block_asana_0",
      exerciseId: "asana_setu_bandhasana",
      nameDe: "Dynamische Schulterbrücke",
      nameSanskrit: "Setu Bandhasana",
      durationSeconds: 90,
      breathRatio: null,
      anatomicalCues: [
        "Füße hüftbreit aufstellen, Becken wirbelweise anheben.",
        "Schultern entspannt auf der Matte lassen.",
      ],
    },
    {
      blockId: "block_bandha_1",
      exerciseId: "bandha_reverse_kegels",
      nameDe: "Reverse Kegels",
      nameSanskrit: null,
      durationSeconds: 120,
      breathRatio: "4-0-8",
      anatomicalCues: [
        "Beim ruhigen Einatmen den Beckenboden bewusst weiten und loslassen.",
      ],
    },
  ],
};

describe("Vector Exercise Animations, Manifest & UI Integration (P4.4)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    jest.clearAllMocks();
    mockColorScheme = "light";
    mockRouteParams = {};
    setPendingPlayerSession(null);

    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
  });

  afterEach(() => {
    sqlite.close();
  });

  describe("animationManifest.ts & offline JSON completeness", () => {
    it("covers every exercise_id in yoga_knowledge_base.json with valid 0..1 keyframe coordinates", () => {
      const kbIds = knowledgeBase.exercises
        .map((exercise) => exercise.exercise_id)
        .sort();

      expect([...EXERCISE_ANIMATION_KEYS]).toEqual(kbIds);

      for (const exerciseId of kbIds) {
        const asset = getExerciseAnimationAsset(exerciseId);
        expect(asset).not.toBeNull();
        expect(asset).toBe(ANIMATION_MANIFEST[exerciseId as keyof typeof ANIMATION_MANIFEST]);
        expect(asset?.exercise_id).toBe(exerciseId);
        expect(asset?.keyframes.length).toBeGreaterThanOrEqual(2);
        expect(asset?.keyframes.length).toBeLessThanOrEqual(4);

        const jsonPath = path.join(ANIMATIONS_DIR, `${exerciseId}.json`);
        expect(fs.existsSync(jsonPath)).toBe(true);

        for (const kf of asset!.keyframes) {
          for (const joint of REQUIRED_JOINTS) {
            const [x, y] = kf.joints[joint];
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(1);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThanOrEqual(1);
          }
        }
      }
    });

    it("returns null safely for missing, unknown, or Object.prototype animation keys", () => {
      expect(getExerciseAnimationAsset(null)).toBeNull();
      expect(getExerciseAnimationAsset(undefined)).toBeNull();
      expect(getExerciseAnimationAsset("")).toBeNull();
      expect(getExerciseAnimationAsset("unknown_exercise_id")).toBeNull();
      expect(getExerciseAnimationAsset("toString")).toBeNull();
      expect(getExerciseAnimationAsset("constructor")).toBeNull();
    });
  });

  describe("Pure keyframe interpolation & SVG path builders", () => {
    it("interpolates smoothly across keyframes and wraps cyclically back to keyframe 0", () => {
      const bridge = getExerciseAnimationAsset("asana_setu_bandhasana")!;
      const startFrame = interpolateAnimationFrame(bridge.keyframes, 0, 200, 100, bridge.focus_overlay);
      const midFrame = interpolateAnimationFrame(bridge.keyframes, 1 / 3, 200, 100, bridge.focus_overlay);
      const wrappedFrame = interpolateAnimationFrame(bridge.keyframes, 1, 200, 100, bridge.focus_overlay);

      // In Setu Bandhasana, pelvis lifts upward (smaller Y) in keyframe 1
      expect(midFrame.pelvis.y).toBeLessThan(startFrame.pelvis.y);
      expect(wrappedFrame.pelvis.y).toBeCloseTo(startFrame.pelvis.y, 3);

      const skeletonPath = buildSkeletonSvgPath(midFrame);
      expect(skeletonPath).toContain("M ");
      expect(skeletonPath).toContain("Q ");
      expect(skeletonPath).toContain("L ");

      // Pelvic contract vs relax produce distinct directional arcs
      const contractArc = buildPelvicFocusArcPath(
        { ...midFrame, focusOverlay: "pelvic_floor_contract", focusIntensity: 0.9 },
        100
      );
      const relaxArc = buildPelvicFocusArcPath(
        { ...midFrame, focusOverlay: "pelvic_floor_relax", focusIntensity: 0.9 },
        100
      );
      expect(contractArc.length).toBeGreaterThan(0);
      expect(relaxArc.length).toBeGreaterThan(0);
      expect(contractArc).not.toBe(relaxArc);

      // Diaphragm focus produces no pelvic arc
      expect(
        buildPelvicFocusArcPath(
          { ...midFrame, focusOverlay: "breathing_diaphragm", focusIntensity: 0.8 },
          100
        )
      ).toBe("");
    });
  });

  describe("ExerciseAnimation component", () => {
    it("renders minimalist vector figure with strokeWidth={2}, brand-primary, and accent-warm focus overlay in Light Mode", async () => {
      const view = await render(
        <ExerciseAnimation animationKey="bandha_reverse_kegels" />
      );

      expect(view.getByTestId("exercise-animation")).toBeTruthy();
      expect(view.getByTestId("exercise-animation-svg")).toBeTruthy();

      const figure = view.getByTestId("exercise-animation-figure");
      expectSvgColor(figure.props.stroke, THEME_TOKENS.light.brandPrimary);
      expect(figure.props.strokeWidth).toBe(FIGURE_STROKE_WIDTH);
      expect(figure.props.strokeWidth).toBe(2);

      const head = view.getByTestId("exercise-animation-head");
      expectSvgColor(head.props.stroke, THEME_TOKENS.light.brandPrimary);
      expect(head.props.strokeWidth).toBe(2);

      const focusIndicator = view.getByTestId("exercise-animation-focus-indicator");
      expectSvgColor(focusIndicator.props.stroke, THEME_TOKENS.light.accentWarm);
      expect(view.getByTestId("exercise-animation-focus-label").props.children).toBe(
        "Beckenboden-Entspannung"
      );
      expect(view.getByTestId("exercise-animation-phases")).toBeTruthy();
    });

    it("applies exact Dark Mode tokens (brand-primary & accent-warm) when color scheme is dark", async () => {
      mockColorScheme = "dark";
      const view = await render(
        <ExerciseAnimation animationKey="pranayama_nadi_shodhana" />
      );

      expectSvgColor(
        view.getByTestId("exercise-animation-figure").props.stroke,
        THEME_TOKENS.dark.brandPrimary
      );
      expectSvgColor(
        view.getByTestId("exercise-animation-focus-indicator").props.stroke,
        THEME_TOKENS.dark.accentWarm
      );
      expect(view.getByTestId("exercise-animation-focus-label").props.children).toBe(
        "Atem- & Zwerchfell-Fokus"
      );
    });

    it("renders calm fallback view without crashing when animationKey is missing or unknown", async () => {
      const missingView = await render(
        <ExerciseAnimation animationKey="nonexistent_exercise_xyz" />
      );
      expect(missingView.getByTestId("exercise-animation-fallback")).toBeTruthy();
      expect(missingView.queryByTestId("exercise-animation-svg")).toBeNull();
      await missingView.unmount();

      const emptyKeyframesData: ExerciseAnimationData = {
        schema_version: "1.0.0",
        exercise_id: "broken_test",
        category: "asana",
        loop_duration_ms: 4000,
        focus_overlay: null,
        keyframes: [],
      };
      const brokenView = await render(
        <ExerciseAnimation animationData={emptyKeyframesData} />
      );
      expect(brokenView.getByTestId("exercise-animation-fallback")).toBeTruthy();
    });
  });

  describe("ExerciseDetailScreen & PlayerScreen UI Integration", () => {
    it("displays ExerciseAnimation preview at the top of ExerciseDetailScreen", async () => {
      const view = await render(
        <ExerciseDetailScreen db={db} exerciseId="asana_malasana" />
      );

      expect(view.getByTestId("exercise-detail-title").props.children).toBe(
        "Tiefe Hocke zur Beckenraumentlastung"
      );
      expect(view.getByTestId("exercise-detail-animation")).toBeTruthy();
      expect(view.getByTestId("exercise-animation-figure").props.strokeWidth).toBe(2);
    });

    it("offers a calm 1-tap toggle between 'Atem-Kreis' and 'Ablauf' in PlayerScreen for asanas & bandhas", async () => {
      const view = await render(
        <PlayerScreen initialSession={ASANA_AND_BANDHA_SESSION} db={db} />
      );

      // Default view shows BreathCircle + toggle visible
      expect(view.getByTestId("player-view-toggle")).toBeTruthy();
      expect(view.getByTestId("breath-circle-container")).toBeTruthy();
      expect(view.queryByTestId("player-exercise-animation")).toBeNull();

      // 1-Tap switch to "Ablauf" shows ExerciseAnimation + tabular-nums remaining readout
      await fireEvent.press(view.getByTestId("player-view-toggle-animation"));
      expect(view.getByTestId("player-exercise-animation")).toBeTruthy();
      expect(view.queryByTestId("breath-circle-container")).toBeNull();
      expect(
        view.getByTestId("player-animation-remaining").props.style
      ).toEqual(expect.objectContaining({ fontVariant: ["tabular-nums"] }));

      // Skip to bandha block -> animation stays active and switches to Reverse Kegels overlay
      await fireEvent.press(
        view.getByRole("button", { name: "Übung überspringen" })
      );
      expect(view.getByTestId("player-exercise-title").props.children).toBe(
        "Reverse Kegels"
      );
      expect(view.getByTestId("player-exercise-animation")).toBeTruthy();
      expect(view.getByTestId("exercise-animation-focus-label").props.children).toBe(
        "Beckenboden-Entspannung"
      );

      // 1-Tap switch back to "Atem-Kreis"
      await fireEvent.press(view.getByTestId("player-view-toggle-breath"));
      expect(view.getByTestId("breath-circle-container")).toBeTruthy();
      expect(view.queryByTestId("player-exercise-animation")).toBeNull();
    });

    it("hides the view toggle in free_timer mode where no exercise animation exists", async () => {
      const freeTimerSession = createFreeTimerSession({
        sessionId: "timer_vagus_test",
        label: "Vagus-Reset",
        inhaleSec: 4,
        holdInSec: 0,
        exhaleSec: 8,
        holdOutSec: 0,
        targetType: "minutes",
        targetValue: 5,
      });

      const view = await render(
        <PlayerScreen initialSession={freeTimerSession} db={db} />
      );

      expect(view.queryByTestId("player-view-toggle")).toBeNull();
      expect(view.getByTestId("breath-circle-container")).toBeTruthy();
    });
  });
});
