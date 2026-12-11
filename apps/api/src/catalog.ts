import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  KnowledgeBaseSchema,
  type CourseTemplate,
  type Exercise,
  type KnowledgeBase,
  type Progression,
} from "./schemas.js";

export interface KnowledgeBaseCatalog {
  readonly schemaVersion: KnowledgeBase["schema_version"];
  readonly exercises: readonly Exercise[];
  readonly progressions: readonly Progression[];
  readonly courseTemplates: readonly CourseTemplate[];
  readonly exerciseById: ReadonlyMap<string, Exercise>;
  readonly progressionsByExerciseId: ReadonlyMap<string, readonly Progression[]>;
}

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_KB_PATH = path.resolve(
  CURRENT_DIR,
  "../../../pipeline/yoga_knowledge_base.json"
);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const prop of Object.values(value as Record<string, unknown>)) {
      deepFreeze(prop);
    }
  }
  return value;
}

/**
 * Erzeugt einen unveränderlichen (Read-Only) Katalog aus einer validierten
 * `KnowledgeBase`-Struktur gemäß DATA_CONTRACT.md.
 */
export function createReadOnlyCatalog(rawData: unknown): KnowledgeBaseCatalog {
  const parsed = KnowledgeBaseSchema.parse(rawData);

  const exercises = parsed.exercises.map((exercise) => deepFreeze({ ...exercise }));
  const progressions = parsed.progressions.map((prog) => deepFreeze({ ...prog }));
  const courseTemplates = parsed.course_templates.map((tpl) =>
    deepFreeze({ ...tpl })
  );

  const exerciseById = new Map<string, Exercise>();
  for (const exercise of exercises) {
    exerciseById.set(exercise.exercise_id, exercise);
  }

  const groupedProgressions = new Map<string, Progression[]>();
  for (const progression of progressions) {
    const existing = groupedProgressions.get(progression.exercise_id) ?? [];
    existing.push(progression);
    groupedProgressions.set(progression.exercise_id, existing);
  }

  const progressionsByExerciseId = new Map<string, readonly Progression[]>();
  for (const [exerciseId, entries] of groupedProgressions.entries()) {
    entries.sort((a, b) => a.week_number - b.week_number);
    progressionsByExerciseId.set(exerciseId, Object.freeze(entries));
  }

  return Object.freeze({
    schemaVersion: parsed.schema_version,
    exercises: Object.freeze(exercises),
    progressions: Object.freeze(progressions),
    courseTemplates: Object.freeze(courseTemplates),
    exerciseById,
    progressionsByExerciseId,
  });
}

/**
 * Lädt die Master-Wissensdatenbank (`pipeline/yoga_knowledge_base.json`) beim
 * Server-Start synchron als validierten Read-Only-Katalog.
 */
export function loadKnowledgeBaseCatalog(
  filePath: string = process.env.KB_PATH?.trim() || DEFAULT_KB_PATH
): KnowledgeBaseCatalog {
  const resolvedPath = path.resolve(filePath);
  const rawContent = readFileSync(resolvedPath, "utf-8");
  const json: unknown = JSON.parse(rawContent);
  return createReadOnlyCatalog(json);
}
