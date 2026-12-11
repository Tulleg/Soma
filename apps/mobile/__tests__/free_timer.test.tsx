import { fireEvent, render } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import React from "react";

import HeuteScreen from "@/app/(tabs)/index";
import FreeTimerScreen from "@/app/free-timer";
import {
  CREATE_TABLES_SQL,
  deleteCustomTimerPreset,
  getTimerPresets,
  saveCustomTimerPreset,
  schema,
  seedDatabase,
  type AppDatabase,
} from "@/db";
import {
  INITIAL_SESSION_STATE,
  buildFreeTimerSession,
  calculateFreeTimer,
  getPendingPlayerSession,
  resolveSessionById,
  sessionReducer,
  setPendingPlayerSession,
  stepFreeTimerValue,
} from "@/engine";

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
  }),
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

describe("Freier Atemtimer: Helper, SQLite-Presets & Screen (P1.6)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    jest.clearAllMocks();
    setPendingPlayerSession(null);

    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
    seedDatabase(db);
  });

  afterEach(() => {
    sqlite.close();
  });

  describe("freeTimerHelper (reine Berechnungen & Session-Bau)", () => {
    it("calculates exact duration_seconds and breath_ratio for minutes vs. rounds", () => {
      // Minutes: 4-0-8 for 5 minutes -> 300s, cycle 12s, 25 rounds
      const vagusMinutes = calculateFreeTimer({
        inhaleSec: 4,
        holdInSec: 0,
        exhaleSec: 8,
        holdOutSec: 0,
        targetType: "minutes",
        targetValue: 5,
      });
      expect(vagusMinutes.breathRatio).toBe("4-0-8");
      expect(vagusMinutes.cycleDurationSeconds).toBe(12);
      expect(vagusMinutes.durationSeconds).toBe(300);
      expect(vagusMinutes.estimatedRounds).toBe(25);

      // Rounds: Box-Breathing 4-4-4-4 for 10 rounds -> 160s
      const boxRounds = calculateFreeTimer({
        inhaleSec: 4,
        holdInSec: 4,
        exhaleSec: 4,
        holdOutSec: 4,
        targetType: "rounds",
        targetValue: 10,
      });
      expect(boxRounds.breathRatio).toBe("4-4-4-4");
      expect(boxRounds.cycleDurationSeconds).toBe(16);
      expect(boxRounds.durationSeconds).toBe(160);
      expect(boxRounds.estimatedRounds).toBe(10);

      // Rounds: Wechselatmung intensiv 4-16-8 for 10 rounds -> 280s
      const wechselIntensiv = calculateFreeTimer({
        inhaleSec: 4,
        holdInSec: 16,
        exhaleSec: 8,
        holdOutSec: 0,
        targetType: "rounds",
        targetValue: 10,
      });
      expect(wechselIntensiv.breathRatio).toBe("4-16-8");
      expect(wechselIntensiv.cycleDurationSeconds).toBe(28);
      expect(wechselIntensiv.durationSeconds).toBe(280);
    });

    it("enforces stepper bounds (inhale/exhale >= 1s, hold/pause >= 0s, target >= 1)", () => {
      // Einatmen & Ausatmen niemals 0s
      expect(stepFreeTimerValue("inhaleSec", 1, -1)).toBe(1);
      expect(stepFreeTimerValue("inhaleSec", 2, -10)).toBe(1);
      expect(stepFreeTimerValue("exhaleSec", 1, -1)).toBe(1);
      expect(stepFreeTimerValue("inhaleSec", 60, 5)).toBe(60);

      // Halten & Pause ab 0s
      expect(stepFreeTimerValue("holdInSec", 0, -1)).toBe(0);
      expect(stepFreeTimerValue("holdInSec", 1, -1)).toBe(0);
      expect(stepFreeTimerValue("holdOutSec", 0, -1)).toBe(0);
      expect(stepFreeTimerValue("holdOutSec", 60, 1)).toBe(60);

      // Zielwert mind. 1, max. 120
      expect(stepFreeTimerValue("targetValue", 1, -1, "minutes")).toBe(1);
      expect(stepFreeTimerValue("targetValue", 1, -1, "rounds")).toBe(1);
      expect(stepFreeTimerValue("targetValue", 120, 5, "rounds")).toBe(120);
    });

    it("rejects invalid 0s inhale/exhale or non-positive target values", () => {
      expect(() =>
        calculateFreeTimer({
          inhaleSec: 0,
          holdInSec: 0,
          exhaleSec: 8,
          holdOutSec: 0,
          targetType: "minutes",
          targetValue: 5,
        })
      ).toThrow();

      expect(() =>
        calculateFreeTimer({
          inhaleSec: 4,
          holdInSec: 0,
          exhaleSec: 0,
          holdOutSec: 0,
          targetType: "minutes",
          targetValue: 5,
        })
      ).toThrow();

      expect(() =>
        calculateFreeTimer({
          inhaleSec: 4,
          holdInSec: 0,
          exhaleSec: 8,
          holdOutSec: 0,
          targetType: "rounds",
          targetValue: 0,
        })
      ).toThrow();
    });

    it("builds a valid free_timer SessionDefinition playable by sessionReducer and resolvable by ID", () => {
      const session = buildFreeTimerSession({
        inhaleSec: 4,
        holdInSec: 2,
        exhaleSec: 6,
        holdOutSec: 2,
        targetType: "rounds",
        targetValue: 5,
        audioMode: "subtle_voice",
      });

      expect(session.mode).toBe("free_timer");
      expect(session.audioMode).toBe("subtle_voice");
      expect(session.blocks).toHaveLength(1);
      expect(session.blocks[0].breathRatio).toBe("4-2-6-2");
      expect(session.blocks[0].durationSeconds).toBe(70);

      let state = sessionReducer(INITIAL_SESSION_STATE, {
        type: "LOAD_SESSION",
        session,
      });
      state = sessionReducer(state, { type: "START" });
      expect(state.status).toBe("running");
      expect(state.remainingSeconds).toBe(70);

      // Unsaved custom timer session ID can also be resolved back for pause/resume
      const resolved = resolveSessionById(db, session.sessionId, "free_timer");
      expect(resolved).not.toBeNull();
      expect(resolved?.blocks[0].breathRatio).toBe("4-2-6-2");
      expect(resolved?.blocks[0].durationSeconds).toBe(70);
    });
  });

  describe("SQLite CRUD für custom_timer_presets", () => {
    it("saves custom presets with is_default=false and deletes only custom presets (default presets protected)", () => {
      const initialPresets = getTimerPresets(db);
      expect(initialPresets).toHaveLength(4);

      const saved = saveCustomTimerPreset(db, {
        label: "Abend-Übung Öl",
        inhale_sec: 4,
        hold_in_sec: 2,
        exhale_sec: 8,
        hold_out_sec: 0,
        target_type: "minutes",
        target_value: 7,
      });

      expect(saved.is_default).toBe(false);
      expect(saved.preset_id).toBe("custom_abend_uebung_oel");
      expect(getTimerPresets(db)).toHaveLength(5);

      // Saving a second preset with the same label generates a unique snake_case ID
      const savedDuplicateName = saveCustomTimerPreset(db, {
        label: "Abend-Übung Öl",
        inhale_sec: 5,
        hold_in_sec: 0,
        exhale_sec: 10,
        hold_out_sec: 0,
        target_type: "rounds",
        target_value: 6,
      });
      expect(savedDuplicateName.preset_id).toBe("custom_abend_uebung_oel_2");
      expect(savedDuplicateName.is_default).toBe(false);
      expect(getTimerPresets(db)).toHaveLength(6);

      // Attempting to delete a default preset MUST NOT delete it
      expect(deleteCustomTimerPreset(db, "default_vagus_reset")).toBe(false);
      expect(
        getTimerPresets(db).some((p) => p.preset_id === "default_vagus_reset")
      ).toBe(true);

      // Attempting to overwrite a default preset throws
      expect(() =>
        saveCustomTimerPreset(db, {
          preset_id: "default_vagus_reset",
          label: "Hack",
          inhale_sec: 2,
          hold_in_sec: 0,
          exhale_sec: 2,
          hold_out_sec: 0,
          target_type: "minutes",
          target_value: 3,
        })
      ).toThrow();

      // Deleting own custom presets succeeds
      expect(deleteCustomTimerPreset(db, saved.preset_id)).toBe(true);
      expect(deleteCustomTimerPreset(db, savedDuplicateName.preset_id)).toBe(
        true
      );
      expect(deleteCustomTimerPreset(db, "does_not_exist")).toBe(false);
      expect(getTimerPresets(db)).toHaveLength(4);
    });

    it("rejects invalid custom preset payloads via Zod validation", () => {
      expect(() =>
        saveCustomTimerPreset(db, {
          label: "   ",
          inhale_sec: 4,
          hold_in_sec: 0,
          exhale_sec: 8,
          hold_out_sec: 0,
          target_type: "minutes",
          target_value: 5,
        })
      ).toThrow();

      expect(() =>
        saveCustomTimerPreset(db, {
          label: "Ungültig",
          inhale_sec: 0,
          hold_in_sec: 0,
          exhale_sec: 8,
          hold_out_sec: 0,
          target_type: "minutes",
          target_value: 5,
        })
      ).toThrow();
    });
  });

  describe("FreeTimerScreen & Heute-Screen Navigation", () => {
    it("renders all seeded presets, applies preset values on tap, enforces stepper bounds & tabular-nums", async () => {
      const view = await render(<FreeTimerScreen db={db} />);

      // All 4 seeded presets visible, none have delete buttons
      expect(view.getByText("Vagus-Reset")).toBeTruthy();
      expect(view.getByText("Box-Breathing")).toBeTruthy();
      expect(view.getByText("Wechselatmung sanft")).toBeTruthy();
      expect(view.getByText("Wechselatmung intensiv")).toBeTruthy();
      expect(view.queryByTestId("delete-preset-default_vagus_reset")).toBeNull();
      expect(
        view.queryByTestId("delete-preset-default_box_breathing")
      ).toBeNull();

      // Default selected: Vagus-Reset 4-0-8, 5 Min. (05:00)
      const ratioPreview = view.getByTestId("free-timer-ratio-preview");
      expect(ratioPreview.props.children).toBe("4-0-8");
      expect(ratioPreview.props.style).toEqual(
        expect.objectContaining({ fontVariant: ["tabular-nums"] })
      );
      expect(
        view.getByTestId("stepper-value-inhaleSec").props.style
      ).toEqual(expect.objectContaining({ fontVariant: ["tabular-nums"] }));

      // Tap Wechselatmung sanft (4-8-8, 8 Runden -> 160s = 02:40)
      await fireEvent.press(
        view.getByRole("button", { name: "Preset Wechselatmung sanft wählen" })
      );
      expect(view.getByTestId("free-timer-ratio-preview").props.children).toBe(
        "4-8-8"
      );
      expect(
        view.getByTestId("free-timer-total-duration").props.children.join("")
      ).toContain("02:40");

      // Stepper bound: decrease Einatmen from 4 down to 1 -> stays at 1 (never 0)
      const inhaleMinus = view.getByRole("button", {
        name: "Einatmen verringern",
      });
      await fireEvent.press(inhaleMinus); // 3
      await fireEvent.press(inhaleMinus); // 2
      await fireEvent.press(inhaleMinus); // 1
      await fireEvent.press(inhaleMinus); // stays 1 (disabled)
      expect(
        view.getByTestId("stepper-value-inhaleSec").props.children.join("")
      ).toBe("1 s");

      // Switch to Minuten -> 8 Min. = 08:00
      await fireEvent.press(
        view.getByRole("button", { name: "Ziel in Minuten" })
      );
      expect(
        view.getByTestId("free-timer-total-duration").props.children.join("")
      ).toContain("08:00");
    });

    it("saves and deletes a custom preset in SQLite and starts /player in free_timer mode with audioMode", async () => {
      const view = await render(<FreeTimerScreen db={db} />);

      // Select Box-Breathing (4-4-4-4) and adjust Pause +1s -> 4-4-4-5
      await fireEvent.press(
        view.getByRole("button", { name: "Preset Box-Breathing wählen" })
      );
      await fireEvent.press(
        view.getByRole("button", { name: "Pause erhöhen" })
      );
      expect(view.getByTestId("free-timer-ratio-preview").props.children).toBe(
        "4-4-4-5"
      );

      // Switch audio option to Dezente Ansagen
      await fireEvent.press(
        view.getByRole("button", { name: "Dezente Ansagen" })
      );

      // Save as custom preset (test empty validation first)
      await fireEvent.press(
        view.getByRole("button", { name: "Als Preset speichern" })
      );
      await fireEvent.press(
        view.getByRole("button", { name: "Preset speichern" })
      );
      expect(view.getByTestId("save-preset-error")).toBeTruthy();

      // Enter valid name & save
      await fireEvent.changeText(
        view.getByTestId("preset-name-input"),
        "Abend-Fokus"
      );
      await fireEvent.press(
        view.getByRole("button", { name: "Preset speichern" })
      );

      // Persisted in SQLite and visible with delete button
      expect(view.getByText("Abend-Fokus")).toBeTruthy();
      expect(
        getTimerPresets(db).some(
          (p) => p.label === "Abend-Fokus" && p.is_default === false
        )
      ).toBe(true);

      // Start timer -> pushes /player with mode=free_timer & audioMode=subtle_voice
      await fireEvent.press(
        view.getByRole("button", { name: "Atemtimer starten" })
      );

      const pending = getPendingPlayerSession();
      expect(pending).not.toBeNull();
      expect(pending?.mode).toBe("free_timer");
      expect(pending?.title).toBe("Abend-Fokus");
      expect(pending?.audioMode).toBe("subtle_voice");
      expect(pending?.blocks[0].breathRatio).toBe("4-4-4-5");
      expect(pending?.blocks[0].durationSeconds).toBe(300);

      expect(mockPush).toHaveBeenCalledWith({
        pathname: "/player",
        params: {
          mode: "free_timer",
          sessionId: pending?.sessionId,
          audioMode: "subtle_voice",
        },
      });

      // Delete custom preset via UI delete button
      await fireEvent.press(
        view.getByRole("button", { name: "Preset Abend-Fokus löschen" })
      );
      expect(
        getTimerPresets(db).some((p) => p.label === "Abend-Fokus")
      ).toBe(false);
    });

    it("navigates from HeuteScreen left Quick-Action tile ('Freier Atemtimer') to /free-timer", async () => {
      const view = await render(<HeuteScreen db={db} />);

      await fireEvent.press(
        view.getByRole("button", { name: "Freier Atemtimer" })
      );

      expect(mockPush).toHaveBeenCalledWith("/free-timer");
    });
  });
});
