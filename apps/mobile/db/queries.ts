import { asc, desc, eq } from "drizzle-orm";

import {
  course_templates,
  custom_timer_presets,
  exercises,
  progressions,
} from "./schema";
import type { AppDatabase } from "./seed";
import type {
  ExerciseCategory,
  Goal,
  TimerTargetType,
} from "./validation";

export interface ExerciseRecord {
  exercise_id: string;
  name_de: string;
  name_sanskrit: string | null;
  category: ExerciseCategory;
  goals: Goal[];
  target_areas: string[];
  difficulty: number;
  contraindications: string[];
  anatomical_cues: string[];
  audio_asset_key: string;
}

export interface ProgressionRecord {
  id: number;
  exercise_id: string;
  week_number: number;
  duration_seconds: number;
  breath_ratio: string | null;
}

export interface CourseTemplateRecord {
  template_id: string;
  week_number: number;
  session_focus: string;
  exercise_ids: string[];
}

export interface TimerPresetRecord {
  preset_id: string;
  label: string;
  inhale_sec: number;
  hold_in_sec: number;
  exhale_sec: number;
  hold_out_sec: number;
  target_type: TimerTargetType;
  target_value: number;
  is_default: boolean;
}

export interface ExerciseFilter {
  category?: ExerciseCategory;
  goal?: Goal;
  maxDifficulty?: number;
  excludeContraindications?: readonly string[];
  searchQuery?: string;
}

function parseStringArray(rawJson: string): string[] {
  const parsed: unknown = JSON.parse(rawJson);
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed.filter((item): item is string => typeof item === "string");
}

function mapExerciseRow(
  row: typeof exercises.$inferSelect
): ExerciseRecord {
  return {
    exercise_id: row.exercise_id,
    name_de: row.name_de,
    name_sanskrit: row.name_sanskrit,
    category: row.category,
    goals: parseStringArray(row.goals_json) as Goal[],
    target_areas: parseStringArray(row.target_areas_json),
    difficulty: row.difficulty,
    contraindications: parseStringArray(row.contraindications_json),
    anatomical_cues: parseStringArray(row.anatomical_cues_json),
    audio_asset_key: row.audio_asset_key,
  };
}

export function getAllExercises(db: AppDatabase): ExerciseRecord[] {
  const rows = db
    .select()
    .from(exercises)
    .orderBy(asc(exercises.name_de))
    .all();

  return rows.map(mapExerciseRow);
}

export function getExerciseById(
  db: AppDatabase,
  exerciseId: string
): ExerciseRecord | null {
  const row = db
    .select()
    .from(exercises)
    .where(eq(exercises.exercise_id, exerciseId))
    .get();

  return row ? mapExerciseRow(row) : null;
}

export function getExercisesByFilter(
  db: AppDatabase,
  filter: ExerciseFilter
): ExerciseRecord[] {
  const baseRows = filter.category
    ? db
        .select()
        .from(exercises)
        .where(eq(exercises.category, filter.category))
        .orderBy(asc(exercises.name_de))
        .all()
    : db.select().from(exercises).orderBy(asc(exercises.name_de)).all();

  const normalizedExcluded = new Set(
    (filter.excludeContraindications ?? []).map((item) =>
      item.trim().toLowerCase()
    )
  );
  const normalizedSearch = filter.searchQuery?.trim().toLowerCase() ?? "";

  return baseRows.map(mapExerciseRow).filter((exercise) => {
    if (filter.goal && !exercise.goals.includes(filter.goal)) {
      return false;
    }

    if (
      filter.maxDifficulty !== undefined &&
      exercise.difficulty > filter.maxDifficulty
    ) {
      return false;
    }

    if (normalizedExcluded.size > 0) {
      const hasConflict = exercise.contraindications.some((contra) =>
        normalizedExcluded.has(contra.trim().toLowerCase())
      );
      if (hasConflict) {
        return false;
      }
    }

    if (normalizedSearch.length > 0) {
      const haystack = [
        exercise.name_de,
        exercise.name_sanskrit ?? "",
        ...exercise.target_areas,
      ]
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(normalizedSearch)) {
        return false;
      }
    }

    return true;
  });
}

export function getProgressionsForExercise(
  db: AppDatabase,
  exerciseId: string
): ProgressionRecord[] {
  return db
    .select()
    .from(progressions)
    .where(eq(progressions.exercise_id, exerciseId))
    .orderBy(asc(progressions.week_number))
    .all();
}

export function getCourseTemplates(
  db: AppDatabase,
  weekNumber?: number
): CourseTemplateRecord[] {
  const rows =
    weekNumber !== undefined
      ? db
          .select()
          .from(course_templates)
          .where(eq(course_templates.week_number, weekNumber))
          .orderBy(asc(course_templates.template_id))
          .all()
      : db
          .select()
          .from(course_templates)
          .orderBy(
            asc(course_templates.week_number),
            asc(course_templates.template_id)
          )
          .all();

  return rows.map((row) => ({
    template_id: row.template_id,
    week_number: row.week_number,
    session_focus: row.session_focus,
    exercise_ids: parseStringArray(row.exercise_ids_json),
  }));
}

export function getTimerPresets(
  db: AppDatabase,
  options?: { onlyDefaults?: boolean }
): TimerPresetRecord[] {
  const rows = options?.onlyDefaults
    ? db
        .select()
        .from(custom_timer_presets)
        .where(eq(custom_timer_presets.is_default, true))
        .orderBy(asc(custom_timer_presets.preset_id))
        .all()
    : db
        .select()
        .from(custom_timer_presets)
        .orderBy(
          desc(custom_timer_presets.is_default),
          asc(custom_timer_presets.label)
        )
        .all();

  return rows.map((row) => ({
    preset_id: row.preset_id,
    label: row.label,
    inhale_sec: row.inhale_sec,
    hold_in_sec: row.hold_in_sec,
    exhale_sec: row.exhale_sec,
    hold_out_sec: row.hold_out_sec,
    target_type: row.target_type,
    target_value: row.target_value,
    is_default: row.is_default,
  }));
}
