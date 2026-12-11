import { describe, expect, it } from "vitest";

import { loadKnowledgeBaseCatalog } from "../src/catalog.js";
import { generatePlan } from "../src/planGenerator.js";
import {
  expandUserContraindications,
  filterSafeExercises,
  normalizeContraindication,
  validatePlanSafety,
} from "../src/safetyFilter.js";
import type { GeneratedPlan } from "../src/schemas.js";

const catalog = loadKnowledgeBaseCatalog();

describe("safetyFilter — Normalisierung & Kontraindikations-Filter", () => {
  it("normalisiert Kontraindikationen deterministisch, case-insensitive und umlaut-sicher", () => {
    expect(normalizeContraindication("  AKUTE_KNIEBESCHWERDEN  ")).toBe(
      "akute_kniebeschwerden"
    );
    expect(normalizeContraindication("Hüft-Beschwerden (akut)!")).toBe(
      "hueft_beschwerden_akut"
    );
    expect(normalizeContraindication("Großzehen-Überlastung & Ödem")).toBe(
      "grosszehen_ueberlastung_oedem"
    );
    expect(normalizeContraindication("   ---   ")).toBe("");
  });

  it("filtert bei 'Knieprobleme' 100 % aller Übungen mit Knie-Kontraindikationen heraus", () => {
    const safeFromLabel = filterSafeExercises(catalog.exercises, [
      "Knieprobleme",
    ]);
    const safeFromSlug = filterSafeExercises(catalog.exercises, [
      "akute_kniebeschwerden",
    ]);
    const safeFromUpper = filterSafeExercises(catalog.exercises, [
      "AKUTE KNIEBESCHWERDEN",
    ]);

    expect(safeFromLabel.length).toBeLessThan(catalog.exercises.length);
    expect(safeFromLabel.length).toBeGreaterThan(0);
    expect(safeFromSlug.map((e) => e.exercise_id)).toEqual(
      safeFromLabel.map((e) => e.exercise_id)
    );
    expect(safeFromUpper.map((e) => e.exercise_id)).toEqual(
      safeFromLabel.map((e) => e.exercise_id)
    );

    for (const exercise of safeFromLabel) {
      expect(exercise.contraindications).not.toContain("akute_kniebeschwerden");
      expect(exercise.contraindications).not.toContain("akute_knieverletzung");
    }

    // Bekannte Knie-Übungen müssen sicher entfernt worden sein
    const safeIds = new Set(safeFromLabel.map((e) => e.exercise_id));
    expect(safeIds.has("relaxation_balasana")).toBe(false);
    expect(safeIds.has("asana_hueftoeffnung_vierer_stuhl")).toBe(false);
    expect(safeIds.has("asana_pavanamuktasana_einbeinig")).toBe(false);
  });

  it("filtert bei 'Bluthochdruck' 100 % aller Übungen mit bluthochdruck_unbehandelt heraus, ohne niedrigen Blutdruck fälschlich zu blocken", () => {
    const safe = filterSafeExercises(catalog.exercises, ["Bluthochdruck"]);
    const safeIds = new Set(safe.map((e) => e.exercise_id));

    for (const exercise of safe) {
      expect(exercise.contraindications).not.toContain(
        "bluthochdruck_unbehandelt"
      );
    }

    // Typische Kontraindikationen bei Bluthochdruck müssen blockiert sein
    expect(safeIds.has("pranayama_kapalabhati")).toBe(false);
    expect(safeIds.has("pranayama_nadi_shodhana")).toBe(false);
    expect(safeIds.has("bandha_uddiyana_bandha")).toBe(false);
    expect(safeIds.has("asana_unterstuetzter_schulterstand")).toBe(false);

    // Übungen mit `niedriger_blutdruck` dürfen bei Bluthochdruck erhalten bleiben
    expect(safeIds.has("pranayama_shitali_sitkari")).toBe(true);
  });

  it("unterstützt kombinierte Kontraindikationen und exakte benutzerdefinierte Slugs", () => {
    const safe = filterSafeExercises(catalog.exercises, [
      "Knieprobleme",
      "Bluthochdruck",
      "Bandscheibenvorfall",
      "EPILEPSIE",
    ]);

    for (const exercise of safe) {
      expect(exercise.contraindications).not.toContain("akute_kniebeschwerden");
      expect(exercise.contraindications).not.toContain("akute_knieverletzung");
      expect(exercise.contraindications).not.toContain(
        "bluthochdruck_unbehandelt"
      );
      expect(exercise.contraindications).not.toContain(
        "akuter_bandscheibenvorfall"
      );
      expect(exercise.contraindications).not.toContain(
        "akuter_hws_bandscheibenvorfall"
      );
      expect(exercise.contraindications).not.toContain("epilepsie");
    }

    expect(safe.length).toBeGreaterThan(20);
  });

  it("gibt bei leerer Kontraindikationsliste eine flache Kopie aller Übungen zurück", () => {
    const safe = filterSafeExercises(catalog.exercises, []);
    expect(safe).toHaveLength(catalog.exercises.length);
    expect(safe).not.toBe(catalog.exercises);
    expect(expandUserContraindications([]).size).toBe(0);
  });
});

describe("safetyFilter — validatePlanSafety", () => {
  it("akzeptiert einen sauberen Plan mit ausschließlich erlaubten exercise_ids", async () => {
    const safeExercises = filterSafeExercises(catalog.exercises, [
      "Bluthochdruck",
    ]);
    const safeIds = new Set(safeExercises.map((e) => e.exercise_id));

    const plan = await generatePlan(
      {
        goals: ["stress_relief"],
        sessionMinutes: 20,
        level: 1,
        contraindications: ["Bluthochdruck"],
      },
      catalog
    );

    const result = validatePlanSafety(plan, safeIds);
    expect(result.safe).toBe(true);
    expect(result.violations).toHaveLength(0);
    expect(result.sanitizedPlan).toEqual(plan);
  });

  it("fängt verbotene oder unbekannte exercise_ids in einem LLM-Plan hart ab und bietet Bereinigung", async () => {
    const safeExercises = filterSafeExercises(catalog.exercises, [
      "Bluthochdruck",
    ]);
    const safeIds = new Set(safeExercises.map((e) => e.exercise_id));

    const basePlan = await generatePlan(
      {
        goals: ["stress_relief"],
        sessionMinutes: 20,
        level: 1,
        contraindications: ["Bluthochdruck"],
      },
      catalog
    );

    // Injiziere eine verbotene (Bluthochdruck) und eine halluzinierte exercise_id
    const tamperedPlan: GeneratedPlan = {
      ...basePlan,
      weeks: basePlan.weeks.map((week, wIdx) => {
        if (wIdx !== 0) return week;
        return {
          ...week,
          sessions: week.sessions.map((session, sIdx) => {
            if (sIdx !== 0) return session;
            return {
              ...session,
              blocks: [
                {
                  exercise_id: "pranayama_kapalabhati", // verboten bei Bluthochdruck
                  duration_seconds: 120,
                  breath_ratio: null,
                },
                {
                  exercise_id: "asana_halluziniert_xyz", // existiert nicht im Katalog
                  duration_seconds: 90,
                  breath_ratio: null,
                },
                ...session.blocks,
              ],
            };
          }),
        };
      }),
    };

    const result = validatePlanSafety(tamperedPlan, safeIds);
    expect(result.safe).toBe(false);
    expect(result.violations).toHaveLength(2);
    expect(result.violations[0]?.exercise_id).toBe("pranayama_kapalabhati");
    expect(result.violations[0]?.reason).toBe("unsafe_or_unknown_exercise_id");
    expect(result.violations[1]?.exercise_id).toBe("asana_halluziniert_xyz");

    // Bereinigter Plan enthält nur noch sichere Übungen
    expect(result.sanitizedPlan).not.toBeNull();
    for (const week of result.sanitizedPlan!.weeks) {
      for (const session of week.sessions) {
        for (const block of session.blocks) {
          expect(safeIds.has(block.exercise_id)).toBe(true);
        }
      }
    }
  });

  it("gibt sanitizedPlan = null zurück, wenn nach Bereinigung eine ganze Woche leer wäre", async () => {
    const basePlan = await generatePlan(
      {
        goals: ["sleep"],
        sessionMinutes: 10,
        level: 1,
        contraindications: [],
      },
      catalog
    );

    const allUnsafeWeek1: GeneratedPlan = {
      ...basePlan,
      weeks: basePlan.weeks.map((week, wIdx) => {
        if (wIdx !== 0) return week;
        return {
          ...week,
          sessions: week.sessions.map((session) => ({
            ...session,
            blocks: [
              {
                exercise_id: "asana_verboten_only",
                duration_seconds: 120,
                breath_ratio: null,
              },
            ],
          })),
        };
      }),
    };

    const safeIds = new Set(catalog.exercises.map((e) => e.exercise_id));
    const result = validatePlanSafety(allUnsafeWeek1, safeIds);
    expect(result.safe).toBe(false);
    expect(result.violations.length).toBeGreaterThanOrEqual(1);
    expect(result.sanitizedPlan).toBeNull();
  });

  it("blockiert esoterische Begriffe in generierten Plan-Texten (Compliance-Schutz)", async () => {
    const basePlan = await generatePlan(
      {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: [],
      },
      catalog
    );

    const esotericPlan: GeneratedPlan = {
      ...basePlan,
      weeks: basePlan.weeks.map((week, idx) =>
        idx === 0
          ? {
              ...week,
              week_focus: "Woche 1: Chakra öffnen und Prana aktivieren",
            }
          : week
      ),
    };

    const safeIds = new Set(catalog.exercises.map((e) => e.exercise_id));
    const result = validatePlanSafety(esotericPlan, safeIds);
    expect(result.safe).toBe(false);
    expect(
      result.violations.some(
        (v) => v.reason === "esoteric_or_non_compliant_text"
      )
    ).toBe(true);
    expect(result.sanitizedPlan).toBeNull();
  });
});
