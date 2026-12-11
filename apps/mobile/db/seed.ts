import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";

import bundledKnowledgeBase from "@/assets/data/yoga_knowledge_base.json";

import { DEFAULT_TIMER_PRESETS } from "./presets";
import {
  course_templates,
  custom_timer_presets,
  exercises,
  progressions,
  type AppSchema,
} from "./schema";
import { KnowledgeBaseSchema } from "./validation";

export type AppDatabase = BaseSQLiteDatabase<"sync", unknown, AppSchema>;

export interface SeedResult {
  exercisesProcessed: number;
  progressionsProcessed: number;
  courseTemplatesProcessed: number;
  defaultPresetsProcessed: number;
}

/**
 * Validiert die Wissensdatenbank vor dem Import mit Zod und befüllt
 * exercises, progressions, course_templates sowie die 4 Default-Timer-Presets
 * vollständig idempotent (mehrfaches Ausführen erzeugt keine Duplikate).
 */
export function seedDatabase(
  db: AppDatabase,
  rawKnowledgeBase: unknown = bundledKnowledgeBase
): SeedResult {
  const parsed = KnowledgeBaseSchema.parse(rawKnowledgeBase);

  db.transaction((tx) => {
    for (const exercise of parsed.exercises) {
      tx.insert(exercises)
        .values({
          exercise_id: exercise.exercise_id,
          name_de: exercise.name_de,
          name_sanskrit: exercise.name_sanskrit,
          category: exercise.category,
          goals_json: JSON.stringify(exercise.goals),
          target_areas_json: JSON.stringify(exercise.target_areas),
          difficulty: exercise.difficulty,
          contraindications_json: JSON.stringify(exercise.contraindications),
          anatomical_cues_json: JSON.stringify(exercise.anatomical_cues),
          audio_asset_key: exercise.audio_asset_key,
        })
        .onConflictDoNothing({ target: exercises.exercise_id })
        .run();
    }

    for (const progression of parsed.progressions) {
      tx.insert(progressions)
        .values({
          exercise_id: progression.exercise_id,
          week_number: progression.week_number,
          duration_seconds: progression.duration_seconds,
          breath_ratio: progression.breath_ratio,
        })
        .onConflictDoNothing({
          target: [progressions.exercise_id, progressions.week_number],
        })
        .run();
    }

    for (const template of parsed.course_templates) {
      tx.insert(course_templates)
        .values({
          template_id: template.template_id,
          week_number: template.week_number,
          session_focus: template.session_focus,
          exercise_ids_json: JSON.stringify(template.exercise_ids),
        })
        .onConflictDoNothing({ target: course_templates.template_id })
        .run();
    }

    for (const preset of DEFAULT_TIMER_PRESETS) {
      tx.insert(custom_timer_presets)
        .values(preset)
        .onConflictDoNothing({ target: custom_timer_presets.preset_id })
        .run();
    }
  });

  return {
    exercisesProcessed: parsed.exercises.length,
    progressionsProcessed: parsed.progressions.length,
    courseTemplatesProcessed: parsed.course_templates.length,
    defaultPresetsProcessed: DEFAULT_TIMER_PRESETS.length,
  };
}
