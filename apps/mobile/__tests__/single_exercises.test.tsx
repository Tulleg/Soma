import { fireEvent, render } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import React from "react";

import HeuteScreen from "@/app/(tabs)/index";
import ExerciseDetailScreen from "@/app/exercises/[id]";
import ExercisesCatalogScreen from "@/app/exercises/index";
import {
  CREATE_TABLES_SQL,
  getExerciseById,
  getExercisesByFilter,
  getProgressionsForExercise,
  schema,
  seedDatabase,
  type AppDatabase,
} from "@/db";
import {
  INITIAL_SESSION_STATE,
  buildSingleExerciseSession,
  formatContraindicationLabel,
  getPendingPlayerSession,
  resolveInitialBreathRatio,
  resolveSessionById,
  sessionReducer,
  setPendingPlayerSession,
} from "@/engine";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockRouteParams: { id?: string | string[] } = {};

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
  }),
  useLocalSearchParams: () => mockRouteParams,
  useFocusEffect: (callback: () => void) => {
    const ReactRef = require("react");
    ReactRef.useEffect(() => {
      callback();
    }, [callback]);
  },
}));

function createTestDatabase(): { sqlite: Database.Database; db: AppDatabase } {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  for (const sqlStatement of CREATE_TABLES_SQL) {
    sqlite.exec(sqlStatement);
  }
  const db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  return { sqlite, db };
}

describe("Katalog & Detailansicht für geführte Einzelübungen (P1.7)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = {};
    setPendingPlayerSession(null);

    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
    seedDatabase(db);
  });

  afterEach(() => {
    sqlite.close();
  });

  describe("singleExerciseHelper (reine Session- & Formatierungs-Logik)", () => {
    it("builds a valid single_exercise SessionDefinition WITH breath_ratio playable by sessionReducer", () => {
      const exercise = getExerciseById(db, "bandha_mula_bandha");
      expect(exercise).not.toBeNull();
      const progressions = getProgressionsForExercise(db, "bandha_mula_bandha");
      const initialRatio = resolveInitialBreathRatio(progressions);
      expect(initialRatio).toBe("4-0-4");

      const session = buildSingleExerciseSession({
        exercise: exercise!,
        durationMinutes: 5,
        breathRatio: initialRatio,
      });

      expect(session.mode).toBe("single_exercise");
      expect(session.sessionId).toBe("single_bandha_mula_bandha_5m");
      expect(session.title).toBe(exercise!.name_de);
      expect(session.transitionDurationSeconds).toBe(0);
      expect(session.blocks).toHaveLength(1);
      expect(session.blocks[0]).toEqual({
        blockId: "bandha_mula_bandha_single_0",
        exerciseId: "bandha_mula_bandha",
        category: "bandha",
        nameDe: exercise!.name_de,
        nameSanskrit: exercise!.name_sanskrit,
        durationSeconds: 300,
        breathRatio: "4-0-4",
        anatomicalCues: exercise!.anatomical_cues,
        audioAssetKey: exercise!.audio_asset_key,
      });

      // Direkt spielbar in der bestehenden State-Machine
      let state = sessionReducer(INITIAL_SESSION_STATE, {
        type: "LOAD_SESSION",
        session,
      });
      state = sessionReducer(state, { type: "START" });
      expect(state.status).toBe("running");
      expect(state.mode).toBe("single_exercise");
      expect(state.remainingSeconds).toBe(300);

      // Pausierte single_exercise-Session mit Dauer lässt sich über ID wieder auflösen
      const resolved = resolveSessionById(
        db,
        session.sessionId,
        "single_exercise"
      );
      expect(resolved).not.toBeNull();
      expect(resolved?.mode).toBe("single_exercise");
      expect(resolved?.blocks[0].durationSeconds).toBe(300);
      expect(resolved?.blocks[0].breathRatio).toBe("4-0-4");
    });

    it("builds a valid single_exercise SessionDefinition WITHOUT breath_ratio (null / omitted)", () => {
      const exercise = getExerciseById(db, "relaxation_entspannungshaltungen");
      expect(exercise).not.toBeNull();

      const sessionWithoutRatio = buildSingleExerciseSession({
        exercise: exercise!,
        durationMinutes: 10,
      });

      expect(sessionWithoutRatio.mode).toBe("single_exercise");
      expect(sessionWithoutRatio.sessionId).toBe(
        "single_relaxation_entspannungshaltungen_10m"
      );
      expect(sessionWithoutRatio.blocks).toHaveLength(1);
      expect(sessionWithoutRatio.blocks[0].durationSeconds).toBe(600);
      expect(sessionWithoutRatio.blocks[0].breathRatio).toBeNull();

      const sessionWithExplicitNull = buildSingleExerciseSession({
        exercise: exercise!,
        durationMinutes: 3,
        breathRatio: null,
      });
      expect(sessionWithExplicitNull.blocks[0].durationSeconds).toBe(180);
      expect(sessionWithExplicitNull.blocks[0].breathRatio).toBeNull();
    });

    it("picks lowest week_number in resolveInitialBreathRatio even when unsorted", () => {
      const ratio = resolveInitialBreathRatio([
        {
          id: 3,
          exercise_id: "test_ex",
          week_number: 8,
          duration_seconds: 300,
          breath_ratio: "4-16-8",
        },
        {
          id: 1,
          exercise_id: "test_ex",
          week_number: 2,
          duration_seconds: 180,
          breath_ratio: "4-4-8",
        },
        {
          id: 2,
          exercise_id: "test_ex",
          week_number: 5,
          duration_seconds: 240,
          breath_ratio: "4-8-8",
        },
      ]);
      expect(ratio).toBe("4-4-8");
      expect(resolveInitialBreathRatio([])).toBeNull();
    });

    it("rejects invalid durationMinutes or invalid breath_ratio", () => {
      const exercise = getExerciseById(db, "bandha_mula_bandha")!;

      expect(() =>
        buildSingleExerciseSession({ exercise, durationMinutes: 0 })
      ).toThrow();
      expect(() =>
        buildSingleExerciseSession({ exercise, durationMinutes: -3 })
      ).toThrow();
      expect(() =>
        buildSingleExerciseSession({ exercise, durationMinutes: 2.5 })
      ).toThrow();
      expect(() =>
        buildSingleExerciseSession({ exercise, durationMinutes: 121 })
      ).toThrow();
      expect(() =>
        buildSingleExerciseSession({
          exercise,
          durationMinutes: 5,
          breathRatio: "0-4-4",
        })
      ).toThrow();
      expect(() =>
        buildSingleExerciseSession({
          exercise,
          durationMinutes: 5,
          breathRatio: "kein_ratio",
        })
      ).toThrow();
    });

    it("formats snake_case contraindications cleanly in German including medical acronyms", () => {
      expect(formatContraindicationLabel("akute_hws_beschwerden")).toBe(
        "Akute HWS beschwerden"
      );
      expect(formatContraindicationLabel("schwere_copd")).toBe("Schwere COPD");
      expect(
        formatContraindicationLabel("akute_rueckenbeschwerden_in_rueckenlage")
      ).toBe("Akute rückenbeschwerden in rückenlage");
      expect(formatContraindicationLabel("   ")).toBe("");
    });
  });

  describe("ExercisesCatalogScreen (Katalog & Filterung)", () => {
    it("filters exercises by Category and Goal, renders empty state on no matches, and resets filters in 1 tap", async () => {
      const view = await render(<ExercisesCatalogScreen db={db} />);

      const totalCount = getExercisesByFilter(db, {}).length;
      expect(view.getByTestId("exercises-result-count").props.children).toBe(
        `${totalCount} Übungen`
      );

      // Filter by Category: Beckenboden / Bandha (2 exercises)
      await fireEvent.press(view.getByTestId("filter-category-bandha"));
      const bandhaExercises = getExercisesByFilter(db, { category: "bandha" });
      expect(bandhaExercises.length).toBeGreaterThan(0);
      expect(view.getByTestId("exercises-result-count").props.children).toBe(
        `${bandhaExercises.length} Übungen`
      );
      expect(
        view.getByTestId(`exercise-card-${bandhaExercises[0].exercise_id}`)
      ).toBeTruthy();

      // Combine with Goal: Ausdauer & Kontrolle (male_stamina) -> still matches bandha exercises
      await fireEvent.press(view.getByTestId("filter-goal-male_stamina"));
      const bandhaStamina = getExercisesByFilter(db, {
        category: "bandha",
        goal: "male_stamina",
      });
      expect(bandhaStamina.length).toBeGreaterThan(0);
      expect(view.getByTestId("exercises-result-count").props.children).toBe(
        `${bandhaStamina.length} Übungen`
      );

      // Combine with Goal: Schlaf (sleep) -> 0 matches -> Empty state visible
      await fireEvent.press(view.getByTestId("filter-goal-sleep"));
      expect(view.getByTestId("exercises-result-count").props.children).toBe(
        "0 Übungen"
      );
      expect(view.getByTestId("exercises-empty-state")).toBeTruthy();
      expect(view.getByText("Keine passenden Übungen gefunden")).toBeTruthy();

      // 1-Tipp-Button "Filter zurücksetzen" restores all exercises
      await fireEvent.press(view.getByTestId("reset-filters-button"));
      expect(view.queryByTestId("exercises-empty-state")).toBeNull();
      expect(view.getByTestId("exercises-result-count").props.children).toBe(
        `${totalCount} Übungen`
      );
    });

    it("navigates to /exercises/[id] when tapping an exercise card", async () => {
      const view = await render(<ExercisesCatalogScreen db={db} />);

      await fireEvent.press(view.getByTestId("filter-category-bandha"));
      await fireEvent.press(
        view.getByTestId("exercise-card-bandha_mula_bandha")
      );

      expect(mockPush).toHaveBeenCalledWith({
        pathname: "/exercises/[id]",
        params: { id: "bandha_mula_bandha" },
      });
    });
  });

  describe("ExerciseDetailScreen (Detailansicht, Kontraindikationen & Player-Start)", () => {
    it("displays contraindications in status-warning, allows duration selection (tabular-nums) and starts /player in single_exercise mode", async () => {
      mockRouteParams = { id: "bandha_mula_bandha" };
      const exercise = getExerciseById(db, "bandha_mula_bandha")!;

      const view = await render(<ExerciseDetailScreen db={db} />);

      // Deutscher Name, Sanskrit-Name, Schwierigkeitsgrad, Atemrhythmus & Cues sichtbar
      expect(view.getByTestId("exercise-detail-title").props.children).toBe(
        exercise.name_de
      );
      expect(view.getByTestId("exercise-detail-sanskrit").props.children).toBe(
        exercise.name_sanskrit
      );
      expect(
        view.getByTestId("exercise-detail-difficulty").props.style
      ).toEqual(expect.objectContaining({ fontVariant: ["tabular-nums"] }));
      expect(
        view.getByTestId("exercise-detail-breath-ratio").props.children
      ).toBe("4-0-4");
      expect(view.getByTestId("anatomical-cues-card")).toBeTruthy();

      // Kontraindikationen-Karte mit status-warning Akzent sichtbar
      const warningCard = view.getByTestId("contraindications-card");
      expect(warningCard).toBeTruthy();
      expect(warningCard.props.className).toContain("border-status-warning");
      expect(view.getByText("Kontraindikationen & Hinweise")).toBeTruthy();

      // Dauer-Auswahl: 10 Min. wählen (Standard war 5 Min.)
      const chip10 = view.getByTestId("duration-chip-10");
      await fireEvent.press(chip10);
      expect(chip10.props.accessibilityState).toEqual({ selected: true });

      // Primärer Start-Button startet /player im Modus "single_exercise"
      await fireEvent.press(view.getByTestId("start-single-exercise-button"));

      const pending = getPendingPlayerSession();
      expect(pending).not.toBeNull();
      expect(pending?.mode).toBe("single_exercise");
      expect(pending?.sessionId).toBe("single_bandha_mula_bandha_10m");
      expect(pending?.blocks[0].durationSeconds).toBe(600);
      expect(pending?.blocks[0].breathRatio).toBe("4-0-4");

      expect(mockPush).toHaveBeenCalledWith({
        pathname: "/player",
        params: {
          mode: "single_exercise",
          sessionId: "single_bandha_mula_bandha_10m",
        },
      });
    });

    it("omits contraindications card when an exercise has no contraindications", async () => {
      const view = await render(
        <ExerciseDetailScreen
          db={db}
          exerciseId="pranayama_bauchatmung"
        />
      );

      expect(view.getByTestId("exercise-detail-title")).toBeTruthy();
      expect(view.queryByTestId("contraindications-card")).toBeNull();
    });

    it("renders calm fallback view when exercise ID does not exist", async () => {
      const view = await render(
        <ExerciseDetailScreen db={db} exerciseId="unknown_exercise_id" />
      );

      expect(view.getByText("Übung nicht gefunden")).toBeTruthy();
      await fireEvent.press(
        view.getByRole("button", { name: "Zurück zum Katalog" })
      );
      expect(mockBack).toHaveBeenCalledTimes(1);
    });
  });

  describe("Heute-Screen Navigation (rechte Quick-Action-Kachel)", () => {
    it("navigates from HeuteScreen right Quick-Action tile ('Einzelübungen') to /exercises", async () => {
      const view = await render(<HeuteScreen db={db} />);

      await fireEvent.press(
        view.getByRole("button", { name: "Einzelübungen" })
      );

      expect(mockPush).toHaveBeenCalledWith("/exercises");
    });
  });
});
