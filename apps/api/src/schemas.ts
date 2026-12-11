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

export const ALLOWED_SESSION_MINUTES = [10, 20, 30] as const;

export const ALLOWED_USER_LEVELS = [1, 2, 3] as const;

export const SNAKE_CASE_REGEX = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
export const BREATH_RATIO_REGEX = /^(\d+)-(\d+)-(\d+)(?:-(\d+))?$/;

export const ExerciseCategorySchema = z.enum(ALLOWED_CATEGORIES);
export type ExerciseCategory = z.infer<typeof ExerciseCategorySchema>;

export const GoalSchema = z.enum(ALLOWED_GOALS);
export type Goal = z.infer<typeof GoalSchema>;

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

export const NonEmptyStringSchema = z.string().trim().min(1);

export const SnakeCaseIdSchema = z
  .string()
  .regex(SNAKE_CASE_REGEX, "ID muss gültiges snake_case sein.");

export const BreathRatioSchema = z
  .string()
  .regex(
    BREATH_RATIO_REGEX,
    "breath_ratio muss dem Format '<ein>-<halten>-<aus>' oder '<ein>-<halten>-<aus>-<leer>' entsprechen."
  )
  .refine((value) => {
    const match = BREATH_RATIO_REGEX.exec(value);
    if (!match) return false;
    const inhale = Number.parseInt(match[1] ?? "0", 10);
    const exhale = Number.parseInt(match[3] ?? "0", 10);
    return inhale > 0 && exhale > 0;
  }, "Einatmen und Ausatmen in breath_ratio müssen größer als 0 sein.");

export const IsoTimestampSchema = z
  .string()
  .trim()
  .min(1, "Zeitstempel darf nicht leer sein.")
  .refine(
    (value) => !Number.isNaN(Date.parse(value)),
    "Zeitstempel muss ein gültiger ISO-8601-Wert sein."
  );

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
export type Exercise = z.infer<typeof ExerciseSchema>;

export const ProgressionSchema = z.object({
  exercise_id: SnakeCaseIdSchema,
  week_number: z.number().int().min(1),
  duration_seconds: z.number().int().min(1),
  breath_ratio: BreathRatioSchema.nullable(),
});
export type Progression = z.infer<typeof ProgressionSchema>;

export const CourseTemplateSchema = z.object({
  template_id: SnakeCaseIdSchema,
  week_number: z.number().int().min(1),
  session_focus: NonEmptyStringSchema,
  exercise_ids: z.array(SnakeCaseIdSchema).min(1),
});
export type CourseTemplate = z.infer<typeof CourseTemplateSchema>;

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
          code: z.ZodIssueCode.custom,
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
          code: z.ZodIssueCode.custom,
          path: ["progressions", idx, "exercise_id"],
          message: `Unbekannte exercise_id '${progression.exercise_id}' in progressions.`,
        });
      }
      const pairKey = `${progression.exercise_id}:${progression.week_number}`;
      if (seenProgressionPairs.has(pairKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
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
          code: z.ZodIssueCode.custom,
          path: ["course_templates", idx, "template_id"],
          message: `Doppelte template_id '${template.template_id}'.`,
        });
      }
      seenTemplateIds.add(template.template_id);

      template.exercise_ids.forEach((refId, refIdx) => {
        if (!exerciseIds.has(refId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["course_templates", idx, "exercise_ids", refIdx],
            message: `Unbekannte exercise_id '${refId}' in course_templates.`,
          });
        }
      });
    });
  });
export type KnowledgeBase = z.infer<typeof KnowledgeBaseSchema>;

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
  week_number: z.number().int().min(1).max(4),
  week_focus: NonEmptyStringSchema,
  progression_note: NonEmptyStringSchema,
  sessions: z.array(PlanSessionSchema).min(1),
});
export type PlanWeek = z.infer<typeof PlanWeekSchema>;

function validateWeeksStructure(
  weeks: readonly PlanWeek[],
  ctx: z.RefinementCtx
): void {
  const seenSessionIds = new Set<string>();
  weeks.forEach((week, weekIdx) => {
    const expectedWeekNumber = weekIdx + 1;
    if (week.week_number !== expectedWeekNumber) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["weeks", weekIdx, "week_number"],
        message: `Woche an Index ${weekIdx} muss week_number ${expectedWeekNumber} haben.`,
      });
    }
    week.sessions.forEach((session, sessionIdx) => {
      if (seenSessionIds.has(session.session_id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["weeks", weekIdx, "sessions", sessionIdx, "session_id"],
          message: `Doppelte session_id '${session.session_id}'.`,
        });
      }
      seenSessionIds.add(session.session_id);
    });
  });
}

export const LlmPlanDraftSchema = z
  .object({
    weeks: z.array(PlanWeekSchema).length(4),
  })
  .superRefine((data, ctx) => {
    validateWeeksStructure(data.weeks, ctx);
  });
export type LlmPlanDraft = z.infer<typeof LlmPlanDraftSchema>;

export const GeneratedPlanSchema = z
  .object({
    plan_id: SnakeCaseIdSchema,
    created_at: IsoTimestampSchema,
    total_weeks: z.literal(4),
    current_week: z.literal(1),
    profile_summary: z.object({
      goals: z.array(GoalSchema).min(1),
      session_minutes: SessionMinutesSchema,
      level: UserLevelSchema,
      applied_contraindications: z.array(z.string()),
    }),
    generator_mode: z.enum(["llm", "offline_fallback"]),
    weeks: z.array(PlanWeekSchema).length(4),
  })
  .superRefine((data, ctx) => {
    validateWeeksStructure(data.weeks, ctx);
  });
export type GeneratedPlan = z.infer<typeof GeneratedPlanSchema>;
