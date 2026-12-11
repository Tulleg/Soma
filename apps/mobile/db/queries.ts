import { and, asc, desc, eq, sql } from "drizzle-orm";

import {
  course_templates,
  custom_timer_presets,
  exercises,
  progressions,
  user_plans,
  user_profile,
} from "./schema";
import type { AppDatabase } from "./seed";
import {
  CustomTimerPresetSchema,
  GeneratedPlanSchema,
  UserProfileInputSchema,
  type ExerciseCategory,
  type GeneratedPlan,
  type Goal,
  type SessionMinutes,
  type TimerTargetType,
  type UserLevel,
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

export interface UserProfileRecord {
  id: number;
  goals: Goal[];
  session_minutes: SessionMinutes;
  level: UserLevel;
  contraindications: string[];
  disclaimer_accepted_at: string;
}

export interface SaveUserProfileInput {
  goals: readonly Goal[];
  sessionMinutes: SessionMinutes;
  level: UserLevel;
  contraindications: readonly string[];
  disclaimerAcceptedAt: string;
}

export interface UserPlanRecord {
  plan_id: string;
  created_at: string;
  total_weeks: number;
  current_week: number;
  plan: GeneratedPlan;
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

export function getAllProgressions(db: AppDatabase): ProgressionRecord[] {
  return db
    .select()
    .from(progressions)
    .orderBy(asc(progressions.exercise_id), asc(progressions.week_number))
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

export interface SaveCustomTimerPresetInput {
  preset_id?: string;
  label: string;
  inhale_sec: number;
  hold_in_sec: number;
  exhale_sec: number;
  hold_out_sec: number;
  target_type: TimerTargetType;
  target_value: number;
}

function slugifyPresetLabel(label: string): string {
  const normalized = label
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return normalized.length > 0 ? normalized : "preset";
}

function buildUniqueCustomPresetId(db: AppDatabase, label: string): string {
  const baseId = `custom_${slugifyPresetLabel(label)}`;
  const existing = db
    .select({ preset_id: custom_timer_presets.preset_id })
    .from(custom_timer_presets)
    .all();
  const takenIds = new Set(existing.map((row) => row.preset_id));

  if (!takenIds.has(baseId)) {
    return baseId;
  }

  let suffix = 2;
  while (takenIds.has(`${baseId}_${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}_${suffix}`;
}

/**
 * Speichert ein benutzerdefiniertes Atemtimer-Preset (immer mit `is_default: false`)
 * nach strenger Zod-Validierung in SQLite (`custom_timer_presets`).
 */
export function saveCustomTimerPreset(
  db: AppDatabase,
  input: SaveCustomTimerPresetInput
): TimerPresetRecord {
  const trimmedLabel = input.label.trim();
  const presetId =
    input.preset_id?.trim() || buildUniqueCustomPresetId(db, trimmedLabel);

  const existing = db
    .select()
    .from(custom_timer_presets)
    .where(eq(custom_timer_presets.preset_id, presetId))
    .get();

  if (existing?.is_default) {
    throw new Error(
      `Standard-Preset '${presetId}' darf nicht überschrieben werden.`
    );
  }

  const validated = CustomTimerPresetSchema.parse({
    preset_id: presetId,
    label: trimmedLabel,
    inhale_sec: input.inhale_sec,
    hold_in_sec: input.hold_in_sec,
    exhale_sec: input.exhale_sec,
    hold_out_sec: input.hold_out_sec,
    target_type: input.target_type,
    target_value: input.target_value,
    is_default: false,
  });

  db.insert(custom_timer_presets)
    .values(validated)
    .onConflictDoUpdate({
      target: custom_timer_presets.preset_id,
      set: {
        label: validated.label,
        inhale_sec: validated.inhale_sec,
        hold_in_sec: validated.hold_in_sec,
        exhale_sec: validated.exhale_sec,
        hold_out_sec: validated.hold_out_sec,
        target_type: validated.target_type,
        target_value: validated.target_value,
        is_default: false,
      },
    })
    .run();

  return validated;
}

/**
 * Löscht ein eigenes Atemtimer-Preset aus SQLite.
 * Standard-Presets (`is_default: true`) sind geschützt und werden niemals gelöscht.
 * Gibt `true` zurück, wenn ein eigenes Preset entfernt wurde, sonst `false`.
 */
export function deleteCustomTimerPreset(
  db: AppDatabase,
  presetId: string
): boolean {
  const existing = db
    .select()
    .from(custom_timer_presets)
    .where(eq(custom_timer_presets.preset_id, presetId))
    .get();

  if (!existing || existing.is_default) {
    return false;
  }

  db.delete(custom_timer_presets)
    .where(
      and(
        eq(custom_timer_presets.preset_id, presetId),
        eq(custom_timer_presets.is_default, false)
      )
    )
    .run();

  return true;
}

function safeParseStringArray(rawJson: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      return null;
    }
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return null;
  }
}

function deduplicateOrdered<T>(items: readonly T[]): T[] {
  const seen = new Set<T>();
  const result: T[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

/**
 * Liest das aktuelle Nutzerprofil aus `user_profile` (oder `null`, falls noch
 * kein Onboarding vollständig abgeschlossen wurde).
 */
export function getUserProfile(db: AppDatabase): UserProfileRecord | null {
  const row = db
    .select()
    .from(user_profile)
    .orderBy(asc(user_profile.id))
    .get();

  if (!row || !row.disclaimer_accepted_at) {
    return null;
  }

  const parsedGoals = safeParseStringArray(row.goals_json);
  const parsedContraindications = safeParseStringArray(
    row.contraindications_json
  );
  if (!parsedGoals || !parsedContraindications) {
    return null;
  }

  const validated = UserProfileInputSchema.safeParse({
    goals: parsedGoals,
    sessionMinutes: row.session_minutes,
    level: row.level,
    contraindications: parsedContraindications,
    disclaimerAcceptedAt: row.disclaimer_accepted_at,
  });

  if (!validated.success) {
    return null;
  }

  return {
    id: row.id,
    goals: deduplicateOrdered(validated.data.goals),
    session_minutes: validated.data.sessionMinutes,
    level: validated.data.level,
    contraindications: deduplicateOrdered(validated.data.contraindications),
    disclaimer_accepted_at: validated.data.disclaimerAcceptedAt,
  };
}

/**
 * Speichert oder aktualisiert das lokale Nutzerprofil in `user_profile`
 * nach strenger Zod-Validierung gemäß DATA_CONTRACT.md & Play-Store-Compliance.
 */
export function saveUserProfile(
  db: AppDatabase,
  input: SaveUserProfileInput
): UserProfileRecord {
  const validated = UserProfileInputSchema.parse({
    goals: [...input.goals],
    sessionMinutes: input.sessionMinutes,
    level: input.level,
    contraindications: [...input.contraindications],
    disclaimerAcceptedAt: input.disclaimerAcceptedAt,
  });

  const goals = deduplicateOrdered(validated.goals);
  const contraindications = deduplicateOrdered(validated.contraindications);

  const payload = {
    goals_json: JSON.stringify(goals),
    session_minutes: validated.sessionMinutes,
    level: validated.level,
    contraindications_json: JSON.stringify(contraindications),
    disclaimer_accepted_at: validated.disclaimerAcceptedAt,
  };

  const existing = db
    .select({ id: user_profile.id })
    .from(user_profile)
    .orderBy(asc(user_profile.id))
    .get();

  if (existing) {
    db.update(user_profile)
      .set(payload)
      .where(eq(user_profile.id, existing.id))
      .run();

    return {
      id: existing.id,
      goals,
      session_minutes: validated.sessionMinutes,
      level: validated.level,
      contraindications,
      disclaimer_accepted_at: validated.disclaimerAcceptedAt,
    };
  }

  db.insert(user_profile).values(payload).run();

  const saved = getUserProfile(db);
  if (!saved) {
    throw new Error("Nutzerprofil konnte nach dem Speichern nicht geladen werden.");
  }

  return saved;
}

function parseUserPlanRow(
  row: typeof user_plans.$inferSelect
): UserPlanRecord | null {
  try {
    const rawParsed: unknown = JSON.parse(row.plan_json);
    const validated = GeneratedPlanSchema.safeParse(rawParsed);
    if (!validated.success) {
      return null;
    }

    const totalWeeks = Math.max(1, validated.data.total_weeks);
    const safeCurrentWeek = Math.min(
      totalWeeks,
      Math.max(1, Math.floor(row.current_week))
    );

    const syncedPlan: GeneratedPlan = {
      ...validated.data,
      plan_id: row.plan_id,
      created_at: row.created_at,
      total_weeks: totalWeeks,
      current_week: safeCurrentWeek,
    };

    return {
      plan_id: row.plan_id,
      created_at: row.created_at,
      total_weeks: totalWeeks,
      current_week: safeCurrentWeek,
      plan: syncedPlan,
    };
  } catch {
    return null;
  }
}

/**
 * Speichert einen Zod-validierten Mehrwochenplan in SQLite (`user_plans`).
 * Bei erneutem Speichern derselben `plan_id` wird der Datensatz atomar aktualisiert.
 */
export function saveUserPlan(
  db: AppDatabase,
  plan: GeneratedPlan
): UserPlanRecord {
  const validated = GeneratedPlanSchema.parse(plan);

  const rowPayload = {
    plan_id: validated.plan_id,
    created_at: validated.created_at,
    total_weeks: validated.total_weeks,
    current_week: validated.current_week,
    plan_json: JSON.stringify(validated),
  };

  db.insert(user_plans)
    .values(rowPayload)
    .onConflictDoUpdate({
      target: user_plans.plan_id,
      set: {
        created_at: rowPayload.created_at,
        total_weeks: rowPayload.total_weeks,
        current_week: rowPayload.current_week,
        plan_json: rowPayload.plan_json,
      },
    })
    .run();

  return {
    plan_id: validated.plan_id,
    created_at: validated.created_at,
    total_weeks: validated.total_weeks,
    current_week: validated.current_week,
    plan: validated,
  };
}

/**
 * Liefert den zuletzt erstellten, aktiven Wochenplan aus `user_plans`
 * (oder `null`, falls noch kein valider Plan existiert).
 */
export function getActiveUserPlan(db: AppDatabase): UserPlanRecord | null {
  const rows = db
    .select()
    .from(user_plans)
    .orderBy(desc(user_plans.created_at), desc(sql`rowid`))
    .all();

  for (const row of rows) {
    const parsed = parseUserPlanRow(row);
    if (parsed) {
      return parsed;
    }
  }

  return null;
}

/**
 * Lädt einen konkreten Wochenplan anhand seiner `plan_id` aus `user_plans`.
 */
export function getUserPlanById(
  db: AppDatabase,
  planId: string
): UserPlanRecord | null {
  const row = db
    .select()
    .from(user_plans)
    .where(eq(user_plans.plan_id, planId))
    .get();

  if (!row) {
    return null;
  }

  return parseUserPlanRow(row);
}

/**
 * Aktualisiert `current_week` (sicher gekappt auf `[1, total_weeks]`) für einen
 * gespeicherten Wochenplan in SQLite (`user_plans`) und synchronisiert `plan_json`.
 */
export function updateUserPlanCurrentWeek(
  db: AppDatabase,
  planId: string,
  nextWeek: number
): UserPlanRecord | null {
  const existing = getUserPlanById(db, planId);
  if (!existing) {
    return null;
  }

  const clampedWeek = Math.min(
    existing.total_weeks,
    Math.max(1, Math.floor(nextWeek))
  );

  const updatedPlan: GeneratedPlan = {
    ...existing.plan,
    current_week: clampedWeek,
  };

  db.update(user_plans)
    .set({
      current_week: clampedWeek,
      plan_json: JSON.stringify(updatedPlan),
    })
    .where(eq(user_plans.plan_id, planId))
    .run();

  return {
    ...existing,
    current_week: clampedWeek,
    plan: updatedPlan,
  };
}
