import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  createReadOnlyCatalog,
  loadKnowledgeBaseCatalog,
} from "../src/catalog.js";
import { createApp } from "../src/index.js";
import type { LlmClient } from "../src/llmClient.js";
import { generatePlan } from "../src/planGenerator.js";
import { filterSafeExercises } from "../src/safetyFilter.js";
import { GeneratedPlanSchema } from "../src/schemas.js";

const catalog = loadKnowledgeBaseCatalog();

describe("HTTP-API (Hono) — GET /health & POST /api/generate-plan", () => {
  it("GET /health liefert Status ok und Anzahl geladener Übungen", async () => {
    const app = createApp({ catalog, llmClient: null });
    const res = await app.request("/health");

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      exercises_loaded: number;
      catalog: {
        schema_version: string;
        exercises_count: number;
        progressions_count: number;
        course_templates_count: number;
      };
      generator_mode: string;
    };

    expect(body.status).toBe("ok");
    expect(body.exercises_loaded).toBe(100);
    expect(body.catalog.schema_version).toBe("1.0.0");
    expect(body.catalog.exercises_count).toBe(100);
    expect(body.catalog.progressions_count).toBe(175);
    expect(body.catalog.course_templates_count).toBe(30);
    expect(body.generator_mode).toBe("offline_fallback");
  });

  it("POST /api/generate-plan liefert HTTP 400 bei ungültigen Requests (sessionMinutes: 99, leere goals, ungültiges Level, defektes JSON)", async () => {
    const app = createApp({ catalog, llmClient: null });

    const invalidPayloads: unknown[] = [
      { goals: ["stress_relief"], sessionMinutes: 99, level: 1, contraindications: [] },
      { goals: [], sessionMinutes: 20, level: 1, contraindications: [] },
      { goals: ["unbekanntes_ziel"], sessionMinutes: 20, level: 1, contraindications: [] },
      { goals: ["sleep"], sessionMinutes: 20, level: 4, contraindications: [] },
      { goals: ["sleep"], sessionMinutes: 20, level: 1, contraindications: [""] },
    ];

    for (const payload of invalidPayloads) {
      const res = await app.request("/api/generate-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; issues: unknown[] };
      expect(body.error).toBe("VALIDATION_ERROR");
      expect(body.issues.length).toBeGreaterThanOrEqual(1);
    }

    const brokenJsonRes = await app.request("/api/generate-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{kein-valides-json",
    });
    expect(brokenJsonRes.status).toBe(400);
    const brokenBody = (await brokenJsonRes.json()) as { error: string };
    expect(brokenBody.error).toBe("INVALID_JSON");
  });

  it("POST /api/generate-plan (Happy Path allgemeine Ziele + Knieprobleme) liefert validen 4-Wochen-Plan mit 100 % erlaubten exercise_ids", async () => {
    const app = createApp({
      catalog,
      llmClient: null,
      now: () => new Date("2026-12-11T10:30:00.000Z"),
    });

    const res = await app.request("/api/generate-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        goals: ["stress_relief", "mobility"],
        sessionMinutes: 20,
        level: 1,
        contraindications: ["Knieprobleme"],
      }),
    });

    expect(res.status).toBe(200);
    const rawPlan = await res.json();
    const parsed = GeneratedPlanSchema.safeParse(rawPlan);
    expect(parsed.success).toBe(true);

    const safeIds = new Set(
      filterSafeExercises(catalog.exercises, ["Knieprobleme"]).map(
        (e) => e.exercise_id
      )
    );

    const plan = parsed.data!;
    expect(plan.total_weeks).toBe(4);
    expect(plan.weeks).toHaveLength(4);
    expect(plan.profile_summary.applied_contraindications).toEqual([
      "knieprobleme",
    ]);

    for (const week of plan.weeks) {
      for (const session of week.sessions) {
        for (const block of session.blocks) {
          expect(safeIds.has(block.exercise_id)).toBe(true);
          const ex = catalog.exerciseById.get(block.exercise_id)!;
          expect(ex.contraindications).not.toContain("akute_kniebeschwerden");
          expect(ex.contraindications).not.toContain("akute_knieverletzung");
        }
      }
    }
  });

  it("POST /api/generate-plan (Happy Path male_stamina + Bluthochdruck) kombiniert Bandha, Pranayama & Hüft-Asanas ohne Bluthochdruck-Übungen", async () => {
    const app = createApp({ catalog, llmClient: null });

    const res = await app.request("/api/generate-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        goals: ["male_stamina"],
        sessionMinutes: 20,
        level: 2,
        contraindications: ["Bluthochdruck"],
      }),
    });

    expect(res.status).toBe(200);
    const parsed = GeneratedPlanSchema.safeParse(await res.json());
    expect(parsed.success).toBe(true);
    const plan = parsed.data!;

    const safeIds = new Set(
      filterSafeExercises(catalog.exercises, ["Bluthochdruck"]).map(
        (e) => e.exercise_id
      )
    );

    const categoriesUsed = new Set<string>();
    for (const week of plan.weeks) {
      for (const session of week.sessions) {
        for (const block of session.blocks) {
          expect(safeIds.has(block.exercise_id)).toBe(true);
          const ex = catalog.exerciseById.get(block.exercise_id)!;
          categoriesUsed.add(ex.category);
          expect(ex.contraindications).not.toContain(
            "bluthochdruck_unbehandelt"
          );
        }
      }
    }

    // `bandha_mula_bandha`, sicheres `pranayama` und Hüft-`asana` müssen vertreten sein
    expect(categoriesUsed.has("bandha")).toBe(true);
    expect(categoriesUsed.has("pranayama")).toBe(true);
    expect(categoriesUsed.has("asana")).toBe(true);
  });

  it("POST /api/generate-plan lehnt Plan mit HTTP 502 ab, wenn ein gemocktes LLM eine verbotene exercise_id zurückgibt", async () => {
    const safeBaseline = await generatePlan(
      {
        goals: ["mobility"],
        sessionMinutes: 10,
        level: 1,
        contraindications: ["Knieprobleme"],
      },
      catalog
    );

    const rogueLlm: LlmClient = {
      providerName: "rogue-llm",
      async generatePlanJson() {
        return {
          weeks: safeBaseline.weeks.map((week, idx) =>
            idx === 0
              ? {
                  ...week,
                  sessions: week.sessions.map((session, sIdx) =>
                    sIdx === 0
                      ? {
                          ...session,
                          blocks: [
                            {
                              exercise_id: "relaxation_balasana", // verboten bei Knieproblemen!
                              duration_seconds: 120,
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

    const app = createApp({ catalog, llmClient: rogueLlm });
    const res = await app.request("/api/generate-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        goals: ["mobility"],
        sessionMinutes: 10,
        level: 1,
        contraindications: ["Knieprobleme"],
      }),
    });

    expect(res.status).toBe(502);
    const body = (await res.json()) as {
      error: string;
      violations: Array<{ exercise_id: string }>;
    };
    expect(body.error).toBe("UNSAFE_PLAN_REJECTED");
    expect(body.violations[0]?.exercise_id).toBe("relaxation_balasana");
  });

  it("POST /api/generate-plan liefert HTTP 422, wenn alle Übungen im Katalog kontraindiziert sind", async () => {
    const restrictedCatalog = createReadOnlyCatalog({
      schema_version: "1.0.0",
      exercises: [
        {
          exercise_id: "asana_test_only",
          name_de: "Testübung",
          name_sanskrit: null,
          category: "asana",
          goals: ["mobility"],
          target_areas: ["Knie"],
          difficulty: 1,
          contraindications: ["akute_kniebeschwerden"],
          anatomical_cues: ["Ruhig bleiben."],
          audio_asset_key: "asana_test_only",
        },
      ],
      progressions: [],
      course_templates: [],
    });

    const app = createApp({ catalog: restrictedCatalog, llmClient: null });
    const res = await app.request("/api/generate-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        goals: ["mobility"],
        sessionMinutes: 10,
        level: 1,
        contraindications: ["Knieprobleme"],
      }),
    });

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("NO_SAFE_EXERCISES");
  });

  it("QA-Security-Audit: keine hartcodierten API-Keys oder Secrets im API-Quellcode", () => {
    const srcDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../src"
    );
    const files = readdirSync(srcDir).filter((file) => file.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(5);

    const secretPatterns = [
      /sk-[A-Za-z0-9]{20,}/,
      /AIza[0-9A-Za-z\-_]{30,}/,
      /Bearer\s+[A-Za-z0-9\-_]{20,}/,
    ];

    for (const file of files) {
      const content = readFileSync(path.join(srcDir, file), "utf-8");
      for (const pattern of secretPatterns) {
        expect(content).not.toMatch(pattern);
      }
    }
  });
});
