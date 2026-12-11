import { fireEvent, render } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import React from "react";

import HeuteScreen from "@/app/(tabs)/index";
import ProfileScreen from "@/app/(tabs)/profile";
import OnboardingScreen from "@/app/onboarding";
import {
  CREATE_TABLES_SQL,
  getUserProfile,
  saveUserProfile,
  schema,
  seedDatabase,
  type AppDatabase,
} from "@/db";
import {
  MANDATORY_HEALTH_DISCLAIMER,
  normalizeContraindicationTag,
  parseContraindicationInput,
} from "@/engine";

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

describe("KI-Onboarding-Wizard, user_profile-Persistenz & Compliance (P2.1)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    jest.clearAllMocks();
    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
    seedDatabase(db);
  });

  afterEach(() => {
    sqlite.close();
  });

  describe("SQLite-Persistenz & Zod-Validierung (getUserProfile & saveUserProfile)", () => {
    it("returns null when no user_profile exists yet", () => {
      expect(getUserProfile(db)).toBeNull();
    });

    it("saves, reads back, and updates a user profile cleanly without duplicate rows", () => {
      const firstTimestamp = "2026-12-11T10:00:00.000Z";
      const saved = saveUserProfile(db, {
        goals: ["stress_relief", "male_stamina", "stress_relief"],
        sessionMinutes: 20,
        level: 2,
        contraindications: [
          "akute_kniebeschwerden",
          "bluthochdruck_unbehandelt",
          "akute_kniebeschwerden",
        ],
        disclaimerAcceptedAt: firstTimestamp,
      });

      expect(saved).toEqual({
        id: 1,
        goals: ["stress_relief", "male_stamina"],
        session_minutes: 20,
        level: 2,
        contraindications: [
          "akute_kniebeschwerden",
          "bluthochdruck_unbehandelt",
        ],
        disclaimer_accepted_at: firstTimestamp,
      });

      const loaded = getUserProfile(db);
      expect(loaded).toEqual(saved);

      // Update überschreibt bestehenden Datensatz statt Duplikat anzulegen
      const secondTimestamp = "2026-12-11T12:30:00.000Z";
      const updated = saveUserProfile(db, {
        goals: ["sleep", "mobility"],
        sessionMinutes: 30,
        level: 3,
        contraindications: [],
        disclaimerAcceptedAt: secondTimestamp,
      });

      expect(updated.id).toBe(saved.id);
      expect(updated).toEqual({
        id: saved.id,
        goals: ["sleep", "mobility"],
        session_minutes: 30,
        level: 3,
        contraindications: [],
        disclaimer_accepted_at: secondTimestamp,
      });

      const countRow = sqlite
        .prepare("SELECT COUNT(*) as count FROM user_profile")
        .get() as { count: number };
      expect(countRow.count).toBe(1);
    });

    it("rejects invalid inputs via Zod (empty goals, unsupported minutes/level, non-snake_case tags, missing disclaimer timestamp)", () => {
      expect(() =>
        saveUserProfile(db, {
          goals: [],
          sessionMinutes: 20,
          level: 1,
          contraindications: [],
          disclaimerAcceptedAt: "2026-12-11T10:00:00.000Z",
        })
      ).toThrow();

      expect(() =>
        saveUserProfile(db, {
          goals: ["stress_relief"],
          sessionMinutes: 15 as unknown as 20,
          level: 1,
          contraindications: [],
          disclaimerAcceptedAt: "2026-12-11T10:00:00.000Z",
        })
      ).toThrow();

      expect(() =>
        saveUserProfile(db, {
          goals: ["stress_relief"],
          sessionMinutes: 20,
          level: 4 as unknown as 3,
          contraindications: [],
          disclaimerAcceptedAt: "2026-12-11T10:00:00.000Z",
        })
      ).toThrow();

      expect(() =>
        saveUserProfile(db, {
          goals: ["stress_relief"],
          sessionMinutes: 20,
          level: 1,
          contraindications: ["Ungültiger Tag!"],
          disclaimerAcceptedAt: "2026-12-11T10:00:00.000Z",
        })
      ).toThrow();

      expect(() =>
        saveUserProfile(db, {
          goals: ["stress_relief"],
          sessionMinutes: 20,
          level: 1,
          contraindications: [],
          disclaimerAcceptedAt: "",
        })
      ).toThrow();
    });

    it("returns null from getUserProfile if disclaimer_accepted_at is NULL or stored JSON is corrupted", () => {
      sqlite
        .prepare(
          "INSERT INTO user_profile (goals_json, session_minutes, level, contraindications_json, disclaimer_accepted_at) VALUES (?, ?, ?, ?, ?)"
        )
        .run('["stress_relief"]', 20, 1, "[]", null);
      expect(getUserProfile(db)).toBeNull();

      sqlite.prepare("DELETE FROM user_profile").run();
      sqlite
        .prepare(
          "INSERT INTO user_profile (goals_json, session_minutes, level, contraindications_json, disclaimer_accepted_at) VALUES (?, ?, ?, ?, ?)"
        )
        .run("{broken-json", 20, 1, "[]", "2026-12-11T10:00:00.000Z");
      expect(getUserProfile(db)).toBeNull();
    });
  });

  describe("Kontraindikations-Normalisierung (onboardingHelper)", () => {
    it("normalizes German free-text entries into valid snake_case tags", () => {
      expect(normalizeContraindicationTag("  Hüft-Beschwerden (rechts) ")).toBe(
        "hueft_beschwerden_rechts"
      );
      expect(normalizeContraindicationTag("Fußgelenk & Äußerer Meniskus")).toBe(
        "fussgelenk_aeusserer_meniskus"
      );
      expect(normalizeContraindicationTag("!!!")).toBeNull();

      expect(
        parseContraindicationInput(
          "Nacken-Verspannung, Schwindel; Nacken verspannung"
        )
      ).toEqual(["nacken_verspannung", "schwindel"]);
    });
  });

  describe("Onboarding-Wizard UI (1 Frage pro Screen, Navigation & Play-Store-Compliance)", () => {
    it("walks through all 5 steps, supports multi-select goals incl. male_stamina, enforces disclaimer acceptance, and persists profile", async () => {
      const { getByTestId, getByText, queryByTestId } = await render(
        <OnboardingScreen db={db} />
      );

      // Schritt 1: Exakt 1 Frage pro Screen (nur Step 1 sichtbar)
      expect(getByTestId("onboarding-step-1")).toBeTruthy();
      expect(queryByTestId("onboarding-step-2")).toBeNull();
      expect(getByTestId("onboarding-step-indicator").props.children).toEqual([
        "Schritt ",
        1,
        " von ",
        5,
      ]);

      // Compliance-Wording für male_stamina im Onboarding exakt vorhanden
      expect(
        getByText(
          "Verzögerung des Orgasmus / mehr Kontrolle durch Nervensystem- & Beckenboden-Training"
        )
      ).toBeTruthy();

      // Weiter bleibt deaktiviert ohne Auswahl
      const nextBtnStep1 = getByTestId("onboarding-next-button");
      expect(nextBtnStep1.props.accessibilityState?.disabled).toBe(true);
      await fireEvent.press(nextBtnStep1);
      expect(getByTestId("onboarding-step-1")).toBeTruthy();

      // Mehrfachauswahl: Stressabbau + Ausdauer & Beckenboden-Kontrolle (male_stamina)
      await fireEvent.press(getByTestId("goal-option-stress_relief"));
      await fireEvent.press(getByTestId("goal-option-male_stamina"));
      expect(
        getByTestId("goal-option-stress_relief").props.accessibilityState
          ?.selected
      ).toBe(true);
      expect(
        getByTestId("goal-option-male_stamina").props.accessibilityState
          ?.selected
      ).toBe(true);

      // Weiter zu Schritt 2 (Zeitbudget)
      await fireEvent.press(getByTestId("onboarding-next-button"));
      expect(getByTestId("onboarding-step-2")).toBeTruthy();
      expect(queryByTestId("onboarding-step-1")).toBeNull();

      // Zurück-Navigation erhält vorherige Auswahl
      await fireEvent.press(getByTestId("onboarding-back-button"));
      expect(getByTestId("onboarding-step-1")).toBeTruthy();
      expect(
        getByTestId("goal-option-male_stamina").props.accessibilityState
          ?.selected
      ).toBe(true);

      // Wieder vor zu Schritt 2 & 20 Min. wählen
      await fireEvent.press(getByTestId("onboarding-next-button"));
      expect(
        getByTestId("onboarding-next-button").props.accessibilityState?.disabled
      ).toBe(true);
      await fireEvent.press(getByTestId("duration-option-20"));
      await fireEvent.press(getByTestId("onboarding-next-button"));

      // Schritt 3: Erfahrungslevel (2 = Leicht fortgeschritten)
      expect(getByTestId("onboarding-step-3")).toBeTruthy();
      expect(
        getByTestId("onboarding-next-button").props.accessibilityState?.disabled
      ).toBe(true);
      await fireEvent.press(getByTestId("level-option-2"));
      await fireEvent.press(getByTestId("onboarding-next-button"));

      // Schritt 4: Kontraindikationen (Preset + Freitext -> snake_case)
      expect(getByTestId("onboarding-step-4")).toBeTruthy();
      expect(
        getByTestId("contraindication-option-none").props.accessibilityState
          ?.selected
      ).toBe(true);

      await fireEvent.press(
        getByTestId("contraindication-option-akute_kniebeschwerden")
      );
      expect(
        getByTestId("contraindication-option-none").props.accessibilityState
          ?.selected
      ).toBe(false);

      await fireEvent.changeText(
        getByTestId("custom-contraindication-input"),
        "Nacken-Verspannung"
      );
      await fireEvent.press(getByTestId("add-custom-contraindication-button"));
      expect(
        getByTestId("custom-contraindication-chip-nacken_verspannung")
      ).toBeTruthy();

      await fireEvent.press(getByTestId("onboarding-next-button"));

      // Schritt 5: Pflicht-Disclaimer & Compliance-Gate
      expect(getByTestId("onboarding-step-5")).toBeTruthy();
      expect(getByText(MANDATORY_HEALTH_DISCLAIMER)).toBeTruthy();

      const submitBtn = getByTestId("onboarding-submit-button");
      expect(submitBtn.props.accessibilityState?.disabled).toBe(true);

      // Versuch ohne Akzeptieren darf NICHT speichern
      await fireEvent.press(submitBtn);
      expect(getUserProfile(db)).toBeNull();
      expect(mockReplace).not.toHaveBeenCalled();

      // Checkbox aktivieren -> Button wird aktiv & speichert sauber in SQLite
      await fireEvent.press(getByTestId("disclaimer-checkbox"));
      expect(
        getByTestId("disclaimer-checkbox").props.accessibilityState?.checked
      ).toBe(true);
      expect(
        getByTestId("onboarding-submit-button").props.accessibilityState
          ?.disabled
      ).toBe(false);

      await fireEvent.press(getByTestId("onboarding-submit-button"));

      const persisted = getUserProfile(db);
      expect(persisted).not.toBeNull();
      expect(persisted?.goals).toEqual(["stress_relief", "male_stamina"]);
      expect(persisted?.session_minutes).toBe(20);
      expect(persisted?.level).toBe(2);
      expect(persisted?.contraindications).toEqual([
        "akute_kniebeschwerden",
        "nacken_verspannung",
      ]);
      expect(Number.isNaN(Date.parse(persisted!.disclaimer_accepted_at))).toBe(
        false
      );
      expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    });

    it("supports selecting 'Keine körperlichen Einschränkungen' to clear previously selected tags", async () => {
      const { getByTestId } = await render(<OnboardingScreen db={db} />);

      await fireEvent.press(getByTestId("goal-option-mobility"));
      await fireEvent.press(getByTestId("onboarding-next-button"));
      await fireEvent.press(getByTestId("duration-option-10"));
      await fireEvent.press(getByTestId("onboarding-next-button"));
      await fireEvent.press(getByTestId("level-option-1"));
      await fireEvent.press(getByTestId("onboarding-next-button"));

      await fireEvent.press(
        getByTestId("contraindication-option-bluthochdruck_unbehandelt")
      );
      await fireEvent.press(getByTestId("contraindication-option-none"));
      expect(
        getByTestId("contraindication-option-none").props.accessibilityState
          ?.selected
      ).toBe(true);

      await fireEvent.press(getByTestId("onboarding-next-button"));
      await fireEvent.press(getByTestId("disclaimer-checkbox"));
      await fireEvent.press(getByTestId("onboarding-submit-button"));

      const persisted = getUserProfile(db);
      expect(persisted?.contraindications).toEqual([]);
      expect(persisted?.session_minutes).toBe(10);
      expect(persisted?.level).toBe(1);
    });

    it("pre-fills existing profile values when re-opening onboarding while requiring fresh disclaimer confirmation", async () => {
      saveUserProfile(db, {
        goals: ["sleep", "core_stability"],
        sessionMinutes: 30,
        level: 3,
        contraindications: ["akute_handgelenksverletzung"],
        disclaimerAcceptedAt: "2026-12-10T09:00:00.000Z",
      });

      const { getByTestId } = await render(<OnboardingScreen db={db} />);

      expect(
        getByTestId("goal-option-sleep").props.accessibilityState?.selected
      ).toBe(true);
      expect(
        getByTestId("goal-option-core_stability").props.accessibilityState
          ?.selected
      ).toBe(true);

      await fireEvent.press(getByTestId("onboarding-next-button"));
      expect(
        getByTestId("duration-option-30").props.accessibilityState?.selected
      ).toBe(true);

      await fireEvent.press(getByTestId("onboarding-next-button"));
      expect(
        getByTestId("level-option-3").props.accessibilityState?.selected
      ).toBe(true);

      await fireEvent.press(getByTestId("onboarding-next-button"));
      expect(
        getByTestId("contraindication-option-akute_handgelenksverletzung").props
          .accessibilityState?.selected
      ).toBe(true);

      await fireEvent.press(getByTestId("onboarding-next-button"));
      // Compliance-Sicherheit: Checkbox startet auch beim Neu-Einstellen deaktiviert
      expect(
        getByTestId("disclaimer-checkbox").props.accessibilityState?.checked
      ).toBe(false);
      expect(
        getByTestId("onboarding-submit-button").props.accessibilityState
          ?.disabled
      ).toBe(true);
    });
  });

  describe("Verbindung mit Profil-Tab & Heute-Screen", () => {
    it("displays saved profile data in ProfileScreen and navigates to /onboarding on edit", async () => {
      saveUserProfile(db, {
        goals: ["stress_relief", "male_stamina"],
        sessionMinutes: 20,
        level: 2,
        contraindications: ["bluthochdruck_unbehandelt"],
        disclaimerAcceptedAt: "2026-12-11T10:00:00.000Z",
      });

      const { getByText, getByRole } = await render(<ProfileScreen db={db} />);

      expect(getByText("Stressabbau & Nervensystem-Reset")).toBeTruthy();
      expect(getByText("Ausdauer & Beckenboden-Kontrolle")).toBeTruthy();
      expect(getByText("20 Min. / Einheit")).toBeTruthy();
      expect(getByText("Leicht fortgeschritten (Level 2)")).toBeTruthy();
      expect(getByText("Bluthochdruck")).toBeTruthy();

      await fireEvent.press(
        getByRole("button", { name: "Onboarding / Ziele neu einstellen" })
      );
      expect(mockPush).toHaveBeenCalledWith("/onboarding");
    });

    it("shows onboarding entry on HeuteScreen when no user_profile exists and hides it once saved", async () => {
      const firstRender = await render(<HeuteScreen db={db} />);
      const onboardingCta = firstRender.getByRole("button", {
        name: "Persönlichen Plan einrichten",
      });
      expect(onboardingCta).toBeTruthy();

      await fireEvent.press(onboardingCta);
      expect(mockPush).toHaveBeenCalledWith("/onboarding");

      await firstRender.unmount();

      saveUserProfile(db, {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: [],
        disclaimerAcceptedAt: "2026-12-11T10:15:00.000Z",
      });

      const secondRender = await render(<HeuteScreen db={db} />);
      expect(secondRender.queryByTestId("heute-onboarding-cta")).toBeNull();
    });
  });
});
