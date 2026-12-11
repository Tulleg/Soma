import { z } from "zod";

export const ALLOWED_CATEGORIES = [
  "asana",
  "pranayama",
  "bandha",
  "warmup",
  "relaxation",
] as const;

export const ALLOWED_GOALS = [
  "stress_relief",
  "sleep",
  "core_stability",
  "mobility",
  "male_stamina",
  "general_wellbeing",
] as const;

export const ALLOWED_SESSION_MODES = [
  "plan",
  "single_exercise",
  "free_timer",
] as const;

export const ALLOWED_SESSION_STATUSES = [
  "idle",
  "running",
  "paused",
  "completed",
] as const;

export const ALLOWED_TIMER_TARGET_TYPES = ["minutes", "rounds"] as const;

export const ALLOWED_SESSION_MINUTES = [10, 20, 30] as const;

export const ALLOWED_USER_LEVELS = [1, 2, 3] as const;

export const SNAKE_CASE_REGEX = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
export const BREATH_RATIO_REGEX = /^(\d+)-(\d+)-(\d+)(?:-(\d+))?$/;

export const ExerciseCategorySchema = z.enum(ALLOWED_CATEGORIES);
export type ExerciseCategory = z.infer<typeof ExerciseCategorySchema>;

export const GoalSchema = z.enum(ALLOWED_GOALS);
export type Goal = z.infer<typeof GoalSchema>;

export const SessionModeSchema = z.enum(ALLOWED_SESSION_MODES);
export type SessionMode = z.infer<typeof SessionModeSchema>;

export const SessionStatusSchema = z.enum(ALLOWED_SESSION_STATUSES);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const TimerTargetTypeSchema = z.enum(ALLOWED_TIMER_TARGET_TYPES);
export type TimerTargetType = z.infer<typeof TimerTargetTypeSchema>;

export const BreathRatioSchema = z
  .string()
  .regex(
    BREATH_RATIO_REGEX,
    "breath_ratio muss dem Format '<ein>-<halten>-<aus>' oder '<ein>-<halten>-<aus>-<leer>' entsprechen."
  )
  .refine((value) => {
    const match = BREATH_RATIO_REGEX.exec(value);
    if (!match) return false;
    const inhale = Number.parseInt(match[1], 10);
    const exhale = Number.parseInt(match[3], 10);
    return inhale > 0 && exhale > 0;
  }, "Einatmen und Ausatmen in breath_ratio müssen größer als 0 sein.");

export const NonEmptyStringSchema = z.string().trim().min(1);

export const SnakeCaseIdSchema = z
  .string()
  .regex(SNAKE_CASE_REGEX, "ID muss gültiges snake_case sein.");

export const ExerciseSchema = z.object({
  exercise_id: SnakeCaseIdSchema,
  name_de: NonEmptyStringSchema,
  name_sanskrit: z.string().trim().min(1).nullable(),
  category: ExerciseCategorySchema,
  goals: z.array(GoalSchema).min(1),
  target_areas: z.array(NonEmptyStringSchema).min(1),
  difficulty: z.number().int().min(1).max(5),
  contraindications: z.array(SnakeCaseIdSchema),
  anatomical_cues: z.array(NonEmptyStringSchema).min(1),
  audio_asset_key: SnakeCaseIdSchema,
  animation_asset_key: SnakeCaseIdSchema.optional(),
});
export type ExerciseInput = z.infer<typeof ExerciseSchema>;

export const ProgressionSchema = z.object({
  exercise_id: SnakeCaseIdSchema,
  week_number: z.number().int().min(1),
  duration_seconds: z.number().int().min(1),
  breath_ratio: BreathRatioSchema.nullable(),
});
export type ProgressionInput = z.infer<typeof ProgressionSchema>;

export const CourseTemplateSchema = z.object({
  template_id: SnakeCaseIdSchema,
  week_number: z.number().int().min(1),
  session_focus: NonEmptyStringSchema,
  exercise_ids: z.array(SnakeCaseIdSchema).min(1),
});
export type CourseTemplateInput = z.infer<typeof CourseTemplateSchema>;

export const KnowledgeBaseSchema = z
  .object({
    schema_version: z.literal("1.0.0"),
    exercises: z.array(ExerciseSchema).min(1),
    progressions: z.array(ProgressionSchema),
    course_templates: z.array(CourseTemplateSchema),
  })
  .superRefine((data, ctx) => {
    const exerciseIds = new Set<string>();
    data.exercises.forEach((exercise, idx) => {
      if (exerciseIds.has(exercise.exercise_id)) {
        ctx.addIssue({
          code: "custom",
          path: ["exercises", idx, "exercise_id"],
          message: `Doppelte exercise_id '${exercise.exercise_id}'.`,
        });
      }
      exerciseIds.add(exercise.exercise_id);
    });

    const seenProgressionPairs = new Set<string>();
    data.progressions.forEach((progression, idx) => {
      if (!exerciseIds.has(progression.exercise_id)) {
        ctx.addIssue({
          code: "custom",
          path: ["progressions", idx, "exercise_id"],
          message: `Unbekannte exercise_id '${progression.exercise_id}' in progressions.`,
        });
      }
      const pairKey = `${progression.exercise_id}:${progression.week_number}`;
      if (seenProgressionPairs.has(pairKey)) {
        ctx.addIssue({
          code: "custom",
          path: ["progressions", idx, "week_number"],
          message: `Doppelte Progression für '${pairKey}'.`,
        });
      }
      seenProgressionPairs.add(pairKey);
    });

    const seenTemplateIds = new Set<string>();
    data.course_templates.forEach((template, idx) => {
      if (seenTemplateIds.has(template.template_id)) {
        ctx.addIssue({
          code: "custom",
          path: ["course_templates", idx, "template_id"],
          message: `Doppelte template_id '${template.template_id}'.`,
        });
      }
      seenTemplateIds.add(template.template_id);

      template.exercise_ids.forEach((refId, refIdx) => {
        if (!exerciseIds.has(refId)) {
          ctx.addIssue({
            code: "custom",
            path: ["course_templates", idx, "exercise_ids", refIdx],
            message: `Unbekannte exercise_id '${refId}' in course_templates.`,
          });
        }
      });
    });
  });

export type KnowledgeBase = z.infer<typeof KnowledgeBaseSchema>;

export const CustomTimerPresetSchema = z.object({
  preset_id: SnakeCaseIdSchema,
  label: NonEmptyStringSchema,
  inhale_sec: z.number().int().min(1).max(60),
  hold_in_sec: z.number().int().min(0).max(60),
  exhale_sec: z.number().int().min(1).max(60),
  hold_out_sec: z.number().int().min(0).max(60),
  target_type: TimerTargetTypeSchema,
  target_value: z.number().int().min(1).max(120),
  is_default: z.boolean(),
});
export type CustomTimerPresetInput = z.infer<typeof CustomTimerPresetSchema>;

export const SessionMinutesSchema = z.union([
  z.literal(10),
  z.literal(20),
  z.literal(30),
]);
export type SessionMinutes = z.infer<typeof SessionMinutesSchema>;

export const UserLevelSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type UserLevel = z.infer<typeof UserLevelSchema>;

export const IsoTimestampSchema = z
  .string()
  .trim()
  .min(1, "Zeitstempel darf nicht leer sein.")
  .refine(
    (value) => !Number.isNaN(Date.parse(value)),
    "Zeitstempel muss ein gültiger ISO-8601-Wert sein."
  );

export const UserProfileInputSchema = z.object({
  goals: z.array(GoalSchema).min(1, "Bitte wähle mindestens ein Hauptziel."),
  sessionMinutes: SessionMinutesSchema,
  level: UserLevelSchema,
  contraindications: z.array(SnakeCaseIdSchema),
  disclaimerAcceptedAt: IsoTimestampSchema,
});
export type UserProfileInput = z.infer<typeof UserProfileInputSchema>;

export const ALLOWED_PLAN_GENERATOR_MODES = [
  "llm",
  "offline_fallback",
] as const;

export const PlanGeneratorModeSchema = z.enum(ALLOWED_PLAN_GENERATOR_MODES);
export type PlanGeneratorMode = z.infer<typeof PlanGeneratorModeSchema>;

export const GeneratePlanRequestSchema = z.object({
  goals: z
    .array(GoalSchema)
    .min(1, "Mindestens ein Ziel (goals) muss angegeben werden.")
    .transform((items) => Array.from(new Set(items))),
  sessionMinutes: SessionMinutesSchema,
  level: UserLevelSchema,
  contraindications: z
    .array(
      z
        .string()
        .trim()
        .min(1, "Kontraindikationen dürfen keine leeren Einträge enthalten.")
    )
    .default([])
    .transform((items) => Array.from(new Set(items))),
});
export type GeneratePlanRequest = z.infer<typeof GeneratePlanRequestSchema>;

export const PlanBlockSchema = z.object({
  exercise_id: SnakeCaseIdSchema,
  duration_seconds: z.number().int().min(30).max(3600),
  breath_ratio: BreathRatioSchema.nullable(),
});
export type PlanBlock = z.infer<typeof PlanBlockSchema>;

export const PlanSessionSchema = z.object({
  session_id: SnakeCaseIdSchema,
  day_of_week: z.number().int().min(1).max(7),
  title: NonEmptyStringSchema,
  focus: NonEmptyStringSchema,
  estimated_minutes: z.number().int().min(1).max(90),
  blocks: z.array(PlanBlockSchema).min(1),
});
export type PlanSession = z.infer<typeof PlanSessionSchema>;

export const PlanWeekSchema = z.object({
  week_number: z.number().int().min(1).max(12),
  week_focus: NonEmptyStringSchema,
  progression_note: NonEmptyStringSchema,
  sessions: z.array(PlanSessionSchema).min(1),
});
export type PlanWeek = z.infer<typeof PlanWeekSchema>;

export const PlanProfileSummarySchema = z.object({
  goals: z.array(GoalSchema).min(1),
  session_minutes: SessionMinutesSchema,
  level: UserLevelSchema,
  applied_contraindications: z.array(z.string()),
});
export type PlanProfileSummary = z.infer<typeof PlanProfileSummarySchema>;

export const GeneratedPlanSchema = z
  .object({
    plan_id: SnakeCaseIdSchema,
    created_at: IsoTimestampSchema,
    total_weeks: z.number().int().min(1).max(12),
    current_week: z.number().int().min(1).max(12),
    profile_summary: PlanProfileSummarySchema,
    generator_mode: PlanGeneratorModeSchema,
    weeks: z.array(PlanWeekSchema).min(1),
  })
  .superRefine((data, ctx) => {
    if (data.weeks.length !== data.total_weeks) {
      ctx.addIssue({
        code: "custom",
        path: ["weeks"],
        message: `Anzahl der Wochen (${data.weeks.length}) muss total_weeks (${data.total_weeks}) entsprechen.`,
      });
    }
    if (data.current_week > data.total_weeks) {
      ctx.addIssue({
        code: "custom",
        path: ["current_week"],
        message: `current_week (${data.current_week}) darf total_weeks (${data.total_weeks}) nicht überschreiten.`,
      });
    }

    const seenSessionIds = new Set<string>();
    data.weeks.forEach((week, weekIdx) => {
      const expectedWeekNumber = weekIdx + 1;
      if (week.week_number !== expectedWeekNumber) {
        ctx.addIssue({
          code: "custom",
          path: ["weeks", weekIdx, "week_number"],
          message: `Woche an Index ${weekIdx} muss week_number ${expectedWeekNumber} haben.`,
        });
      }
      week.sessions.forEach((session, sessionIdx) => {
        if (seenSessionIds.has(session.session_id)) {
          ctx.addIssue({
            code: "custom",
            path: ["weeks", weekIdx, "sessions", sessionIdx, "session_id"],
            message: `Doppelte session_id '${session.session_id}'.`,
          });
        }
        seenSessionIds.add(session.session_id);
      });
    });
  });
export type GeneratedPlan = z.infer<typeof GeneratedPlanSchema>;
