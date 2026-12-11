import fs from "node:fs";
import path from "node:path";

import bundledKnowledgeBase from "@/assets/data/yoga_knowledge_base.json";
import {
  BreathRatioSchema,
  KnowledgeBaseSchema,
  type KnowledgeBase,
} from "@/db/validation";

describe("KnowledgeBase Zod Schema (DATA_CONTRACT.md)", () => {
  it("validates the real bundled yoga_knowledge_base.json without errors", () => {
    const result = KnowledgeBaseSchema.safeParse(bundledKnowledgeBase);
    expect(result.success).toBe(true);
    if (!result.success) {
      throw new Error(JSON.stringify(result.error.issues, null, 2));
    }

    expect(result.data.schema_version).toBe("1.0.0");
    expect(result.data.exercises.length).toBeGreaterThanOrEqual(40);
    expect(result.data.progressions.length).toBeGreaterThan(0);
    expect(result.data.course_templates.length).toBeGreaterThan(0);

    // Ensure male_stamina and bandha are represented in the real data
    const hasBandha = result.data.exercises.some(
      (ex) => ex.category === "bandha"
    );
    const hasMaleStamina = result.data.exercises.some((ex) =>
      ex.goals.includes("male_stamina")
    );
    expect(hasBandha).toBe(true);
    expect(hasMaleStamina).toBe(true);
  });

  it("matches pipeline/yoga_knowledge_base.json byte-for-byte", () => {
    const mobileAssetPath = path.resolve(
      __dirname,
      "../assets/data/yoga_knowledge_base.json"
    );
    const pipelineMasterPath = path.resolve(
      __dirname,
      "../../../pipeline/yoga_knowledge_base.json"
    );

    const mobileRaw = fs.readFileSync(mobileAssetPath, "utf-8");
    const pipelineRaw = fs.readFileSync(pipelineMasterPath, "utf-8");
    expect(mobileRaw).toBe(pipelineRaw);
  });

  it("validates allowed breath_ratio formats and rejects invalid ratios", () => {
    expect(BreathRatioSchema.safeParse("4-0-8").success).toBe(true);
    expect(BreathRatioSchema.safeParse("4-4-4-4").success).toBe(true);
    expect(BreathRatioSchema.safeParse("4-8-8").success).toBe(true);
    expect(BreathRatioSchema.safeParse("4-16-8").success).toBe(true);

    // Edge cases: inhale=0 or exhale=0 or malformed
    expect(BreathRatioSchema.safeParse("0-4-8").success).toBe(false);
    expect(BreathRatioSchema.safeParse("4-4-0").success).toBe(false);
    expect(BreathRatioSchema.safeParse("4-8").success).toBe(false);
    expect(BreathRatioSchema.safeParse("4-4-4-4-4").success).toBe(false);
    expect(BreathRatioSchema.safeParse("langsam").success).toBe(false);
  });

  it("rejects invalid category, goal, difficulty, and broken references", () => {
    const baseValid: KnowledgeBase = {
      schema_version: "1.0.0",
      exercises: [
        {
          exercise_id: "pranayama_test_uebung",
          name_de: "Testatmung",
          name_sanskrit: null,
          category: "pranayama",
          goals: ["stress_relief"],
          target_areas: ["Zwerchfell"],
          difficulty: 1,
          contraindications: [],
          anatomical_cues: ["Ruhig durch die Nase einatmen."],
          audio_asset_key: "pranayama_test_uebung",
        },
      ],
      progressions: [
        {
          exercise_id: "pranayama_test_uebung",
          week_number: 1,
          duration_seconds: 180,
          breath_ratio: "4-0-8",
        },
      ],
      course_templates: [
        {
          template_id: "test_template_w1",
          week_number: 1,
          session_focus: "Testfokus",
          exercise_ids: ["pranayama_test_uebung"],
        },
      ],
    };

    expect(KnowledgeBaseSchema.safeParse(baseValid).success).toBe(true);

    // Invalid category
    expect(
      KnowledgeBaseSchema.safeParse({
        ...baseValid,
        exercises: [{ ...baseValid.exercises[0], category: "chakra_flow" }],
      }).success
    ).toBe(false);

    // Invalid difficulty (out of 1..5)
    expect(
      KnowledgeBaseSchema.safeParse({
        ...baseValid,
        exercises: [{ ...baseValid.exercises[0], difficulty: 6 }],
      }).success
    ).toBe(false);

    // Broken progression reference
    expect(
      KnowledgeBaseSchema.safeParse({
        ...baseValid,
        progressions: [
          {
            exercise_id: "non_existent_exercise",
            week_number: 1,
            duration_seconds: 120,
            breath_ratio: null,
          },
        ],
      }).success
    ).toBe(false);

    // Broken course_template reference
    expect(
      KnowledgeBaseSchema.safeParse({
        ...baseValid,
        course_templates: [
          {
            template_id: "broken_template_w1",
            week_number: 1,
            session_focus: "Kaputt",
            exercise_ids: ["does_not_exist"],
          },
        ],
      }).success
    ).toBe(false);

    // Duplicate exercise_id
    expect(
      KnowledgeBaseSchema.safeParse({
        ...baseValid,
        exercises: [baseValid.exercises[0], baseValid.exercises[0]],
      }).success
    ).toBe(false);
  });
});
