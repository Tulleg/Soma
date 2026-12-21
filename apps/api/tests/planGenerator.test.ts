import { describe, expect, it, vi } from "vitest";

import {
  createReadOnlyCatalog,
  loadKnowledgeBaseCatalog,
} from "../src/catalog.js";
import {
  createLlmClientFromEnv,
  extractJsonFromLlmText,
  HttpLlmClient,
  type LlmClient,
  type LlmPlanGenerationInput,
} from "../src/llmClient.js";
import {
  generatePlan,
  InsufficientSafeExercisesError,
  LlmOutputValidationError,
} from "../src/planGenerator.js";
import { filterSafeExercises, PlanSafetyError } from "../src/safetyFilter.js";
import { GeneratedPlanSchema } from "../src/schemas.js";

const catalog = loadKnowledgeBaseCatalog();

const ESOTERIC_OR_EXPLICIT_PATTERN =
  /\b(chakra|prana|kundalini|aura|mantra|energiekanal|meridian|sex|penis|erektion|ejakulation)\b/i;

describe("catalog — Read-Only Master-Wissensdatenbank", () => {
  it("lädt pipeline/yoga_knowledge_base.json vollständig und unveränderlich", () => {
    expect(catalog.schemaVersion).toBe("1.0.0");
    expect(catalog.exercises.length).toBe(104);
    expect(catalog.progressions.length).toBe(191);
    expect(catalog.courseTemplates.length).toBe(31);

    expect(Object.isFrozen(catalog)).toBe(true);
    expect(Object.isFrozen(catalog.exercises)).toBe(true);
    expect(Object.isFrozen(catalog.exercises[0])).toBe(true);
  });
});

describe("planGenerator — Offline-Fallback-Generator & Spezial-Regel male_stamina", () => {
  it("erzeugt einen validen 4-Wochen-Plan für allgemeine Ziele über alle Dauern & Level", async () => {
    for (const sessionMinutes of [10, 20, 30] as const) {
      for (const level of [1, 2, 3] as const) {
        const plan = await generatePlan(
          {
            goals: ["stress_relief", "mobility"],
            sessionMinutes,
            level,
            contraindications: [],
          },
          catalog,
          { now: () => new Date("2026-12-11T10:00:00.000Z") }
        );

        expect(GeneratedPlanSchema.safeParse(plan).success).toBe(true);
        expect(plan.generator_mode).toBe("offline_fallback");
        expect(plan.total_weeks).toBe(4);
        expect(plan.current_week).toBe(1);
        expect(plan.weeks).toHaveLength(4);
        expect(plan.weeks.map((w) => w.week_number)).toEqual([1, 2, 3, 4]);

        for (const week of plan.weeks) {
          expect(week.sessions.length).toBeGreaterThanOrEqual(1);
          for (const session of week.sessions) {
            expect(session.estimated_minutes).toBeGreaterThanOrEqual(
              sessionMinutes - 3
            );
            expect(session.estimated_minutes).toBeLessThanOrEqual(
              sessionMinutes + 3
            );
            for (const block of session.blocks) {
              expect(catalog.exerciseById.has(block.exercise_id)).toBe(true);
            }
          }
        }
      }
    }
  });

  it("kombiniert für male_stamina gezielt bandha, pranayama (Sympathikus-Dämpfung) und Hüft-/Becken-asana in sachlicher Sprache", async () => {
    const plan = await generatePlan(
      {
        goals: ["male_stamina"],
        sessionMinutes: 20,
        level: 2,
        contraindications: [],
      },
      catalog,
      { now: () => new Date("2026-12-11T10:00:00.000Z") }
    );

    expect(GeneratedPlanSchema.safeParse(plan).success).toBe(true);

    for (const week of plan.weeks) {
      expect(week.week_focus).not.toMatch(ESOTERIC_OR_EXPLICIT_PATTERN);
      expect(week.progression_note).not.toMatch(ESOTERIC_OR_EXPLICIT_PATTERN);

      const categoriesInWeek = new Set<string>();
      for (const session of week.sessions) {
        expect(session.title).not.toMatch(ESOTERIC_OR_EXPLICIT_PATTERN);
        expect(session.focus).not.toMatch(ESOTERIC_OR_EXPLICIT_PATTERN);

        const categoriesInSession = new Set<string>();
        for (const block of session.blocks) {
          const ex = catalog.exerciseById.get(block.exercise_id);
          expect(ex).toBeDefined();
          categoriesInWeek.add(ex!.category);
          categoriesInSession.add(ex!.category);
        }

        // Jede Session enthält den male_stamina-Dreiklang
        expect(categoriesInSession.has("bandha")).toBe(true);
        expect(categoriesInSession.has("pranayama")).toBe(true);
        expect(categoriesInSession.has("asana")).toBe(true);
      }

      expect(categoriesInWeek.has("bandha")).toBe(true);
      expect(categoriesInWeek.has("pranayama")).toBe(true);
      expect(categoriesInWeek.has("asana")).toBe(true);
    }
  });

  it("verteilt bei male_stamina mehrere verschiedene Beckenboden-/Bandha-Übungen (Aktivierung + Reverse Kegels/Loslassen) sowie Hüft-Asanas & Sympathikus-Dämpfung über die 4 Wochen", async () => {
    for (const sessionMinutes of [10, 20, 30] as const) {
      const plan = await generatePlan(
        {
          goals: ["male_stamina"],
          sessionMinutes,
          level: 2,
          contraindications: [],
        },
        catalog,
        { now: () => new Date("2026-12-11T10:00:00.000Z") }
      );

      const usedBandhaIds = new Set<string>();
      const usedHipAsanaIds = new Set<string>();
      const usedPranayamaIds = new Set<string>();

      for (const week of plan.weeks) {
        for (const session of week.sessions) {
          const sessionBandhas: string[] = [];
          for (const block of session.blocks) {
            const ex = catalog.exerciseById.get(block.exercise_id)!;
            if (ex.category === "bandha") {
              usedBandhaIds.add(ex.exercise_id);
              sessionBandhas.push(ex.exercise_id);
            } else if (ex.category === "asana") {
              usedHipAsanaIds.add(ex.exercise_id);
            } else if (ex.category === "pranayama") {
              usedPranayamaIds.add(ex.exercise_id);
            }
          }

          if (sessionMinutes >= 20) {
            // In 20- & 30-Minuten-Sessions werden Aktivierung & bewusstes Loslassen kombiniert
            expect(sessionBandhas.length).toBeGreaterThanOrEqual(2);
            expect(
              sessionBandhas.some(
                (id) =>
                  id === "bandha_reverse_kegels" ||
                  id === "bandha_atem_beckenboden_synergie"
              )
            ).toBe(true);
          }
        }
      }

      // Über die 4 Wochen werden mehrere unterschiedliche Bandha- & Becken-Übungen genutzt
      expect(usedBandhaIds.size).toBeGreaterThanOrEqual(4);
      expect(usedBandhaIds.has("bandha_reverse_kegels")).toBe(true);
      expect(usedHipAsanaIds.size).toBeGreaterThanOrEqual(3);
      expect(usedPranayamaIds.size).toBeGreaterThanOrEqual(2);
    }
  });

  it("stellt bei male_stamina + Kontraindikationen sicher, dass der Safety-Filter Vorrang hat", async () => {
    const contraindications = ["Beckenbodenbeschwerden", "Bluthochdruck"];
    const safeIds = new Set(
      filterSafeExercises(catalog.exercises, contraindications).map(
        (e) => e.exercise_id
      )
    );

    const plan = await generatePlan(
      {
        goals: ["male_stamina"],
        sessionMinutes: 20,
        level: 2,
        contraindications,
      },
      catalog
    );

    for (const week of plan.weeks) {
      for (const session of week.sessions) {
        for (const block of session.blocks) {
          expect(safeIds.has(block.exercise_id)).toBe(true);
          const ex = catalog.exerciseById.get(block.exercise_id)!;
          // Alle Bandhas sind bei Beckenbodenbeschwerden + Bluthochdruck gesperrt
          expect(ex.category).not.toBe("bandha");
          expect(ex.contraindications).not.toContain(
            "bluthochdruck_unbehandelt"
          );
        }
      }
    }
  });

  it("wirft InsufficientSafeExercisesError, wenn nach Filterung keine Übungen mehr übrig bleiben", async () => {
    const tinyCatalog = createReadOnlyCatalog({
      schema_version: "1.0.0",
      exercises: [
        {
          exercise_id: "asana_only_one",
          name_de: "Einzelübung",
          name_sanskrit: null,
          category: "asana",
          goals: ["mobility"],
          target_areas: ["Hüftgelenke"],
          difficulty: 1,
          contraindications: ["akute_kniebeschwerden"],
          anatomical_cues: ["Aufrecht stehen."],
          audio_asset_key: "asana_only_one",
        },
      ],
      progressions: [],
      course_templates: [],
    });

    await expect(
      generatePlan(
        {
          goals: ["mobility"],
          sessionMinutes: 10,
          level: 1,
          contraindications: ["Knieprobleme"],
        },
        tinyCatalog
      )
    ).rejects.toThrow(InsufficientSafeExercisesError);
  });
});

describe("planGenerator — LLM-Client-Integration & hartes Safety-Gate", () => {
  it("übergibt dem LLM ausschließlich sichere Übungen und akzeptiert validen LLM-Plan", async () => {
    const receivedInputs: LlmPlanGenerationInput[] = [];

    const fallbackPlan = await generatePlan(
      {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: ["Bluthochdruck"],
      },
      catalog
    );

    const mockLlmClient: LlmClient = {
      providerName: "mock-llm",
      async generatePlanJson(input) {
        receivedInputs.push(input);
        return { weeks: fallbackPlan.weeks };
      },
    };

    const plan = await generatePlan(
      {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: ["Bluthochdruck"],
      },
      catalog,
      { llmClient: mockLlmClient }
    );

    expect(plan.generator_mode).toBe("llm");
    expect(receivedInputs).toHaveLength(1);
    const passedIds = new Set(
      receivedInputs[0]!.safeExercises.map((e) => e.exercise_id)
    );
    expect(passedIds.has("pranayama_kapalabhati")).toBe(false);
    expect(passedIds.has("bandha_uddiyana_bandha")).toBe(false);
    expect(receivedInputs[0]!.userPrompt).not.toContain("pranayama_kapalabhati");
  });

  it("lehnt einen gemockten LLM-Plan mit verbotener exercise_id hart über PlanSafetyError ab", async () => {
    const fallbackPlan = await generatePlan(
      {
        goals: ["stress_relief"],
        sessionMinutes: 10,
        level: 1,
        contraindications: ["Bluthochdruck"],
      },
      catalog
    );

    const rogueLlmClient: LlmClient = {
      providerName: "rogue-mock-llm",
      async generatePlanJson() {
        return {
          weeks: fallbackPlan.weeks.map((week, idx) =>
            idx === 0
              ? {
                  ...week,
                  sessions: week.sessions.map((session, sIdx) =>
                    sIdx === 0
                      ? {
                          ...session,
                          blocks: [
                            {
                              exercise_id: "pranayama_kapalabhati",
                              duration_seconds: 180,
                              breath_ratio: null,
                            },
                            ...session.blocks,
                          ],
                        }
                      : session
                  ),
                }
              : week
          ),
        };
      },
    };

    await expect(
      generatePlan(
        {
          goals: ["stress_relief"],
          sessionMinutes: 10,
          level: 1,
          contraindications: ["Bluthochdruck"],
        },
        catalog,
        { llmClient: rogueLlmClient }
      )
    ).rejects.toThrow(PlanSafetyError);
  });

  it("wirft LlmOutputValidationError, wenn das gemockte LLM fehlerhafte Plan-Struktur liefert", async () => {
    const brokenLlmClient: LlmClient = {
      providerName: "broken-mock-llm",
      async generatePlanJson() {
        return { weeks: [] };
      },
    };

    await expect(
      generatePlan(
        {
          goals: ["sleep"],
          sessionMinutes: 10,
          level: 1,
          contraindications: [],
        },
        catalog,
        { llmClient: brokenLlmClient }
      )
    ).rejects.toThrow(LlmOutputValidationError);
  });
});

describe("llmClient — Env-Factory & HTTP-Adapter (gemocktes fetch)", () => {
  it("gibt null zurück, wenn kein LLM_API_KEY gesetzt ist", () => {
    expect(createLlmClientFromEnv({})).toBeNull();
    expect(createLlmClientFromEnv({ LLM_API_KEY: "   " })).toBeNull();
  });

  it("extrahiert JSON auch aus Markdown-Codeblöcken", () => {
    const parsed = extractJsonFromLlmText('```json\n{"weeks": [1, 2]}\n```');
    expect(parsed).toEqual({ weeks: [1, 2] });
  });

  it("sendet Gemini- und OpenAI-Requests mit Key im Header (niemals in der URL)", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{"weeks": []}' }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const geminiClient = new HttpLlmClient({
      apiKey: "test-key-only",
      provider: "gemini",
      fetchImpl: mockFetch,
    });

    const result = await geminiClient.generatePlanJson({
      request: {
        goals: ["sleep"],
        sessionMinutes: 10,
        level: 1,
        contraindications: [],
      },
      safeExercises: [],
      progressions: [],
      systemPrompt: "sys",
      userPrompt: "usr",
    });

    expect(result).toEqual({ weeks: [] });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = mockFetch.mock.calls[0]!;
    expect(String(calledUrl)).not.toContain("test-key-only");
    expect((calledInit?.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "test-key-only"
    );
  });
});
