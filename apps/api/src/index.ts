import path from "node:path";
import { fileURLToPath } from "node:url";

import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";

import {
  loadKnowledgeBaseCatalog,
  type KnowledgeBaseCatalog,
} from "./catalog.js";
import { createLlmClientFromEnv, type LlmClient } from "./llmClient.js";
import {
  generatePlan,
  InsufficientSafeExercisesError,
  LlmOutputValidationError,
} from "./planGenerator.js";
import { PlanSafetyError } from "./safetyFilter.js";
import { GeneratePlanRequestSchema } from "./schemas.js";

export interface AppDependencies {
  readonly catalog: KnowledgeBaseCatalog;
  readonly llmClient?: LlmClient | null;
  readonly now?: () => Date;
}

/**
 * Erstellt die Hono-HTTP-Anwendung mit Read-Only-Katalog und optionalem LLM-Client.
 * Kann direkt mit `app.request(...)` ohne offenen TCP-Port getestet werden.
 */
export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();

  app.use("*", cors());

  app.get("/health", (c) => {
    return c.json({
      status: "ok",
      exercises_loaded: deps.catalog.exercises.length,
      catalog: {
        schema_version: deps.catalog.schemaVersion,
        exercises_count: deps.catalog.exercises.length,
        progressions_count: deps.catalog.progressions.length,
        course_templates_count: deps.catalog.courseTemplates.length,
      },
      generator_mode: deps.llmClient ? "llm" : "offline_fallback",
    });
  });

  app.post("/api/generate-plan", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: "INVALID_JSON",
          message: "Der Request-Body muss gültiges JSON sein.",
        },
        400
      );
    }

    const parsedRequest = GeneratePlanRequestSchema.safeParse(rawBody);
    if (!parsedRequest.success) {
      return c.json(
        {
          error: "VALIDATION_ERROR",
          message: "Ungültige Eingabedaten für die Plan-Generierung.",
          issues: parsedRequest.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        400
      );
    }

    try {
      const plan = await generatePlan(parsedRequest.data, deps.catalog, {
        llmClient: deps.llmClient ?? null,
        now: deps.now,
      });

      return c.json(plan, 200);
    } catch (error) {
      if (error instanceof InsufficientSafeExercisesError) {
        return c.json(
          {
            error: "NO_SAFE_EXERCISES",
            message: error.message,
          },
          422
        );
      }

      if (error instanceof PlanSafetyError) {
        return c.json(
          {
            error: "UNSAFE_PLAN_REJECTED",
            message: error.message,
            violations: error.violations,
          },
          502
        );
      }

      if (error instanceof LlmOutputValidationError) {
        return c.json(
          {
            error: "INVALID_LLM_OUTPUT",
            message: error.message,
          },
          502
        );
      }

      return c.json(
        {
          error: "INTERNAL_ERROR",
          message: "Plan konnte aufgrund eines unerwarteten Fehlers nicht erstellt werden.",
        },
        500
      );
    }
  });

  return app;
}

function loadOptionalDotEnv(): void {
  const envPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../.env"
  );
  const processWithLoadEnv = process as typeof process & {
    loadEnvFile?: (filePath?: string) => void;
  };
  if (typeof processWithLoadEnv.loadEnvFile === "function") {
    try {
      processWithLoadEnv.loadEnvFile(envPath);
    } catch {
      // Keine lokale .env vorhanden — vollständig normal im Offline-/Dev-Betrieb.
    }
  }
}

export function startServer(): void {
  loadOptionalDotEnv();

  const catalog = loadKnowledgeBaseCatalog();
  const llmClient = createLlmClientFromEnv();
  const app = createApp({ catalog, llmClient });

  const parsedPort = Number.parseInt(process.env.PORT ?? "3001", 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3001;

  serve(
    {
      fetch: app.fetch,
      port,
    },
    (info) => {
      const mode = llmClient
        ? `llm (${llmClient.providerName})`
        : "offline_fallback";
      console.log(
        `[yoga-api] Läuft auf http://localhost:${info.port} | Übungen geladen: ${catalog.exercises.length} | Modus: ${mode}`
      );
    }
  );
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startServer();
}
