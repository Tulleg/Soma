import {
  getActiveUserPlan,
  getCourseTemplates,
  getExerciseById,
  getProgressionsForExercise,
  getTimerPresets,
  getUserPlanById,
  type AppDatabase,
} from "@/db";
import type { SessionMode } from "@/db/validation";

import {
  buildPlanSessionDefinition,
  parsePlanSessionId,
} from "./progressionEngine";
import {
  DEFAULT_TRANSITION_SECONDS,
  createFreeTimerSession,
  type SessionBlock,
  type SessionDefinition,
} from "./sessionMachine";
import {
  buildSingleExerciseSession,
  resolveInitialBreathRatio,
} from "./singleExerciseHelper";

const FALLBACK_BLOCK_DURATION_SECONDS = 120;

let pendingPlayerSession: SessionDefinition | null = null;

/**
 * Speichert eine SessionDefinition im Arbeitsspeicher für die Navigation zum Player-Screen.
 */
export function setPendingPlayerSession(
  session: SessionDefinition | null
): void {
  pendingPlayerSession = session;
}

/**
 * Liest die aktuell vorgemerkte SessionDefinition für den Player-Screen aus.
 */
export function getPendingPlayerSession(): SessionDefinition | null {
  return pendingPlayerSession;
}

/**
 * Formatiert eine Sekundenanzahl als MM:SS (z. B. 400 -> "06:40").
 */
export function formatDurationMMSS(totalSeconds: number): string {
  const safe =
    Number.isFinite(totalSeconds) && totalSeconds > 0
      ? Math.floor(totalSeconds)
      : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Formatiert eine absolvierte Dauer lesbar für die Abschluss-Zusammenfassung
 * (z. B. 95 -> "1 Min. 35 Sek.", 120 -> "2 Min.", 45 -> "45 Sek.").
 */
export function formatDurationSummary(totalSeconds: number): string {
  const safe =
    Number.isFinite(totalSeconds) && totalSeconds > 0
      ? Math.floor(totalSeconds)
      : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;

  if (minutes === 0) {
    return `${seconds} Sek.`;
  }
  if (seconds === 0) {
    return `${minutes} Min.`;
  }
  return `${minutes} Min. ${seconds} Sek.`;
}

function buildBlockForExercise(
  db: AppDatabase,
  exerciseId: string,
  weekNumber: number,
  blockIndex: number
): SessionBlock | null {
  const exercise = getExerciseById(db, exerciseId);
  if (!exercise) {
    return null;
  }

  const progressions = getProgressionsForExercise(db, exerciseId);
  const matchingProgression =
    [...progressions]
      .reverse()
      .find((entry) => entry.week_number <= weekNumber) ??
    progressions[0] ??
    null;

  return {
    blockId: `${exercise.exercise_id}_${blockIndex}`,
    exerciseId: exercise.exercise_id,
    category: exercise.category,
    nameDe: exercise.name_de,
    nameSanskrit: exercise.name_sanskrit,
    durationSeconds:
      matchingProgression?.duration_seconds ?? FALLBACK_BLOCK_DURATION_SECONDS,
    breathRatio: matchingProgression?.breath_ratio ?? null,
    anatomicalCues: exercise.anatomical_cues,
    audioAssetKey: exercise.audio_asset_key,
  };
}

/**
 * Erstellt eine spielbare Starter-Einheit aus den lokal geseedeten
 * `course_templates` und `exercises` (offline-fähig).
 */
export function buildStarterSessionFromDb(
  db: AppDatabase,
  options?: { templateId?: string; weekNumber?: number }
): SessionDefinition | null {
  const weekTemplates =
    options?.weekNumber !== undefined
      ? getCourseTemplates(db, options.weekNumber)
      : getCourseTemplates(db, 1);

  const allTemplates =
    weekTemplates.length > 0 ? weekTemplates : getCourseTemplates(db);

  if (allTemplates.length === 0) {
    return null;
  }

  const selectedTemplate =
    (options?.templateId
      ? allTemplates.find((tpl) => tpl.template_id === options.templateId)
      : undefined) ?? allTemplates[0];

  const blocks: SessionBlock[] = [];
  selectedTemplate.exercise_ids.forEach((exerciseId, idx) => {
    const block = buildBlockForExercise(
      db,
      exerciseId,
      selectedTemplate.week_number,
      idx
    );
    if (block) {
      blocks.push(block);
    }
  });

  if (blocks.length === 0) {
    return null;
  }

  return {
    sessionId: `plan_${selectedTemplate.template_id}`,
    mode: "plan",
    title: selectedTemplate.session_focus,
    transitionDurationSeconds: DEFAULT_TRANSITION_SECONDS,
    blocks,
  };
}

/**
 * Berechnet die gesamte geplante Dauer einer SessionDefinition in aufgerundeten Minuten.
 */
export function getSessionDurationMinutes(session: SessionDefinition): number {
  const totalSeconds = session.blocks.reduce(
    (sum, block) => sum + block.durationSeconds,
    0
  );
  return Math.max(1, Math.round(totalSeconds / 60));
}

/**
 * Löst eine gespeicherte `session_id` (aus `active_session_state`) wieder in eine
 * vollständige `SessionDefinition` auf, um pausierte Sessions nach einem App-Neustart
 * exakt fortzusetzen.
 */
export function resolveSessionById(
  db: AppDatabase,
  sessionId: string,
  mode: SessionMode
): SessionDefinition | null {
  if (mode === "plan") {
    const parsedPlanSession = parsePlanSessionId(sessionId);
    const candidatePlan = parsedPlanSession
      ? (getUserPlanById(db, parsedPlanSession.planId) ?? getActiveUserPlan(db))
      : getActiveUserPlan(db);

    if (candidatePlan) {
      const targetSessionId = parsedPlanSession?.sessionId ?? sessionId;
      for (const week of candidatePlan.plan.weeks) {
        const matchedSession = week.sessions.find(
          (session) => session.session_id === targetSessionId
        );
        if (matchedSession) {
          const built = buildPlanSessionDefinition(
            db,
            candidatePlan,
            week.week_number,
            matchedSession
          );
          if (built) {
            return {
              ...built,
              sessionId,
            };
          }
        }
      }
    }

    const templateId = sessionId.startsWith("plan_")
      ? sessionId.slice("plan_".length)
      : sessionId;
    const fromTemplate = buildStarterSessionFromDb(db, { templateId });
    if (fromTemplate) {
      return {
        ...fromTemplate,
        sessionId,
      };
    }
    const fallback = buildStarterSessionFromDb(db);
    return fallback ? { ...fallback, sessionId } : null;
  }

  if (mode === "single_exercise") {
    const timedMatch = /^single_([a-z0-9_]+)_(\d+)m$/.exec(sessionId);
    if (timedMatch) {
      const exercise = getExerciseById(db, timedMatch[1]);
      const durationMinutes = Number.parseInt(timedMatch[2], 10);
      if (exercise && durationMinutes >= 1 && durationMinutes <= 120) {
        const progressions = getProgressionsForExercise(
          db,
          exercise.exercise_id
        );
        const breathRatio = resolveInitialBreathRatio(progressions);
        return buildSingleExerciseSession({
          exercise,
          durationMinutes,
          breathRatio,
          sessionId,
        });
      }
    }

    const exerciseId = sessionId.startsWith("single_")
      ? sessionId.slice("single_".length)
      : sessionId;
    const block = buildBlockForExercise(db, exerciseId, 1, 0);
    if (!block) {
      return null;
    }
    return {
      sessionId,
      mode: "single_exercise",
      title: block.nameDe,
      transitionDurationSeconds: 0,
      blocks: [block],
    };
  }

  // free_timer
  const customMatch =
    /^timer_custom_(\d+)_(\d+)_(\d+)_(\d+)_(minutes|rounds)_(\d+)$/.exec(
      sessionId
    );
  if (customMatch) {
    const inhaleSec = Number.parseInt(customMatch[1], 10);
    const holdInSec = Number.parseInt(customMatch[2], 10);
    const exhaleSec = Number.parseInt(customMatch[3], 10);
    const holdOutSec = Number.parseInt(customMatch[4], 10);
    const targetType = customMatch[5] as "minutes" | "rounds";
    const targetValue = Number.parseInt(customMatch[6], 10);
    if (inhaleSec > 0 && exhaleSec > 0 && targetValue > 0) {
      const ratioLabel =
        holdOutSec > 0
          ? `${inhaleSec}-${holdInSec}-${exhaleSec}-${holdOutSec}`
          : `${inhaleSec}-${holdInSec}-${exhaleSec}`;
      return createFreeTimerSession({
        sessionId,
        label: `Freier Atemtimer (${ratioLabel})`,
        inhaleSec,
        holdInSec,
        exhaleSec,
        holdOutSec,
        targetType,
        targetValue,
      });
    }
  }

  const presets = getTimerPresets(db);
  const presetId = sessionId.startsWith("timer_")
    ? sessionId.slice("timer_".length)
    : sessionId;
  const preset =
    presets.find((item) => item.preset_id === presetId) ?? presets[0];

  if (preset) {
    return createFreeTimerSession({
      sessionId,
      label: preset.label,
      inhaleSec: preset.inhale_sec,
      holdInSec: preset.hold_in_sec,
      exhaleSec: preset.exhale_sec,
      holdOutSec: preset.hold_out_sec,
      targetType: preset.target_type,
      targetValue: preset.target_value,
    });
  }

  return createFreeTimerSession({
    sessionId,
    label: "Vagus-Reset",
    inhaleSec: 4,
    holdInSec: 0,
    exhaleSec: 8,
    holdOutSec: 0,
    targetType: "minutes",
    targetValue: 5,
  });
}
