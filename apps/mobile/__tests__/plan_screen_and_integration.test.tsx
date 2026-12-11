import { fireEvent, render, waitFor } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import React from "react";

import HeuteScreen from "@/app/(tabs)/index";
import PlanScreen from "@/app/(tabs)/plan";
import OnboardingScreen from "@/app/onboarding";
import {
  CREATE_TABLES_SQL,
  getActiveUserPlan,
  saveUserPlan,
  saveUserProfile,
  schema,
  seedDatabase,
  type AppDatabase,
} from "@/db";
import {
  buildPlanSessionId,
  getPendingPlayerSession,
  recordCompletedSession,
  saveActiveSessionState,
  setPendingPlayerSession,
} from "@/engine";
import { generateLocalFallbackPlan } from "@/services/planApi";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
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

describe("Plan-Tab UI, Heute-Plan-Anbindung & Onboarding-Integration (P2.4)", () => {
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

  it("renders calm vertical week overview in PlanScreen without forbidden symbols/gamification badges", async () => {
    saveUserProfile(db, {
      goals: ["stress_relief", "male_stamina"],
      sessionMinutes: 20,
      level: 1,
      contraindications: [],
      disclaimerAcceptedAt: "2026-12-11T08:00:00.000Z",
    });

    const generated = generateLocalFallbackPlan(
      db,
      {
        goals: ["stress_relief", "male_stamina"],
        sessionMinutes: 20,
        level: 1,
        contraindications: [],
      },
      { now: () => new Date("2026-12-11T09:00:00.000Z") }
    );
    const savedPlan = saveUserPlan(db, generated);

    // 1 Einheit in Woche 1 als absolviert markieren
    const firstSession = savedPlan.plan.weeks[0].sessions[0];
    recordCompletedSession(db, {
      session_id: buildPlanSessionId(savedPlan.plan_id, firstSession.session_id),
      mode: "plan",
      completed_at: "2026-12-11T09:30:00.000Z",
      actual_duration_seconds: 1200,
    });

    const view = await render(
      <PlanScreen
        db={db}
        planApiOptions={{
          forceOfflineFallback: true,
          now: () => new Date("2026-12-11T10:00:00.000Z"),
        }}
      />
    );

    // Alle 4 Wochen vorhanden & aktuelle Woche (Woche 1) hervorgehoben
    expect(view.getByTestId("plan-week-card-1")).toBeTruthy();
    expect(view.getByTestId("plan-week-card-2")).toBeTruthy();
    expect(view.getByTestId("plan-week-card-3")).toBeTruthy();
    expect(view.getByTestId("plan-week-card-4")).toBeTruthy();
    expect(view.getByTestId("plan-week-current-badge-1")).toBeTruthy();
    expect(view.getByText("Aktuelle Woche")).toBeTruthy();
    expect(view.getByText("1/3 absolviert")).toBeTruthy();

    // Dauer mit tabular-nums vorhanden
    const durationEl = view.getByTestId(
      `plan-session-duration-${firstSession.session_id}`
    );
    expect(durationEl.props.style).toEqual(
      expect.objectContaining({ fontVariant: ["tabular-nums"] })
    );

    // Sachlicher Button „Plan neu generieren“
    const regenerateBtn = view.getByRole("button", {
      name: "Plan neu generieren",
    });
    expect(regenerateBtn).toBeTruthy();

    // Anti-Pattern-Prüfung: keine Gamification-Flammen, Streaks, Trophäen oder Esoterik-Symbole
    const serializedTree = JSON.stringify(view.toJSON());
    expect(serializedTree).not.toMatch(
      /🔥|🏆|⭐|🎉|streak|feuer|chakra|prana|lotus|mandala|mantra/i
    );

    // Session direkt aus dem Plan starten -> mode === "plan"
    await fireEvent.press(
      view.getByTestId(`plan-session-${firstSession.session_id}`)
    );
    expect(mockPush).toHaveBeenCalledWith("/player");
    const pending = getPendingPlayerSession();
    expect(pending?.mode).toBe("plan");
    expect(pending?.blocks.length).toBeGreaterThan(0);

    // „Plan neu generieren“ erzeugt und speichert einen neuen Plan in SQLite
    await fireEvent.press(regenerateBtn);
    await waitFor(() => {
      const updated = getActiveUserPlan(db);
      expect(updated).not.toBeNull();
      expect(updated?.plan_id).not.toBe(savedPlan.plan_id);
    });
  });

  it("loads the next upcoming plan session with progression on HeuteScreen and starts player in plan mode", async () => {
    saveUserProfile(db, {
      goals: ["stress_relief"],
      sessionMinutes: 10,
      level: 1,
      contraindications: [],
      disclaimerAcceptedAt: "2026-12-11T08:00:00.000Z",
    });

    const generated = generateLocalFallbackPlan(
      db,
      {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: [],
      },
      { now: () => new Date("2026-12-11T09:00:00.000Z") }
    );
    const savedPlan = saveUserPlan(db, {
      ...generated,
      current_week: 2,
    });

    // 1. Einheit von Woche 2 bereits erledigt -> Heute zeigt automatisch Einheit 2 von Woche 2
    const w2First = savedPlan.plan.weeks[1].sessions[0];
    const w2Second = savedPlan.plan.weeks[1].sessions[1];
    recordCompletedSession(db, {
      session_id: buildPlanSessionId(savedPlan.plan_id, w2First.session_id),
      mode: "plan",
      completed_at: "2026-12-11T10:00:00.000Z",
      actual_duration_seconds: 600,
    });

    const view = await render(<HeuteScreen db={db} />);

    expect(view.getByTestId("heute-plan-session-title").props.children).toBe(
      w2Second.title
    );
    expect(view.getByText(/Woche 2 ·/)).toBeTruthy();

    await fireEvent.press(view.getByRole("button", { name: "Einheit starten" }));
    expect(mockPush).toHaveBeenCalledWith("/player");

    const pending = getPendingPlayerSession();
    expect(pending?.mode).toBe("plan");
    expect(pending?.sessionId).toBe(
      buildPlanSessionId(savedPlan.plan_id, w2Second.session_id)
    );
    await view.unmount();

    // Wenn eine pausierte Session existiert, hat Fortsetzen weiterhin Vorrang
    saveActiveSessionState(db, {
      session_id: buildPlanSessionId(savedPlan.plan_id, w2Second.session_id),
      mode: "plan",
      status: "paused",
      current_block_index: 0,
      remaining_seconds: 185,
      updated_at: "2026-12-11T10:15:00.000Z",
    });

    const pausedView = await render(<HeuteScreen db={db} />);
    expect(
      pausedView.getByRole("button", { name: "Fortsetzen bei 03:05" })
    ).toBeTruthy();
  });

  it("generates and persists a 4-week plan in SQLite after completing OnboardingScreen", async () => {
    const view = await render(
      <OnboardingScreen
        db={db}
        planApiOptions={{
          forceOfflineFallback: true,
          now: () => new Date("2026-12-11T11:15:00.000Z"),
        }}
      />
    );

    await fireEvent.press(view.getByTestId("goal-option-stress_relief"));
    await fireEvent.press(view.getByTestId("onboarding-next-button"));
    await fireEvent.press(view.getByTestId("duration-option-10"));
    await fireEvent.press(view.getByTestId("onboarding-next-button"));
    await fireEvent.press(view.getByTestId("level-option-1"));
    await fireEvent.press(view.getByTestId("onboarding-next-button"));
    await fireEvent.press(
      view.getByTestId("contraindication-option-bluthochdruck_unbehandelt")
    );
    await fireEvent.press(view.getByTestId("onboarding-next-button"));
    await fireEvent.press(view.getByTestId("disclaimer-checkbox"));
    await fireEvent.press(view.getByTestId("onboarding-submit-button"));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    });

    const savedPlan = getActiveUserPlan(db);
    expect(savedPlan).not.toBeNull();
    expect(savedPlan?.total_weeks).toBe(4);
    expect(savedPlan?.current_week).toBe(1);
    expect(savedPlan?.plan.profile_summary.applied_contraindications).toContain(
      "bluthochdruck_unbehandelt"
    );
  });
});
