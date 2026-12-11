import type { KnowledgeBaseCatalog } from "./catalog.js";
import type { LlmClient } from "./llmClient.js";
import {
  filterSafeExercises,
  normalizeContraindication,
  PlanSafetyError,
  validatePlanSafety,
} from "./safetyFilter.js";
import {
  GeneratedPlanSchema,
  LlmPlanDraftSchema,
  type Exercise,
  type GeneratedPlan,
  type GeneratePlanRequest,
  type Goal,
  type PlanBlock,
  type PlanSession,
  type PlanWeek,
  type Progression,
  type SessionMinutes,
  type UserLevel,
} from "./schemas.js";

export class InsufficientSafeExercisesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientSafeExercisesError";
  }
}

export class LlmOutputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmOutputValidationError";
  }
}

export interface GeneratePlanOptions {
  readonly llmClient?: LlmClient | null;
  readonly now?: () => Date;
}

const SESSION_DAYS: readonly number[] = [1, 3, 5];

const GOAL_LABELS_DE: Record<Goal, string> = {
  stress_relief: "Nervensystem-Regulation",
  sleep: "Abend-Beruhigung & Schlaf",
  core_stability: "Rumpfstabilität & Haltung",
  mobility: "Funktionelle Mobilität",
  male_stamina: "Ausdauer & Beckenboden-Kontrolle",
  general_wellbeing: "Allgemeine Beweglichkeit & Atmung",
};

const HIP_PELVIS_AREA_PATTERN =
  /hüft|becken|piriformis|gesäß|lenden|kreuzbein|tiefenrumpf|pubococcygeus|levator|adduktoren|leisten/i;

const PELVIC_RELEASE_BANDHA_IDS: readonly string[] = [
  "bandha_reverse_kegels",
  "bandha_atem_beckenboden_synergie",
];

const CALMING_PRANAYAMA_PREFERRED_IDS: readonly string[] = [
  "pranayama_ausatmung_liegend_beckenfokus",
  "pranayama_verlaengerte_ausatmung",
  "pranayama_nadi_shodhana",
  "pranayama_bauchatmung",
  "pranayama_bhramari",
  "pranayama_kevala_kumbhaka",
  "pranayama_ruhige_fokusatmung",
  "pranayama_bauchatmung_gleichmaessig",
  "pranayama_atembeobachtung",
];

function maxDifficultyForLevel(level: UserLevel): number {
  if (level === 1) return 2;
  if (level === 2) return 3;
  return 5;
}

/**
 * Bestimmt die passende Progressionsstufe aus der Wissensdatenbank für eine
 * Übung in Plan-Woche 1–4 unter Berücksichtigung des Nutzer-Levels (1–3).
 */
function resolveProgressionForWeek(
  exercise: Exercise,
  catalog: KnowledgeBaseCatalog,
  weekNumber: number,
  level: UserLevel
): { durationSeconds: number; breathRatio: string | null } {
  const entries = catalog.progressionsByExerciseId.get(exercise.exercise_id);
  const effectiveWeek = weekNumber + (level - 1);

  if (entries && entries.length > 0) {
    const matched =
      [...entries].reverse().find((p) => p.week_number <= effectiveWeek) ??
      entries[0];
    if (matched) {
      // Leichte wöchentliche Progression der Haltedauer, falls die DB-Progression
      // nur eine einzelne Basiswoche enthält.
      const weekStepBonus =
        entries.length === 1 ? (weekNumber - 1) * 15 : 0;
      return {
        durationSeconds: Math.min(600, matched.duration_seconds + weekStepBonus),
        breathRatio: matched.breath_ratio,
      };
    }
  }

  const baseDuration =
    exercise.category === "pranayama"
      ? 180
      : exercise.category === "relaxation"
        ? 180
        : exercise.category === "bandha"
          ? 120
          : 120;

  return {
    durationSeconds: baseDuration + (weekNumber - 1) * 15,
    breathRatio: null,
  };
}

function scoreExerciseForRequest(
  exercise: Exercise,
  request: GeneratePlanRequest
): number {
  let score = 0;
  const maxDiff = maxDifficultyForLevel(request.level);

  for (const goal of request.goals) {
    if (exercise.goals.includes(goal)) {
      score += 10;
    }
  }

  if (exercise.difficulty <= maxDiff) {
    score += 5;
  } else {
    score -= (exercise.difficulty - maxDiff) * 6;
  }

  if (request.goals.includes("male_stamina")) {
    if (exercise.category === "bandha") {
      score += 12;
    }
    if (
      exercise.category === "pranayama" &&
      CALMING_PRANAYAMA_PREFERRED_IDS.includes(exercise.exercise_id)
    ) {
      score += 10;
    }
    if (
      (exercise.category === "asana" || exercise.category === "relaxation") &&
      exercise.target_areas.some((area) => HIP_PELVIS_AREA_PATTERN.test(area))
    ) {
      score += 8;
    }
  }

  if (request.goals.includes("sleep") && exercise.category === "relaxation") {
    score += 6;
  }

  if (
    request.goals.includes("stress_relief") &&
    (exercise.category === "pranayama" || exercise.category === "relaxation")
  ) {
    score += 5;
  }

  return score;
}

function pickCandidate(
  pool: readonly Exercise[],
  usedInSession: ReadonlySet<string>,
  rotationOffset: number
): Exercise | null {
  const available = pool.filter((ex) => !usedInSession.has(ex.exercise_id));
  if (available.length === 0) {
    return null;
  }
  const index = rotationOffset % available.length;
  return available[index] ?? available[0] ?? null;
}

/**
 * Skaliert die Block-Dauern einer Session deterministisch so, dass sie dem
 * gewählten Zeitbudget (`10` / `20` / `30` Minuten) entsprechen und im
 * gültigen Bereich (60–600 s pro Block, auf 15-Sekunden-Schritte gerundet) bleiben.
 */
function calibrateBlockDurations(
  blocks: readonly PlanBlock[],
  targetMinutes: SessionMinutes
): PlanBlock[] {
  if (blocks.length === 0) {
    return [];
  }

  const targetSeconds = targetMinutes * 60;
  const rawTotal = blocks.reduce((sum, b) => sum + b.duration_seconds, 0);
  if (rawTotal <= 0) {
    return [...blocks];
  }

  const factor = targetSeconds / rawTotal;
  const scaled = blocks.map((block) => {
    const rawScaled = block.duration_seconds * factor;
    const rounded = Math.round(rawScaled / 15) * 15;
    const clamped = Math.max(60, Math.min(600, rounded));
    return {
      ...block,
      duration_seconds: clamped,
    };
  });

  // Verteile verbleibende Differenzen gleichmäßig in 15-Sekunden-Schritten auf
  // alle Blöcke mit Spielraum innerhalb [60, 600], damit das gewählte Zeitbudget
  // auch bei gekappten Einzelblöcken präzise getroffen wird.
  const MIN_BLOCK_SEC = 60;
  const MAX_BLOCK_SEC = 600;
  const STEP_SEC = 15;

  let remainingDiff =
    Math.round(
      (targetSeconds - scaled.reduce((sum, b) => sum + b.duration_seconds, 0)) /
        STEP_SEC
    ) * STEP_SEC;

  let madeProgress = true;
  while (Math.abs(remainingDiff) >= STEP_SEC && madeProgress) {
    madeProgress = false;
    const step = remainingDiff > 0 ? STEP_SEC : -STEP_SEC;

    for (let idx = 0; idx < scaled.length; idx += 1) {
      if (Math.abs(remainingDiff) < STEP_SEC) {
        break;
      }
      const block = scaled[idx];
      if (!block) continue;
      const nextDuration = block.duration_seconds + step;
      if (nextDuration >= MIN_BLOCK_SEC && nextDuration <= MAX_BLOCK_SEC) {
        scaled[idx] = {
          ...block,
          duration_seconds: nextDuration,
        };
        remainingDiff -= step;
        madeProgress = true;
      }
    }
  }

  return scaled;
}

function buildWeekMetadata(
  weekNumber: number,
  goals: readonly Goal[]
): { weekFocus: string; progressionNote: string } {
  const isMaleStamina = goals.includes("male_stamina");

  if (isMaleStamina) {
    const focusByWeek: Record<number, { weekFocus: string; progressionNote: string }> = {
      1: {
        weekFocus:
          "Woche 1: Wahrnehmung von Beckenboden, Hüftmobilität & ruhigem Atemrhythmus",
        progressionNote:
          "Sauberes Anspannen und bewusstes Loslassen des Beckenbodens ohne Pressatmung etablieren.",
      },
      2: {
        weekFocus:
          "Woche 2: Koordination von Zwerchfellatmung, Becken-Entlastung & Sympathikus-Dämpfung",
        progressionNote:
          "Ausatmung gezielt verlängern und Beckenboden-Entspannung im Ausatemfluss vertiefen.",
      },
      3: {
        weekFocus:
          "Woche 3: Belastbare Beckenboden-Kontrolle & erweiterte Atem-Haltephasen",
        progressionNote:
          "Kontrollierte Haltedauern und Atemverhältnisse gemäß Progressionsstufe ruhig ausbauen.",
      },
      4: {
        weekFocus:
          "Woche 4: Stabilisierung von Ausdauer, Nervensystem-Kontrolle & Hüftbeweglichkeit",
        progressionNote:
          "Ruhige Umschaltung zwischen Aktivierung und vollständiger Muskelentspannung festigen.",
      },
    };
    return (
      focusByWeek[weekNumber] ?? {
        weekFocus: `Woche ${weekNumber}: Beckenboden-Kontrolle & Atemregulation`,
        progressionNote: "Kontrollierte Steigerung von Dauer und Atemrhythmus.",
      }
    );
  }

  const primaryGoalLabel =
    goals
      .slice(0, 2)
      .map((g) => GOAL_LABELS_DE[g])
      .join(" & ") || "Allgemeine Praxis";

  const notesByWeek: Record<number, string> = {
    1: "Grundlagen in ruhigem Tempo aufbauen und saubere anatomische Ausrichtung sichern.",
    2: "Übungsdauern behutsam verlängern und gleichmäßige Nasenatmung stabilisieren.",
    3: "Atemverhältnisse und Haltezeiten entsprechend der Progressionsstufen moderat steigern.",
    4: "Routine festigen und Übergänge zwischen Mobilisation, Atmung und Entspannung fließend gestalten.",
  };

  return {
    weekFocus: `Woche ${weekNumber}: ${primaryGoalLabel}`,
    progressionNote:
      notesByWeek[weekNumber] ??
      "Kontinuierliche, kontrollierte Steigerung der Praxis.",
  };
}

function buildSessionCopy(
  weekNumber: number,
  sessionIdx: number,
  request: GeneratePlanRequest
): { title: string; focus: string } {
  const isMaleStamina = request.goals.includes("male_stamina");

  if (isMaleStamina) {
    const templates: ReadonlyArray<{ title: string; focus: string }> = [
      {
        title: "Beckenboden-Kontrolle & Atem-Dämpfung",
        focus:
          "Kombination aus isolierter Beckenboden-Steuerung, Hüftmobilisation und verlängerter Ausatmung.",
      },
      {
        title: "Hüftmobilität & Parasympathikus-Reset",
        focus:
          "Lösung von Spannungen in Hüfte und Beckenraum gekoppelt mit ruhiger Atemführung.",
      },
      {
        title: "Ausdauer-Routine & Nervensystem-Balance",
        focus:
          "Wechsel aus gezielter Beckenboden-Aktivierung, bewusster Entspannung und langsamer Nasenatmung.",
      },
    ];
    const picked = templates[sessionIdx % templates.length]!;
    return {
      title: `W${weekNumber} · ${picked.title}`,
      focus: picked.focus,
    };
  }

  const primaryLabel = GOAL_LABELS_DE[request.goals[0] ?? "general_wellbeing"];
  const templates: ReadonlyArray<{ title: string; focus: string }> = [
    {
      title: `Grundlagen: ${primaryLabel}`,
      focus: "Strukturierter Einstieg aus Mobilisation, gezieltem Fokusblock und ruhiger Atmung.",
    },
    {
      title: `Vertiefung: ${primaryLabel}`,
      focus: "Ausgewogene Sequenz zur Förderung von Beweglichkeit, Stabilität und Atemkontrolle.",
    },
    {
      title: `Regeneration & Fokus: ${primaryLabel}`,
      focus: "Ruhige Integration mit Schwerpunkt auf Atemführung und körperlicher Entspannung.",
    },
  ];
  const picked = templates[sessionIdx % templates.length]!;
  return {
    title: `W${weekNumber} · ${picked.title}`,
    focus: picked.focus,
  };
}

function buildPlanId(request: GeneratePlanRequest, now: Date): string {
  const goalSlug = request.goals.slice(0, 2).join("_");
  const stamp = now
    .toISOString()
    .replace(/[-:T.Z]/g, "")
    .slice(0, 14);
  return `plan_${goalSlug}_l${request.level}_${request.sessionMinutes}m_${stamp}`;
}

/**
 * Deterministischer Offline-/Dev-Fallback-Generator:
 * Erzeugt vollständig ohne externen API-Key einen physiologisch sinnvollen
 * 4-Wochen-Plan direkt aus den gefilterten, sicheren Übungen der Wissensdatenbank.
 */
export function generateDeterministicFallbackPlan(
  request: GeneratePlanRequest,
  safeExercises: readonly Exercise[],
  catalog: KnowledgeBaseCatalog,
  now: Date
): GeneratedPlan {
  const maxDiff = maxDifficultyForLevel(request.level);
  const scoredAll = [...safeExercises].sort((a, b) => {
    const scoreDiff =
      scoreExerciseForRequest(b, request) - scoreExerciseForRequest(a, request);
    if (scoreDiff !== 0) return scoreDiff;
    if (a.difficulty !== b.difficulty) return a.difficulty - b.difficulty;
    return a.exercise_id.localeCompare(b.exercise_id);
  });

  // Bevorzuge Übungen passend zum Level, aber behalte alle sicheren Übungen als Fallback
  const levelFriendly = scoredAll.filter((ex) => ex.difficulty <= maxDiff);
  const primaryPool = levelFriendly.length >= 3 ? levelFriendly : scoredAll;

  const byCategory = (
    category: Exercise["category"],
    predicate?: (ex: Exercise) => boolean
  ): Exercise[] => {
    const inPrimary = primaryPool.filter(
      (ex) => ex.category === category && (!predicate || predicate(ex))
    );
    if (inPrimary.length > 0) return inPrimary;
    return scoredAll.filter(
      (ex) => ex.category === category && (!predicate || predicate(ex))
    );
  };

  const warmups = byCategory("warmup");
  const asanas = byCategory("asana");
  const hipPelvisAsanas = byCategory("asana", (ex) =>
    ex.target_areas.some((area) => HIP_PELVIS_AREA_PATTERN.test(area))
  );
  const bandhas = byCategory("bandha");
  const pelvicReleaseBandhas = bandhas.filter((ex) =>
    PELVIC_RELEASE_BANDHA_IDS.includes(ex.exercise_id)
  );
  const pelvicActivationBandhas = bandhas.filter(
    (ex) => !PELVIC_RELEASE_BANDHA_IDS.includes(ex.exercise_id)
  );
  const pranayamas = byCategory("pranayama").sort((a, b) => {
    const idxA = CALMING_PRANAYAMA_PREFERRED_IDS.indexOf(a.exercise_id);
    const idxB = CALMING_PRANAYAMA_PREFERRED_IDS.indexOf(b.exercise_id);
    const rankA = idxA === -1 ? 999 : idxA;
    const rankB = idxB === -1 ? 999 : idxB;
    if (rankA !== rankB) return rankA - rankB;
    return scoreExerciseForRequest(b, request) - scoreExerciseForRequest(a, request);
  });
  const relaxations = byCategory("relaxation");

  const isMaleStamina = request.goals.includes("male_stamina");
  const targetBlockCount =
    request.sessionMinutes === 10 ? 3 : request.sessionMinutes === 20 ? 5 : 6;

  const weeks: PlanWeek[] = [];

  for (let weekNumber = 1; weekNumber <= 4; weekNumber += 1) {
    const { weekFocus, progressionNote } = buildWeekMetadata(
      weekNumber,
      request.goals
    );
    const sessions: PlanSession[] = [];

    for (let sessionIdx = 0; sessionIdx < SESSION_DAYS.length; sessionIdx += 1) {
      const dayOfWeek = SESSION_DAYS[sessionIdx] ?? sessionIdx + 1;
      const rotation = (weekNumber - 1) * SESSION_DAYS.length + sessionIdx;
      const used = new Set<string>();
      const chosenExercises: Exercise[] = [];

      const addFromPool = (pool: readonly Exercise[], offset = rotation): void => {
        const picked = pickCandidate(pool, used, offset);
        if (picked) {
          used.add(picked.exercise_id);
          chosenExercises.push(picked);
        }
      };

      if (isMaleStamina) {
        // Pflicht-Kombination für `male_stamina` (sofern nach Safety-Filter verfügbar):
        // 1. Hüft-/Beckenmobilität (`asana`)
        // 2. Beckenboden-Kontrolle: Aktivierung + bewusstes Loslassen (`bandha`, z. B. Reverse Kegels)
        // 3. Sympathikus-Dämpfung (`pranayama`) & passive Beckenentspannung (`relaxation`)
        addFromPool(
          hipPelvisAsanas.length > 0 ? hipPelvisAsanas : asanas,
          rotation
        );
        if (targetBlockCount >= 6) {
          addFromPool(
            hipPelvisAsanas.length > 1 ? hipPelvisAsanas : asanas,
            rotation + 1
          );
        }

        if (targetBlockCount >= 5) {
          addFromPool(
            pelvicActivationBandhas.length > 0
              ? pelvicActivationBandhas
              : bandhas,
            rotation
          );
          addFromPool(
            pelvicReleaseBandhas.length > 0 ? pelvicReleaseBandhas : bandhas,
            rotation
          );
        } else {
          // 10-Minuten-Format: über die 4 Wochen abwechselnd Aktivierung und bewusstes Loslassen
          const preferredBandhaPool =
            rotation % 2 === 1 && pelvicReleaseBandhas.length > 0
              ? pelvicReleaseBandhas
              : pelvicActivationBandhas.length > 0
                ? pelvicActivationBandhas
                : bandhas;
          addFromPool(preferredBandhaPool, Math.floor(rotation / 2));
        }

        addFromPool(pranayamas, rotation);
        if (targetBlockCount >= 5) {
          addFromPool(relaxations, rotation);
        }
      } else {
        // Allgemeine, zielorientierte Sequenz: Warmup -> Fokus-Asanas -> Pranayama -> Entspannung
        if (targetBlockCount >= 5) {
          addFromPool(warmups, rotation);
        }
        if (
          request.goals.includes("mobility") ||
          request.goals.includes("core_stability")
        ) {
          addFromPool(asanas, rotation);
          if (targetBlockCount >= 5) {
            addFromPool(asanas, rotation + 1);
          }
        }
        addFromPool(pranayamas, rotation);
        addFromPool(relaxations, rotation);
      }

      // Auffüllen bis zur gewünschten Block-Anzahl aus den am besten passenden sicheren Übungen
      let fillAttempt = 0;
      while (
        chosenExercises.length < targetBlockCount &&
        chosenExercises.length < scoredAll.length &&
        fillAttempt < scoredAll.length
      ) {
        addFromPool(primaryPool, rotation + fillAttempt);
        if (chosenExercises.length < targetBlockCount) {
          addFromPool(scoredAll, rotation + fillAttempt);
        }
        fillAttempt += 1;
      }

      const rawBlocks: PlanBlock[] = chosenExercises.map((exercise) => {
        const progression = resolveProgressionForWeek(
          exercise,
          catalog,
          weekNumber,
          request.level
        );
        return {
          exercise_id: exercise.exercise_id,
          duration_seconds: progression.durationSeconds,
          breath_ratio: progression.breathRatio,
        };
      });

      const calibratedBlocks = calibrateBlockDurations(
        rawBlocks,
        request.sessionMinutes
      );
      const totalSeconds = calibratedBlocks.reduce(
        (sum, b) => sum + b.duration_seconds,
        0
      );
      const { title, focus } = buildSessionCopy(weekNumber, sessionIdx, request);

      sessions.push({
        session_id: `w${weekNumber}_s${sessionIdx + 1}_d${dayOfWeek}`,
        day_of_week: dayOfWeek,
        title,
        focus,
        estimated_minutes: Math.max(1, Math.round(totalSeconds / 60)),
        blocks: calibratedBlocks,
      });
    }

    weeks.push({
      week_number: weekNumber,
      week_focus: weekFocus,
      progression_note: progressionNote,
      sessions,
    });
  }

  return {
    plan_id: buildPlanId(request, now),
    created_at: now.toISOString(),
    total_weeks: 4,
    current_week: 1,
    profile_summary: {
      goals: [...request.goals],
      session_minutes: request.sessionMinutes,
      level: request.level,
      applied_contraindications: request.contraindications.map(
        normalizeContraindication
      ),
    },
    generator_mode: "offline_fallback",
    weeks,
  };
}

/**
 * Erstellt die strukturierten Prompts für den externen LLM-Client.
 * Dem LLM werden ausschließlich bereits vom Safety-Filter freigegebene
 * Übungen übergeben — niemals unsichere `exercise_id`s.
 */
export function buildLlmPlanPrompts(
  request: GeneratePlanRequest,
  safeExercises: readonly Exercise[],
  safeProgressions: readonly Progression[]
): { systemPrompt: string; userPrompt: string } {
  const maleStaminaRule = request.goals.includes("male_stamina")
    ? "SPEZIAL-REGEL male_stamina: Verteile über die 4 Wochen gezielt verschiedene Beckenboden-Übungen (category='bandha' — sowohl isolierte Aktivierung/Intervall-Kontrolle als auch bewusstes Loslassen wie Reverse Kegels und Zwerchfell-Beckenboden-Kopplung), Hüft-/Beckenmobilität (category='asana') und Sympathikus-Dämpfung (category='pranayama'/'relaxation', z. B. verlängerte Ausatmung, Wechselatmung oder konstruktive Ruheposition) in rein sachlicher, anatomischer Sprache (keine expliziten Begriffe)."
    : "";

  const systemPrompt = [
    "Du bist ein präziser, anatomisch und atemphysiologisch arbeitender Trainingsplaner.",
    "Tonalität: Rein sachlich, nüchtern, medizinisch-anatomisch. KEINE Esoterik (keine Chakren, kein Prana, keine Energiekanäle, keine Mantras, keine Aura).",
    "Du darfst AUSSCHLIESSLICH exercise_id-Werte aus dem bereitgestellten sicheren Übungskatalog wählen.",
    maleStaminaRule,
    'Antworte ausschließlich mit validem JSON im Format: { "weeks": [ { "week_number": 1..4, "week_focus": "...", "progression_note": "...", "sessions": [ { "session_id": "w1_s1_d1", "day_of_week": 1..7, "title": "...", "focus": "...", "estimated_minutes": 10|20|30, "blocks": [ { "exercise_id": "...", "duration_seconds": 60..600, "breath_ratio": "4-0-8" | null } ] } ] } ] }.',
  ]
    .filter(Boolean)
    .join("\n");

  const compactCatalog = safeExercises.map((ex) => ({
    exercise_id: ex.exercise_id,
    name_de: ex.name_de,
    category: ex.category,
    goals: ex.goals,
    target_areas: ex.target_areas,
    difficulty: ex.difficulty,
  }));

  const userPrompt = JSON.stringify({
    request: {
      goals: request.goals,
      sessionMinutes: request.sessionMinutes,
      level: request.level,
      totalWeeks: 4,
      sessionsPerWeek: 3,
    },
    allowed_exercises: compactCatalog,
    progressions: safeProgressions,
  });

  return { systemPrompt, userPrompt };
}

/**
 * Hauptfunktion der Plan-Generierung (P2.3):
 * 1. Führt ZUERST den harten Code-Level-Safety-Filter aus (`filterSafeExercises`).
 * 2. Generiert über `llmClient` (falls konfiguriert) oder über den
 *    deterministischen Offline-/Dev-Fallback-Generator einen 4-Wochen-Plan.
 * 3. Validiert das Ergebnis strikt per Zod (`GeneratedPlanSchema`) UND
 *    nachträglich hart per `validatePlanSafety(plan, safeExerciseIds)`.
 */
export async function generatePlan(
  request: GeneratePlanRequest,
  catalog: KnowledgeBaseCatalog,
  options: GeneratePlanOptions = {}
): Promise<GeneratedPlan> {
  const now = options.now?.() ?? new Date();

  // Schritt 1: Harter Code-Level-Safety-Filter VOR jeglicher Plan-Generierung
  const safeExercises = filterSafeExercises(
    catalog.exercises,
    request.contraindications
  );

  if (safeExercises.length === 0) {
    throw new InsufficientSafeExercisesError(
      "Nach Anwendung der Kontraindikationen sind keine sicheren Übungen im Katalog verfügbar."
    );
  }

  const safeExerciseIds = new Set(safeExercises.map((ex) => ex.exercise_id));
  const safeProgressions = catalog.progressions.filter((prog) =>
    safeExerciseIds.has(prog.exercise_id)
  );

  let candidatePlan: GeneratedPlan;

  // Schritt 2: LLM-Aufruf (falls Client konfiguriert) oder Offline-Fallback
  if (options.llmClient) {
    const { systemPrompt, userPrompt } = buildLlmPlanPrompts(
      request,
      safeExercises,
      safeProgressions
    );

    const rawLlmOutput = await options.llmClient.generatePlanJson({
      request,
      safeExercises,
      progressions: safeProgressions,
      systemPrompt,
      userPrompt,
    });

    const draftResult = LlmPlanDraftSchema.safeParse(rawLlmOutput);
    if (!draftResult.success) {
      throw new LlmOutputValidationError(
        `Ungültige LLM-Plan-Struktur: ${draftResult.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`
      );
    }

    candidatePlan = {
      plan_id: buildPlanId(request, now),
      created_at: now.toISOString(),
      total_weeks: 4,
      current_week: 1,
      profile_summary: {
        goals: [...request.goals],
        session_minutes: request.sessionMinutes,
        level: request.level,
        applied_contraindications: request.contraindications.map(
          normalizeContraindication
        ),
      },
      generator_mode: "llm",
      weeks: draftResult.data.weeks,
    };
  } else {
    candidatePlan = generateDeterministicFallbackPlan(
      request,
      safeExercises,
      catalog,
      now
    );
  }

  // Schritt 3a: Strikte Zod-Output-Validierung
  const validatedPlan = GeneratedPlanSchema.parse(candidatePlan);

  // Schritt 3b: Harte nachträgliche Safety-Prüfung (fängt auch halluzinierte/verbotene LLM-IDs ab)
  const safetyCheck = validatePlanSafety(validatedPlan, safeExerciseIds);
  if (!safetyCheck.safe) {
    throw new PlanSafetyError(
      `Plan wurde vom Safety-Filter abgelehnt (${safetyCheck.violations.length} Verstoß/Verstöße).`,
      safetyCheck.violations
    );
  }

  return validatedPlan;
}
