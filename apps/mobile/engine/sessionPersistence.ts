import { desc, eq } from "drizzle-orm";
import { z } from "zod";

import { getDatabase } from "@/db/client";
import { active_session_state, session_logs } from "@/db/schema";
import type { AppDatabase } from "@/db/seed";
import {
  NonEmptyStringSchema,
  SessionModeSchema,
  SessionStatusSchema,
  type SessionMode,
  type SessionStatus,
} from "@/db/validation";

import type { PlayerStatus, SessionState } from "./sessionMachine";

export const ActiveSessionStateInputSchema = z.object({
  session_id: NonEmptyStringSchema,
  mode: SessionModeSchema,
  status: SessionStatusSchema,
  current_block_index: z.number().int().min(0),
  remaining_seconds: z.number().int().min(0),
  updated_at: NonEmptyStringSchema,
});

export type ActiveSessionStateRecord = z.infer<
  typeof ActiveSessionStateInputSchema
>;

export const RecordCompletedSessionInputSchema = z.object({
  log_id: NonEmptyStringSchema.optional(),
  session_id: NonEmptyStringSchema,
  mode: SessionModeSchema,
  completed_at: NonEmptyStringSchema.optional(),
  actual_duration_seconds: z.number().int().min(0),
  stress_before: z.number().int().min(1).max(5).nullable().optional(),
  stress_after: z.number().int().min(1).max(5).nullable().optional(),
  hrv_note: z.string().trim().min(1).nullable().optional(),
});

export type RecordCompletedSessionInput = z.infer<
  typeof RecordCompletedSessionInputSchema
>;

export const SessionLogFeedbackInputSchema = z.object({
  stressBefore: z.number().int().min(1).max(5).nullable().optional(),
  stressAfter: z.number().int().min(1).max(5).nullable().optional(),
  hrvNote: z.string().max(280).nullable().optional(),
});

export type SessionLogFeedbackInput = z.infer<
  typeof SessionLogFeedbackInputSchema
>;

export interface SessionLogRecord {
  log_id: string;
  session_id: string;
  mode: SessionMode;
  completed_at: string;
  actual_duration_seconds: number;
  stress_before: number | null;
  stress_after: number | null;
  hrv_note: string | null;
}

/**
 * Bildet den In-Memory-Zustand der Player State-Machine auf die
 * in DATA_CONTRACT.md erlaubten SQLite-Statuswerte ab.
 */
export function mapPlayerStatusToPersistedStatus(
  status: PlayerStatus
): SessionStatus {
  if (status === "transition") {
    return "running";
  }
  return status;
}

function generateLogId(timestampMs: number): string {
  const suffix = Math.random().toString(36).slice(2, 10);
  return `log_${timestampMs}_${suffix}`;
}

/**
 * Speichert den exakten aktiven/pausierten Session-Zustand atomar in `active_session_state`.
 * Es existiert immer höchstens eine aktive/pausierte Session gleichzeitig.
 */
export function saveActiveSessionState(
  db: AppDatabase,
  input: Omit<ActiveSessionStateRecord, "updated_at"> & { updated_at?: string }
): ActiveSessionStateRecord {
  const record = ActiveSessionStateInputSchema.parse({
    ...input,
    updated_at: input.updated_at ?? new Date().toISOString(),
  });

  db.transaction((tx) => {
    tx.delete(active_session_state).run();
    tx.insert(active_session_state).values(record).run();
  });

  return record;
}

/**
 * Speichert einen Snapshot direkt aus dem aktuellen SessionState in SQLite.
 * Gibt null zurück, falls keine Session geladen ist.
 */
export function saveSessionStateSnapshot(
  db: AppDatabase,
  state: SessionState,
  updatedAtIso?: string
): ActiveSessionStateRecord | null {
  if (state.sessionId === null || state.mode === null) {
    return null;
  }

  return saveActiveSessionState(db, {
    session_id: state.sessionId,
    mode: state.mode,
    status: mapPlayerStatusToPersistedStatus(state.status),
    current_block_index: Math.max(0, state.currentBlockIndex),
    remaining_seconds: Math.max(0, state.remainingSeconds),
    updated_at: updatedAtIso,
  });
}

/**
 * Lädt eine ggf. gespeicherte aktive oder pausierte Session aus `active_session_state`.
 */
export function getActiveSessionState(
  db: AppDatabase
): ActiveSessionStateRecord | null {
  const row = db
    .select()
    .from(active_session_state)
    .orderBy(desc(active_session_state.updated_at))
    .get();

  if (!row) {
    return null;
  }

  return ActiveSessionStateInputSchema.parse(row);
}

/**
 * Entfernt gespeicherte Einträge aus `active_session_state`
 * (z. B. nach Abbruch oder Abschluss einer Session).
 */
export function clearActiveSessionState(
  db: AppDatabase,
  sessionId?: string
): void {
  if (sessionId !== undefined) {
    db.delete(active_session_state)
      .where(eq(active_session_state.session_id, sessionId))
      .run();
    return;
  }
  db.delete(active_session_state).run();
}

/**
 * Schreibt eine abgeschlossene Session in `session_logs` und räumt
 * `active_session_state` in derselben SQLite-Transaktion auf.
 */
export function recordCompletedSession(
  db: AppDatabase,
  input: RecordCompletedSessionInput
): SessionLogRecord {
  const parsed = RecordCompletedSessionInputSchema.parse(input);
  const nowMs = Date.now();
  const completedAt = parsed.completed_at ?? new Date(nowMs).toISOString();
  const logId = parsed.log_id ?? generateLogId(nowMs);

  const record: SessionLogRecord = {
    log_id: logId,
    session_id: parsed.session_id,
    mode: parsed.mode,
    completed_at: completedAt,
    actual_duration_seconds: parsed.actual_duration_seconds,
    stress_before: parsed.stress_before ?? null,
    stress_after: parsed.stress_after ?? null,
    hrv_note: parsed.hrv_note ?? null,
  };

  db.transaction((tx) => {
    tx.insert(session_logs).values(record).run();
    tx.delete(active_session_state).run();
  });

  return record;
}

/**
 * Liefert gespeicherte Session-Logs absteigend nach Abschlusszeitpunkt.
 */
export function getSessionLogs(
  db: AppDatabase,
  limit?: number
): SessionLogRecord[] {
  const query = db
    .select()
    .from(session_logs)
    .orderBy(desc(session_logs.completed_at));

  const rows =
    limit !== undefined && Number.isInteger(limit) && limit > 0
      ? query.limit(limit).all()
      : query.all();

  return rows.map((row) => ({
    log_id: row.log_id,
    session_id: row.session_id,
    mode: row.mode,
    completed_at: row.completed_at,
    actual_duration_seconds: row.actual_duration_seconds,
    stress_before: row.stress_before,
    stress_after: row.stress_after,
    hrv_note: row.hrv_note,
  }));
}

/**
 * Aktualisiert optionale Biofeedback-Daten (`stress_before`, `stress_after`, `hrv_note`)
 * eines bestehenden `session_logs`-Eintrags in SQLite (Phase 4 / P4.3).
 *
 * Felder mit `undefined` bleiben unverändert; leere oder reine Whitespace-Strings
 * für `hrvNote` werden sauber als `null` gespeichert.
 */
export function updateSessionLogFeedback(
  logId: string,
  feedback: SessionLogFeedbackInput,
  db?: AppDatabase
): SessionLogRecord | null {
  const safeLogId = NonEmptyStringSchema.parse(logId);
  const parsed = SessionLogFeedbackInputSchema.parse(feedback);
  const resolvedDb = db ?? getDatabase();

  const existing = resolvedDb
    .select()
    .from(session_logs)
    .where(eq(session_logs.log_id, safeLogId))
    .get();

  if (!existing) {
    return null;
  }

  const nextStressBefore =
    parsed.stressBefore !== undefined
      ? parsed.stressBefore
      : existing.stress_before;
  const nextStressAfter =
    parsed.stressAfter !== undefined
      ? parsed.stressAfter
      : existing.stress_after;

  let nextHrvNote: string | null = existing.hrv_note;
  if (parsed.hrvNote !== undefined) {
    if (parsed.hrvNote === null) {
      nextHrvNote = null;
    } else {
      const trimmed = parsed.hrvNote.trim();
      nextHrvNote = trimmed.length > 0 ? trimmed : null;
    }
  }

  resolvedDb
    .update(session_logs)
    .set({
      stress_before: nextStressBefore,
      stress_after: nextStressAfter,
      hrv_note: nextHrvNote,
    })
    .where(eq(session_logs.log_id, safeLogId))
    .run();

  return {
    log_id: existing.log_id,
    session_id: existing.session_id,
    mode: existing.mode,
    completed_at: existing.completed_at,
    actual_duration_seconds: existing.actual_duration_seconds,
    stress_before: nextStressBefore,
    stress_after: nextStressAfter,
    hrv_note: nextHrvNote,
  };
}
