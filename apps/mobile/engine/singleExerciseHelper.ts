import type { ExerciseRecord, ProgressionRecord } from "@/db/queries";
import type { ExerciseCategory, Goal } from "@/db/validation";

import { formatBreathRatio, parseBreathRatio } from "./breathParser";
import type { SessionDefinition } from "./sessionMachine";

export const SINGLE_EXERCISE_DURATION_OPTIONS = [3, 5, 10] as const;

export const SINGLE_EXERCISE_DURATION_LIMITS = {
  minMinutes: 1,
  maxMinutes: 120,
} as const;

export const EXERCISE_CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  pranayama: "Pranayama",
  bandha: "Beckenboden / Bandha",
  asana: "Asana",
  relaxation: "Entspannung",
  warmup: "Aufwärmen",
};

export const EXERCISE_GOAL_LABELS: Record<Goal, string> = {
  stress_relief: "Stressabbau",
  sleep: "Schlaf",
  mobility: "Mobilität",
  core_stability: "Rumpf & Balance",
  male_stamina: "Ausdauer & Kontrolle",
  general_wellbeing: "Allgemeines Wohlbefinden",
};

export interface CategoryFilterChipOption {
  value: ExerciseCategory | null;
  label: string;
}

export interface GoalFilterChipOption {
  value: Goal | null;
  label: string;
}

export const CATEGORY_FILTER_CHIPS: readonly CategoryFilterChipOption[] = [
  { value: null, label: "Alle" },
  { value: "pranayama", label: "Pranayama" },
  { value: "bandha", label: "Beckenboden / Bandha" },
  { value: "asana", label: "Asana" },
  { value: "relaxation", label: "Entspannung" },
];

export const GOAL_FILTER_CHIPS: readonly GoalFilterChipOption[] = [
  { value: null, label: "Alle" },
  { value: "stress_relief", label: "Stressabbau" },
  { value: "sleep", label: "Schlaf" },
  { value: "mobility", label: "Mobilität" },
  { value: "core_stability", label: "Rumpf & Balance" },
  { value: "male_stamina", label: "Ausdauer & Kontrolle" },
];

const DIFFICULTY_TEXT: Record<number, string> = {
  1: "Einstieg",
  2: "Basis",
  3: "Mittel",
  4: "Fortgeschritten",
  5: "Anspruchsvoll",
};

const MEDICAL_ACRONYMS: Record<string, string> = {
  hws: "HWS",
  lws: "LWS",
  bws: "BWS",
  copd: "COPD",
};

export interface BuildSingleExerciseSessionOptions {
  exercise: ExerciseRecord;
  durationMinutes: number;
  breathRatio?: string | null;
  sessionId?: string;
}

/**
 * Formatiert eine Übungs-Kategorie gemäß DESIGN_SYSTEM.md & Play-Store-Compliance.
 */
export function formatCategoryLabel(category: ExerciseCategory): string {
  return EXERCISE_CATEGORY_LABELS[category];
}

/**
 * Formatiert ein Übungsziel gemäß DESIGN_SYSTEM.md & Play-Store-Compliance.
 */
export function formatGoalLabel(goal: Goal): string {
  return EXERCISE_GOAL_LABELS[goal];
}

/**
 * Formatiert den Schwierigkeitsgrad (1–5) sachlich für Katalog & Detailansicht.
 */
export function formatDifficultyLabel(difficulty: number): string {
  const clamped = Math.min(5, Math.max(1, Math.round(difficulty)));
  return `Stufe ${clamped}/5 · ${DIFFICULTY_TEXT[clamped]}`;
}

/**
 * Formatiert einen Kontraindikations-Slug (snake_case) in gut lesbaren deutschen Text.
 */
export function formatContraindicationLabel(slug: string): string {
  const trimmed = slug.trim();
  if (trimmed.length === 0) {
    return "";
  }

  const words = trimmed
    .split("_")
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (MEDICAL_ACRONYMS[lower]) {
        return MEDICAL_ACRONYMS[lower];
      }
      return lower
        .replace(/ae/g, "ä")
        .replace(/oe/g, "ö")
        .replace(/ue/g, "ü");
    });

  if (words.length === 0) {
    return "";
  }

  const [first, ...rest] = words;
  const capitalizedFirst =
    first === first.toUpperCase()
      ? first
      : first.charAt(0).toUpperCase() + first.slice(1);

  return [capitalizedFirst, ...rest].join(" ");
}

/**
 * Ermittelt das passende `breath_ratio` aus der niedrigsten Progressionsstufe
 * einer Übung (kleinste `week_number`), falls vorhanden.
 */
export function resolveInitialBreathRatio(
  progressions: readonly ProgressionRecord[]
): string | null {
  if (progressions.length === 0) {
    return null;
  }

  const sorted = [...progressions].sort(
    (a, b) => a.week_number - b.week_number
  );

  return sorted[0]?.breath_ratio ?? null;
}

/**
 * Reine Hilfsfunktion: Baut aus einer Übung aus SQLite, der gewählten Dauer
 * in Minuten (z. B. 3, 5 oder 10 Min.) und optionalem `breath_ratio` ein
 * valides `SessionDefinition`-Objekt für den Session-Player im Modus `"single_exercise"`.
 */
export function buildSingleExerciseSession(
  options: BuildSingleExerciseSessionOptions
): SessionDefinition {
  const { exercise, durationMinutes, breathRatio, sessionId } = options;

  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes < SINGLE_EXERCISE_DURATION_LIMITS.minMinutes ||
    durationMinutes > SINGLE_EXERCISE_DURATION_LIMITS.maxMinutes
  ) {
    throw new Error(
      `Die Dauer muss eine ganze Zahl zwischen ${SINGLE_EXERCISE_DURATION_LIMITS.minMinutes} und ${SINGLE_EXERCISE_DURATION_LIMITS.maxMinutes} Minuten sein.`
    );
  }

  let normalizedBreathRatio: string | null = null;
  if (breathRatio !== undefined && breathRatio !== null) {
    const parsed = parseBreathRatio(breathRatio);
    if (!parsed) {
      throw new Error(`Ungültiges breath_ratio-Format: '${breathRatio}'.`);
    }
    normalizedBreathRatio = formatBreathRatio(parsed);
  }

  const durationSeconds = durationMinutes * 60;
  const resolvedSessionId =
    sessionId ?? `single_${exercise.exercise_id}_${durationMinutes}m`;

  return {
    sessionId: resolvedSessionId,
    mode: "single_exercise",
    title: exercise.name_de,
    transitionDurationSeconds: 0,
    blocks: [
      {
        blockId: `${exercise.exercise_id}_single_0`,
        exerciseId: exercise.exercise_id,
        category: exercise.category,
        nameDe: exercise.name_de,
        nameSanskrit: exercise.name_sanskrit,
        durationSeconds,
        breathRatio: normalizedBreathRatio,
        anatomicalCues: [...exercise.anatomical_cues],
        audioAssetKey: exercise.audio_asset_key,
      },
    ],
  };
}
