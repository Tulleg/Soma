import {
  getAllProgressions,
  getDatabase,
  getExerciseById,
  getProgressionsForExercise,
  getUserPlanById,
  updateUserPlanCurrentWeek,
  type AppDatabase,
  type PlanBlock,
  type PlanSession,
  type PlanWeek,
  type SessionMode,
  type UserPlanRecord,
} from "@/db";

import {
  DEFAULT_TRANSITION_SECONDS,
  type SessionBlock,
  type SessionDefinition,
} from "./sessionMachine";

export const DEFAULT_PROGRESSION_FALLBACK_DURATION_SECONDS = 120;
export const DEFAULT_WEEKLY_SESSION_TARGET = 3;

const PLAN_SESSION_ID_SEPARATOR = "__";

const GERMAN_DAY_LABELS: Readonly<Record<number, string>> = {
  1: "Montag",
  2: "Dienstag",
  3: "Mittwoch",
  4: "Donnerstag",
  5: "Freitag",
  6: "Samstag",
  7: "Sonntag",
};

export interface ProgressionEntryLike {
  readonly exercise_id: string;
  readonly week_number: number;
  readonly duration_seconds: number;
  readonly breath_ratio: string | null;
}

export interface SessionExerciseInput {
  readonly exercise_id: string;
  readonly duration_seconds?: number;
  readonly breath_ratio?: string | null;
}

export interface ProgressedSessionExercise {
  readonly exercise_id: string;
  readonly duration_seconds: number;
  readonly breath_ratio: string | null;
  readonly applied_week_number: number | null;
}

export interface SessionLogLike {
  readonly log_id?: string;
  readonly session_id: string;
  readonly mode: SessionMode;
  readonly completed_at: string;
  readonly actual_duration_seconds?: number;
}

export interface WeeklyProgressionResult {
  readonly planId: string;
  readonly previousWeek: number;
  readonly currentWeek: number;
  readonly totalWeeks: number;
  readonly completedInWeek: number;
  readonly weeklyTarget: number;
  readonly advanced: boolean;
  readonly planCompleted: boolean;
}

export interface EvaluateWeeklyProgressionOptions {
  readonly db?: AppDatabase;
  readonly weeklyTarget?: number;
}

export type PlanWeekStatus = "completed" | "current" | "upcoming";

export interface PlanWeekProgressSummary {
  readonly week: PlanWeek;
  readonly status: PlanWeekStatus;
  readonly completedSessionIds: readonly string[];
  readonly completedLogCount: number;
  readonly targetCount: number;
}

export interface PlanProgressSummary {
  readonly planRecord: UserPlanRecord;
  readonly weeks: readonly PlanWeekProgressSummary[];
  readonly currentWeekSummary: PlanWeekProgressSummary;
  readonly nextSession: PlanSession;
  readonly totalCompletedSessions: number;
  readonly totalPlannedSessions: number;
  readonly isPlanCompleted: boolean;
}

/**
 * Erzeugt eine eindeutige Session-ID für Plan-Einheiten (`<plan_id>__<session_id>`),
 * sodass pausierte Zustände und abgeschlossene Logs exakt ihrem Wochenplan zugeordnet werden.
 */
export function buildPlanSessionId(planId: string, sessionId: string): string {
  return `${planId}${PLAN_SESSION_ID_SEPARATOR}${sessionId}`;
}

/**
 * Zerlegt eine zusammengesetzte Plan-Session-ID wieder in `planId` und `sessionId`.
 */
export function parsePlanSessionId(
  rawSessionId: string
): { planId: string; sessionId: string } | null {
  const separatorIndex = rawSessionId.indexOf(PLAN_SESSION_ID_SEPARATOR);
  if (separatorIndex <= 0) {
    return null;
  }
  const planId = rawSessionId.slice(0, separatorIndex);
  const sessionId = rawSessionId.slice(
    separatorIndex + PLAN_SESSION_ID_SEPARATOR.length
  );
  if (!planId || !sessionId) {
    return null;
  }
  return { planId, sessionId };
}

/**
 * Wählt für jede Übung in einer Session die passende Progressionsstufe
 * (`duration_seconds` und `breath_ratio`) für `currentWeek` aus der Tabelle
 * `progressions`.
 *
 * Regel:
 * - Existiert für `currentWeek` kein exakter Eintrag, wird die höchste Stufe
 *   `<= currentWeek` gewählt.
 * - Existieren nur Einträge `> currentWeek`, wird die niedrigste verfügbare Stufe gewählt.
 * - Existiert gar kein Eintrag für die Übung, bleiben bestehende Werte (oder 120s / null) erhalten.
 */
export function applyProgressionToSession<T extends SessionExerciseInput>(
  exercises: readonly T[],
  progressions: readonly ProgressionEntryLike[],
  currentWeek: number
): Array<T & ProgressedSessionExercise> {
  const safeWeek =
    Number.isFinite(currentWeek) && currentWeek >= 1
      ? Math.floor(currentWeek)
      : 1;

  const grouped = new Map<string, ProgressionEntryLike[]>();
  for (const entry of progressions) {
    const bucket = grouped.get(entry.exercise_id);
    if (bucket) {
      bucket.push(entry);
    } else {
      grouped.set(entry.exercise_id, [entry]);
    }
  }

  for (const entries of grouped.values()) {
    entries.sort((a, b) => a.week_number - b.week_number);
  }

  return exercises.map((exercise) => {
    const entries = grouped.get(exercise.exercise_id);
    if (!entries || entries.length === 0) {
      return {
        ...exercise,
        duration_seconds:
          exercise.duration_seconds ??
          DEFAULT_PROGRESSION_FALLBACK_DURATION_SECONDS,
        breath_ratio: exercise.breath_ratio ?? null,
        applied_week_number: null,
      };
    }

    let matched: ProgressionEntryLike | undefined;
    for (const candidate of entries) {
      if (candidate.week_number <= safeWeek) {
        matched = candidate;
      } else {
        break;
      }
    }

    const chosen = matched ?? entries[0];
    return {
      ...exercise,
      duration_seconds: chosen.duration_seconds,
      breath_ratio: chosen.breath_ratio,
      applied_week_number: chosen.week_number,
    };
  });
}

function isLogOnOrAfterPlanCreation(
  logCompletedAt: string,
  planCreatedAt: string
): boolean {
  const logMs = Date.parse(logCompletedAt);
  const planMs = Date.parse(planCreatedAt);
  if (Number.isNaN(logMs) || Number.isNaN(planMs)) {
    return true;
  }
  return logMs >= planMs;
}

function extractMatchingPlanSessionId(
  logSessionId: string,
  planId: string,
  knownWeekSessionIds: ReadonlySet<string>
): string | null {
  if (knownWeekSessionIds.has(logSessionId)) {
    return logSessionId;
  }

  const parsed = parsePlanSessionId(logSessionId);
  if (
    parsed &&
    parsed.planId === planId &&
    knownWeekSessionIds.has(parsed.sessionId)
  ) {
    return parsed.sessionId;
  }

  return null;
}

/**
 * Reine, testbare Berechnung der Wochen-Progression ohne DB-Seiteneffekte.
 * Prüft ausschließlich Logs im Modus `"plan"`, die zur aktuellen Woche des Plans gehören.
 */
export function evaluateWeeklyProgressionForPlan(
  planRecord: UserPlanRecord,
  completedSessionLogs: readonly SessionLogLike[],
  weeklyTargetOverride?: number
): WeeklyProgressionResult {
  const previousWeek = Math.min(
    planRecord.total_weeks,
    Math.max(1, Math.floor(planRecord.current_week))
  );
  const currentWeekData =
    planRecord.plan.weeks.find((week) => week.week_number === previousWeek) ??
    planRecord.plan.weeks[previousWeek - 1];

  const weekSessionIds = new Set(
    (currentWeekData?.sessions ?? []).map((session) => session.session_id)
  );

  const weeklyTarget = Math.max(
    1,
    Math.floor(
      weeklyTargetOverride ??
        (currentWeekData?.sessions.length || DEFAULT_WEEKLY_SESSION_TARGET)
    )
  );

  let completedInWeek = 0;
  for (const log of completedSessionLogs) {
    if (log.mode !== "plan") {
      continue;
    }
    if (!isLogOnOrAfterPlanCreation(log.completed_at, planRecord.created_at)) {
      continue;
    }
    const matchedSessionId = extractMatchingPlanSessionId(
      log.session_id,
      planRecord.plan_id,
      weekSessionIds
    );
    if (matchedSessionId !== null) {
      completedInWeek += 1;
    }
  }

  const targetReached = completedInWeek >= weeklyTarget;
  const canAdvance = targetReached && previousWeek < planRecord.total_weeks;
  const nextWeek = canAdvance ? previousWeek + 1 : previousWeek;
  const planCompleted =
    targetReached && previousWeek >= planRecord.total_weeks;

  return {
    planId: planRecord.plan_id,
    previousWeek,
    currentWeek: nextWeek,
    totalWeeks: planRecord.total_weeks,
    completedInWeek,
    weeklyTarget,
    advanced: canAdvance,
    planCompleted,
  };
}

/**
 * Prüft nach Abschluss einer Plan-Session (`mode === "plan"`), ob das Wochenpensum
 * (z. B. 3 abgeschlossene Einheiten in der aktuellen Woche) erreicht ist, und
 * stuft `current_week` in SQLite (`user_plans`) automatisch um +1 hoch (bis max. `total_weeks`).
 */
export function evaluateWeeklyProgression(
  planId: string,
  completedSessionLogs: readonly SessionLogLike[],
  options: EvaluateWeeklyProgressionOptions = {}
): WeeklyProgressionResult | null {
  const db = options.db ?? getDatabase();
  const planRecord = getUserPlanById(db, planId);
  if (!planRecord) {
    return null;
  }

  const result = evaluateWeeklyProgressionForPlan(
    planRecord,
    completedSessionLogs,
    options.weeklyTarget
  );

  if (result.advanced) {
    updateUserPlanCurrentWeek(db, planId, result.currentWeek);
  }

  return result;
}

/**
 * Berechnet den vollständigen Fortschritt über alle Wochen eines Plans
 * (für `Plan`-Tab und `Heute`-Screen).
 */
export function getPlanProgressSummary(
  planRecord: UserPlanRecord,
  sessionLogs: readonly SessionLogLike[]
): PlanProgressSummary {
  const currentWeekNumber = Math.min(
    planRecord.total_weeks,
    Math.max(1, Math.floor(planRecord.current_week))
  );

  const validPlanLogs = sessionLogs.filter(
    (log) =>
      log.mode === "plan" &&
      isLogOnOrAfterPlanCreation(log.completed_at, planRecord.created_at)
  );

  let totalCompletedSessions = 0;
  let totalPlannedSessions = 0;

  const weekSummaries: PlanWeekProgressSummary[] = planRecord.plan.weeks.map(
    (week) => {
      const weekSessionIds = new Set(week.sessions.map((s) => s.session_id));
      const completedSet = new Set<string>();
      let completedLogCount = 0;

      for (const log of validPlanLogs) {
        const matched = extractMatchingPlanSessionId(
          log.session_id,
          planRecord.plan_id,
          weekSessionIds
        );
        if (matched !== null) {
          completedSet.add(matched);
          completedLogCount += 1;
        }
      }

      const targetCount = Math.max(1, week.sessions.length);
      totalPlannedSessions += week.sessions.length;
      totalCompletedSessions += Math.min(
        week.sessions.length,
        completedLogCount
      );

      let status: PlanWeekStatus;
      if (week.week_number < currentWeekNumber) {
        status = "completed";
      } else if (week.week_number === currentWeekNumber) {
        status =
          week.week_number === planRecord.total_weeks &&
          completedLogCount >= targetCount
            ? "completed"
            : "current";
      } else {
        status = "upcoming";
      }

      return {
        week,
        status,
        completedSessionIds: Array.from(completedSet),
        completedLogCount,
        targetCount,
      };
    }
  );

  const currentWeekSummary =
    weekSummaries.find(
      (summary) => summary.week.week_number === currentWeekNumber
    ) ?? weekSummaries[0];

  const completedInCurrent = new Set(currentWeekSummary.completedSessionIds);
  const nextSession =
    currentWeekSummary.week.sessions.find(
      (session) => !completedInCurrent.has(session.session_id)
    ) ?? currentWeekSummary.week.sessions[0];

  const isPlanCompleted =
    currentWeekNumber >= planRecord.total_weeks &&
    currentWeekSummary.completedLogCount >= currentWeekSummary.targetCount;

  return {
    planRecord,
    weeks: weekSummaries,
    currentWeekSummary,
    nextSession,
    totalCompletedSessions,
    totalPlannedSessions,
    isPlanCompleted,
  };
}

/**
 * Erstellt aus einer gespeicherten Plan-Einheit eine spielbare `SessionDefinition`
 * im Modus `"plan"`, inkl. automatischer Progressions-Dauer & Atemrhythmus für `weekNumber`.
 */
export function buildPlanSessionDefinition(
  db: AppDatabase,
  planRecord: UserPlanRecord,
  weekNumber: number,
  planSession: PlanSession
): SessionDefinition | null {
  const safeWeek = Math.min(
    planRecord.total_weeks,
    Math.max(1, Math.floor(weekNumber))
  );

  const relevantProgressions = planSession.blocks.flatMap((block) =>
    getProgressionsForExercise(db, block.exercise_id)
  );

  const progressedBlocks = applyProgressionToSession(
    planSession.blocks,
    relevantProgressions,
    safeWeek
  );

  const sessionBlocks: SessionBlock[] = [];
  progressedBlocks.forEach((block, index) => {
    const exercise = getExerciseById(db, block.exercise_id);
    if (!exercise) {
      return;
    }

    sessionBlocks.push({
      blockId: `${planSession.session_id}_${block.exercise_id}_${index}`,
      exerciseId: exercise.exercise_id,
      category: exercise.category,
      nameDe: exercise.name_de,
      nameSanskrit: exercise.name_sanskrit,
      durationSeconds: block.duration_seconds,
      breathRatio: block.breath_ratio,
      anatomicalCues: exercise.anatomical_cues,
      audioAssetKey: exercise.audio_asset_key,
    });
  });

  if (sessionBlocks.length === 0) {
    return null;
  }

  return {
    sessionId: buildPlanSessionId(planRecord.plan_id, planSession.session_id),
    mode: "plan",
    title: planSession.title,
    transitionDurationSeconds: DEFAULT_TRANSITION_SECONDS,
    blocks: sessionBlocks,
  };
}

/**
 * Liefert die nächste anstehende Plan-Einheit der aktuellen Plan-Woche
 * als spielbare `SessionDefinition` (inkl. Progression aus SQLite).
 */
export function getNextPlanSessionDefinition(
  db: AppDatabase,
  planRecord: UserPlanRecord,
  sessionLogs: readonly SessionLogLike[]
): {
  sessionDefinition: SessionDefinition;
  planSession: PlanSession;
  weekNumber: number;
  weekFocus: string;
  progressSummary: PlanProgressSummary;
} | null {
  const progressSummary = getPlanProgressSummary(planRecord, sessionLogs);
  const weekNumber = progressSummary.currentWeekSummary.week.week_number;
  const sessionDefinition = buildPlanSessionDefinition(
    db,
    planRecord,
    weekNumber,
    progressSummary.nextSession
  );

  if (!sessionDefinition) {
    return null;
  }

  return {
    sessionDefinition,
    planSession: progressSummary.nextSession,
    weekNumber,
    weekFocus: progressSummary.currentWeekSummary.week.week_focus,
    progressSummary,
  };
}

/**
 * Berechnet für eine geplante Session die Anzeigewerte (Gesamtdauer in Minuten &
 * primärer Atemrhythmus) nach Anwendung der Progressionsstufe für `weekNumber`.
 */
export function getProgressedSessionMetrics(
  blocks: readonly PlanBlock[],
  allProgressions: readonly ProgressionEntryLike[],
  weekNumber: number
): {
  durationMinutes: number;
  totalSeconds: number;
  primaryBreathRatio: string | null;
} {
  const progressed = applyProgressionToSession(
    blocks,
    allProgressions,
    weekNumber
  );
  const totalSeconds = progressed.reduce(
    (sum, block) => sum + block.duration_seconds,
    0
  );
  const primaryBreathRatio =
    progressed.find((block) => block.breath_ratio !== null)?.breath_ratio ??
    null;

  return {
    durationMinutes: Math.max(1, Math.round(totalSeconds / 60)),
    totalSeconds,
    primaryBreathRatio,
  };
}

/**
 * Lädt alle Progressions-Einträge aus SQLite (Hilfsfunktion für UI-Berechnungen).
 */
export function loadAllProgressionsForPlan(
  db: AppDatabase
): ProgressionEntryLike[] {
  return getAllProgressions(db);
}

/**
 * Formatiert den Wochentag (1–7) sachlich auf Deutsch.
 */
export function formatPlanDayLabel(dayOfWeek: number): string {
  return GERMAN_DAY_LABELS[dayOfWeek] ?? `Tag ${dayOfWeek}`;
}
