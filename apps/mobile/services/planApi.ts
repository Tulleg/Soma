import {
  GeneratePlanRequestSchema,
  GeneratedPlanSchema,
  getAllExercises,
  getAllProgressions,
  saveUserPlan,
  type AppDatabase,
  type ExerciseRecord,
  type GeneratePlanRequest,
  type GeneratedPlan,
  type Goal,
  type PlanBlock,
  type PlanSession,
  type PlanWeek,
  type ProgressionRecord,
  type SessionMinutes,
  type UserLevel,
  type UserPlanRecord,
  type UserProfileRecord,
} from "@/db";

export const DEFAULT_API_BASE_URL = "http://localhost:3000";
export const DEFAULT_PLAN_API_TIMEOUT_MS = 5000;

export type PlanFetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export type PlanSource = "api" | "local_fallback";

export interface PlanApiOptions {
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: PlanFetchLike;
  readonly now?: () => Date;
  /** Wenn true, wird kein Netzwerkaufruf versucht und direkt der lokale Fallback genutzt. */
  readonly forceOfflineFallback?: boolean;
}

export interface GeneratePlanResult {
  readonly plan: GeneratedPlan;
  readonly source: PlanSource;
  readonly fallbackReason?: string;
}

export interface GenerateAndSavePlanResult extends GeneratePlanResult {
  readonly planRecord: UserPlanRecord;
}

export class InsufficientSafeExercisesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientSafeExercisesError";
  }
}

export type PlanGenerationInput =
  | GeneratePlanRequest
  | Pick<
      UserProfileRecord,
      "goals" | "session_minutes" | "level" | "contraindications"
    >;

const SESSION_DAYS: readonly number[] = [1, 3, 5];

const GOAL_LABELS_DE: Readonly<Record<Goal, string>> = {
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

/**
 * Deterministische Alias-Zuordnung für Kontraindikationen (synchron mit `apps/api/src/safetyFilter.ts`),
 * damit der Offline-Fallback dieselbe harte Sicherheitsgarantie erfüllt wie das Backend.
 */
const CONTRAINDICATION_ALIAS_MAP: Readonly<Record<string, readonly string[]>> =
  {
    knie: ["akute_kniebeschwerden", "akute_knieverletzung"],
    knieprobleme: ["akute_kniebeschwerden", "akute_knieverletzung"],
    knieschmerzen: ["akute_kniebeschwerden", "akute_knieverletzung"],
    kniebeschwerden: ["akute_kniebeschwerden", "akute_knieverletzung"],
    knieverletzung: ["akute_kniebeschwerden", "akute_knieverletzung"],
    akute_kniebeschwerden: ["akute_kniebeschwerden", "akute_knieverletzung"],
    akute_knieverletzung: ["akute_kniebeschwerden", "akute_knieverletzung"],

    bluthochdruck: ["bluthochdruck_unbehandelt"],
    bluthochdruck_unbehandelt: ["bluthochdruck_unbehandelt"],
    unbehandelter_bluthochdruck: ["bluthochdruck_unbehandelt"],
    hoher_blutdruck: ["bluthochdruck_unbehandelt"],
    hypertonie: ["bluthochdruck_unbehandelt"],
    blutdruck_hoch: ["bluthochdruck_unbehandelt"],

    niedriger_blutdruck: ["niedriger_blutdruck", "ausgepraegte_hypotonie"],
    hypotonie: ["niedriger_blutdruck", "ausgepraegte_hypotonie"],
    ausgepraegte_hypotonie: ["niedriger_blutdruck", "ausgepraegte_hypotonie"],

    bandscheibe: ["akuter_bandscheibenvorfall", "akuter_hws_bandscheibenvorfall"],
    bandscheibenvorfall: [
      "akuter_bandscheibenvorfall",
      "akuter_hws_bandscheibenvorfall",
    ],
    akuter_bandscheibenvorfall: [
      "akuter_bandscheibenvorfall",
      "akuter_hws_bandscheibenvorfall",
    ],
    bandscheibenbeschwerden: [
      "akuter_bandscheibenvorfall",
      "akuter_hws_bandscheibenvorfall",
    ],
    bandscheibenprobleme: [
      "akuter_bandscheibenvorfall",
      "akuter_hws_bandscheibenvorfall",
    ],

    rueckenbeschwerden: [
      "akute_rueckenbeschwerden_in_rueckenlage",
      "akute_lws_beschwerden",
      "akuter_bandscheibenvorfall",
      "akute_wirbelsaeulenverletzung",
      "akute_ischiasschmerzen",
    ],
    rueckenprobleme: [
      "akute_rueckenbeschwerden_in_rueckenlage",
      "akute_lws_beschwerden",
      "akuter_bandscheibenvorfall",
      "akute_wirbelsaeulenverletzung",
      "akute_ischiasschmerzen",
    ],
    rueckenschmerzen: [
      "akute_rueckenbeschwerden_in_rueckenlage",
      "akute_lws_beschwerden",
      "akuter_bandscheibenvorfall",
      "akute_wirbelsaeulenverletzung",
      "akute_ischiasschmerzen",
    ],
    lws_beschwerden: ["akute_lws_beschwerden", "akuter_bandscheibenvorfall"],
    ischias: ["akute_ischiasschmerzen"],
    ischiasschmerzen: ["akute_ischiasschmerzen"],

    nackenbeschwerden: [
      "akute_hws_beschwerden",
      "akute_halswirbelsaeulenverletzung",
      "akuter_hws_bandscheibenvorfall",
    ],
    nackenprobleme: [
      "akute_hws_beschwerden",
      "akute_halswirbelsaeulenverletzung",
      "akuter_hws_bandscheibenvorfall",
    ],
    nackenschmerzen: [
      "akute_hws_beschwerden",
      "akute_halswirbelsaeulenverletzung",
      "akuter_hws_bandscheibenvorfall",
    ],
    hws_beschwerden: [
      "akute_hws_beschwerden",
      "akute_halswirbelsaeulenverletzung",
      "akuter_hws_bandscheibenvorfall",
    ],
    akute_hws_beschwerden: [
      "akute_hws_beschwerden",
      "akute_halswirbelsaeulenverletzung",
      "akuter_hws_bandscheibenvorfall",
    ],

    schulterbeschwerden: [
      "akute_schulterverletzung",
      "akute_schulterluxation",
      "impingement_syndrom_akut",
    ],
    schulterprobleme: [
      "akute_schulterverletzung",
      "akute_schulterluxation",
      "impingement_syndrom_akut",
    ],
    schulterschmerzen: [
      "akute_schulterverletzung",
      "akute_schulterluxation",
      "impingement_syndrom_akut",
    ],
    schulterverletzung: [
      "akute_schulterverletzung",
      "akute_schulterluxation",
      "impingement_syndrom_akut",
    ],
    akute_schulterverletzung: [
      "akute_schulterverletzung",
      "akute_schulterluxation",
      "impingement_syndrom_akut",
    ],

    handgelenksbeschwerden: [
      "akute_handgelenksverletzung",
      "akute_karpaltunnel_beschwerden",
    ],
    handgelenksprobleme: [
      "akute_handgelenksverletzung",
      "akute_karpaltunnel_beschwerden",
    ],
    handgelenksverletzung: [
      "akute_handgelenksverletzung",
      "akute_karpaltunnel_beschwerden",
    ],
    akute_handgelenksverletzung: [
      "akute_handgelenksverletzung",
      "akute_karpaltunnel_beschwerden",
    ],
    karpaltunnel: ["akute_karpaltunnel_beschwerden"],

    nasennebenhoehlenentzuendung: [
      "akute_nasennebenhoehlenentzuendung",
      "akute_nasenatmungsbehinderung",
    ],
    akute_nasennebenhoehlenentzuendung: [
      "akute_nasennebenhoehlenentzuendung",
      "akute_nasenatmungsbehinderung",
    ],
    sinusitis: [
      "akute_nasennebenhoehlenentzuendung",
      "akute_nasenatmungsbehinderung",
    ],
    nasenatmungsbehinderung: [
      "akute_nasenatmungsbehinderung",
      "akute_nasennebenhoehlenentzuendung",
    ],

    schwangerschaft: [
      "schwangerschaft",
      "fortgeschrittene_schwangerschaft_rueckenlage",
    ],
    schwanger: [
      "schwangerschaft",
      "fortgeschrittene_schwangerschaft_rueckenlage",
    ],

    schwindel: ["schwindel_akut", "schwindelneigung"],
    schwindel_akut: ["schwindel_akut", "schwindelneigung"],

    beckenbodenbeschwerden: [
      "akute_beckenbodenentzuendung",
      "akute_beckenbodenverspannung",
      "chronisches_beckenschmerzsyndrom_hyperton",
      "frische_urologische_operation",
      "frische_operation_im_beckenbereich",
    ],
    beckenbodenverspannung: [
      "akute_beckenbodenverspannung",
      "chronisches_beckenschmerzsyndrom_hyperton",
    ],
    beckenbodenentzuendung: [
      "akute_beckenbodenentzuendung",
      "frische_urologische_operation",
      "frische_operation_im_beckenbereich",
    ],
    urologische_operation: [
      "frische_urologische_operation",
      "frische_operation_im_beckenbereich",
    ],

    hueftbeschwerden: [
      "akute_hueftgelenksbeschwerden",
      "akute_hueftprothese_fruehphase",
      "hueftendoprothese_frisch",
    ],
    hueftprobleme: [
      "akute_hueftgelenksbeschwerden",
      "akute_hueftprothese_fruehphase",
      "hueftendoprothese_frisch",
    ],
    hueftprothese: [
      "akute_hueftprothese_fruehphase",
      "hueftendoprothese_frisch",
    ],

    glaukom: ["glaukom", "erhoehter_augeninnendruck"],
    gruener_star: ["glaukom", "erhoehter_augeninnendruck"],
    augeninnendruck: ["glaukom", "erhoehter_augeninnendruck"],

    bauchoperation: ["akute_bauchoperation", "bauchwandhernie"],
    hernie: ["bauchwandhernie", "leistenbruch"],
    leistenbruch: ["leistenbruch", "bauchwandhernie"],

    herz_kreislauf_erkrankung: [
      "schwere_herz_kreislauf_erkrankung",
      "schwere_herzinsuffizienz",
    ],
    herzinsuffizienz: [
      "schwere_herzinsuffizienz",
      "schwere_herz_kreislauf_erkrankung",
    ],
  };

/**
 * Liefert die konfigurierte Backend-Basis-URL (`EXPO_PUBLIC_API_URL`,
 * Standard: `http://localhost:3000`) ohne abschließenden Slash.
 */
export function getApiBaseUrl(overrideUrl?: string): string {
  const candidate =
    overrideUrl ?? process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_BASE_URL;
  const trimmed = candidate.trim();
  if (!trimmed) {
    return DEFAULT_API_BASE_URL;
  }
  return trimmed.replace(/\/+$/, "");
}

/**
 * Normalisiert eine Kontraindikation deterministisch in `snake_case`.
 */
export function normalizeContraindication(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

/**
 * Erweitert Nutzer-Kontraindikationen um medizinische Alias-Slugs aus der Knowledge Base.
 */
export function expandUserContraindications(
  userContraindications: readonly string[]
): ReadonlySet<string> {
  const blocked = new Set<string>();

  for (const rawEntry of userContraindications) {
    const normalized = normalizeContraindication(rawEntry);
    if (!normalized) continue;

    blocked.add(normalized);

    const directAliases = CONTRAINDICATION_ALIAS_MAP[normalized];
    if (directAliases) {
      for (const alias of directAliases) {
        blocked.add(alias);
      }
    }

    const tokens = normalized.split("_").filter((token) => token.length >= 4);
    for (const token of tokens) {
      const tokenAliases = CONTRAINDICATION_ALIAS_MAP[token];
      if (tokenAliases) {
        for (const alias of tokenAliases) {
          blocked.add(alias);
        }
      }
    }
  }

  return blocked;
}

/**
 * HARTER CODE-LEVEL-SAFETY-FILTER (Offline-Resilienz gemäß CLAUDE.md):
 * Entfernt deterministisch alle Übungen, die mit den Kontraindikationen
 * des Nutzers kollidieren.
 */
export function filterSafeExercisesLocally<
  T extends Pick<ExerciseRecord, "exercise_id" | "contraindications">,
>(exercises: readonly T[], userContraindications: readonly string[]): T[] {
  const blocked = expandUserContraindications(userContraindications);
  if (blocked.size === 0) {
    return [...exercises];
  }

  return exercises.filter((exercise) => {
    for (const rawContra of exercise.contraindications) {
      const normalized = normalizeContraindication(rawContra);
      if (normalized && blocked.has(normalized)) {
        return false;
      }
    }
    return true;
  });
}

function normalizePlanGenerationInput(
  input: PlanGenerationInput
): GeneratePlanRequest {
  if ("session_minutes" in input) {
    return GeneratePlanRequestSchema.parse({
      goals: [...input.goals],
      sessionMinutes: input.session_minutes,
      level: input.level,
      contraindications: [...input.contraindications],
    });
  }

  return GeneratePlanRequestSchema.parse({
    goals: [...input.goals],
    sessionMinutes: input.sessionMinutes,
    level: input.level,
    contraindications: [...input.contraindications],
  });
}

function maxDifficultyForLevel(level: UserLevel): number {
  if (level === 1) return 2;
  if (level === 2) return 3;
  return 5;
}

function scoreExerciseForRequest(
  exercise: ExerciseRecord,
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
  pool: readonly ExerciseRecord[],
  usedInSession: ReadonlySet<string>,
  rotationOffset: number
): ExerciseRecord | null {
  const available = pool.filter((ex) => !usedInSession.has(ex.exercise_id));
  if (available.length === 0) {
    return null;
  }
  const index = rotationOffset % available.length;
  return available[index] ?? available[0] ?? null;
}

function resolveProgressionForFallback(
  exercise: ExerciseRecord,
  progressionsByExercise: ReadonlyMap<string, readonly ProgressionRecord[]>,
  weekNumber: number,
  level: UserLevel
): { durationSeconds: number; breathRatio: string | null } {
  const entries = progressionsByExercise.get(exercise.exercise_id);
  const effectiveWeek = weekNumber + (level - 1);

  if (entries && entries.length > 0) {
    let matched: ProgressionRecord | undefined;
    for (const candidate of entries) {
      if (candidate.week_number <= effectiveWeek) {
        matched = candidate;
      } else {
        break;
      }
    }
    const chosen = matched ?? entries[0];
    if (chosen) {
      const weekStepBonus = entries.length === 1 ? (weekNumber - 1) * 15 : 0;
      return {
        durationSeconds: Math.min(600, chosen.duration_seconds + weekStepBonus),
        breathRatio: chosen.breath_ratio,
      };
    }
  }

  const baseDuration =
    exercise.category === "pranayama" || exercise.category === "relaxation"
      ? 180
      : 120;

  return {
    durationSeconds: baseDuration + (weekNumber - 1) * 15,
    breathRatio: null,
  };
}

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
  if (goals.includes("male_stamina")) {
    const byWeek: Readonly<
      Record<number, { weekFocus: string; progressionNote: string }>
    > = {
      1: {
        weekFocus:
          "Wahrnehmung von Beckenboden, Hüftmobilität & ruhigem Atemrhythmus",
        progressionNote:
          "Sauberes Anspannen und bewusstes Loslassen des Beckenbodens ohne Pressatmung etablieren.",
      },
      2: {
        weekFocus:
          "Koordination von Zwerchfellatmung, Becken-Entlastung & Sympathikus-Dämpfung",
        progressionNote:
          "Ausatmung gezielt verlängern und Beckenboden-Entspannung im Ausatemfluss vertiefen.",
      },
      3: {
        weekFocus:
          "Belastbare Beckenboden-Kontrolle & erweiterte Atem-Haltephasen",
        progressionNote:
          "Kontrollierte Haltedauern und Atemverhältnisse gemäß Progressionsstufe ruhig ausbauen.",
      },
      4: {
        weekFocus:
          "Stabilisierung von Ausdauer, Nervensystem-Kontrolle & Hüftbeweglichkeit",
        progressionNote:
          "Ruhige Umschaltung zwischen Aktivierung und vollständiger Muskelentspannung festigen.",
      },
    };
    return (
      byWeek[weekNumber] ?? {
        weekFocus: "Beckenboden-Kontrolle & Atemregulation",
        progressionNote: "Kontrollierte Steigerung von Dauer und Atemrhythmus.",
      }
    );
  }

  const primaryGoalLabel =
    goals
      .slice(0, 2)
      .map((goal) => GOAL_LABELS_DE[goal])
      .join(" & ") || "Allgemeine Praxis";

  const notesByWeek: Readonly<Record<number, string>> = {
    1: "Grundlagen in ruhigem Tempo aufbauen und saubere anatomische Ausrichtung sichern.",
    2: "Übungsdauern behutsam verlängern und gleichmäßige Nasenatmung stabilisieren.",
    3: "Atemverhältnisse und Haltezeiten entsprechend der Progressionsstufen moderat steigern.",
    4: "Routine festigen und Übergänge zwischen Mobilisation, Atmung und Entspannung fließend gestalten.",
  };

  return {
    weekFocus: primaryGoalLabel,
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
  if (request.goals.includes("male_stamina")) {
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
      focus:
        "Strukturierter Einstieg aus Mobilisation, gezieltem Fokusblock und ruhiger Atmung.",
    },
    {
      title: `Vertiefung: ${primaryLabel}`,
      focus:
        "Ausgewogene Sequenz zur Förderung von Beweglichkeit, Stabilität und Atemkontrolle.",
    },
    {
      title: `Regeneration & Fokus: ${primaryLabel}`,
      focus:
        "Ruhige Integration mit Schwerpunkt auf Atemführung und körperlicher Entspannung.",
    },
  ];
  const picked = templates[sessionIdx % templates.length]!;
  return {
    title: `W${weekNumber} · ${picked.title}`,
    focus: picked.focus,
  };
}

function buildLocalPlanId(request: GeneratePlanRequest, now: Date): string {
  const goalSlug = request.goals.slice(0, 2).join("_");
  const stamp = now
    .toISOString()
    .replace(/[-:T.Z]/g, "")
    .slice(0, 17);
  return `plan_local_${goalSlug}_l${request.level}_${request.sessionMinutes}m_${stamp}`;
}

/**
 * Deterministischer Offline-Fallback-Generator auf Basis der lokal geseedeten
 * SQLite-Übungen (`exercises` & `progressions`) unter strenger Beachtung der
 * Kontraindikationen.
 */
export function generateLocalFallbackPlan(
  db: AppDatabase,
  input: PlanGenerationInput,
  options: { now?: () => Date } = {}
): GeneratedPlan {
  const request = normalizePlanGenerationInput(input);
  const now = options.now?.() ?? new Date();

  const allExercises = getAllExercises(db);
  const safeExercises = filterSafeExercisesLocally(
    allExercises,
    request.contraindications
  );

  if (safeExercises.length === 0) {
    throw new InsufficientSafeExercisesError(
      "Nach Anwendung der Kontraindikationen sind lokal keine sicheren Übungen verfügbar."
    );
  }

  const allProgressions = getAllProgressions(db);
  const progressionsByExercise = new Map<string, ProgressionRecord[]>();
  for (const prog of allProgressions) {
    const existing = progressionsByExercise.get(prog.exercise_id);
    if (existing) {
      existing.push(prog);
    } else {
      progressionsByExercise.set(prog.exercise_id, [prog]);
    }
  }

  const maxDiff = maxDifficultyForLevel(request.level);
  const scoredAll = [...safeExercises].sort((a, b) => {
    const scoreDiff =
      scoreExerciseForRequest(b, request) - scoreExerciseForRequest(a, request);
    if (scoreDiff !== 0) return scoreDiff;
    if (a.difficulty !== b.difficulty) return a.difficulty - b.difficulty;
    return a.exercise_id.localeCompare(b.exercise_id);
  });

  const levelFriendly = scoredAll.filter((ex) => ex.difficulty <= maxDiff);
  const primaryPool = levelFriendly.length >= 3 ? levelFriendly : scoredAll;

  const byCategory = (
    category: ExerciseRecord["category"],
    predicate?: (ex: ExerciseRecord) => boolean
  ): ExerciseRecord[] => {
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
    return (
      scoreExerciseForRequest(b, request) - scoreExerciseForRequest(a, request)
    );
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

    for (
      let sessionIdx = 0;
      sessionIdx < SESSION_DAYS.length;
      sessionIdx += 1
    ) {
      const dayOfWeek = SESSION_DAYS[sessionIdx] ?? sessionIdx + 1;
      const rotation = (weekNumber - 1) * SESSION_DAYS.length + sessionIdx;
      const used = new Set<string>();
      const chosenExercises: ExerciseRecord[] = [];

      const addFromPool = (
        pool: readonly ExerciseRecord[],
        offset = rotation
      ): void => {
        const picked = pickCandidate(pool, used, offset);
        if (picked) {
          used.add(picked.exercise_id);
          chosenExercises.push(picked);
        }
      };

      if (isMaleStamina) {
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
        const prog = resolveProgressionForFallback(
          exercise,
          progressionsByExercise,
          weekNumber,
          request.level
        );
        return {
          exercise_id: exercise.exercise_id,
          duration_seconds: prog.durationSeconds,
          breath_ratio: prog.breathRatio,
        };
      });

      const calibratedBlocks = calibrateBlockDurations(
        rawBlocks,
        request.sessionMinutes
      );
      const totalSeconds = calibratedBlocks.reduce(
        (sum, block) => sum + block.duration_seconds,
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

  return GeneratedPlanSchema.parse({
    plan_id: buildLocalPlanId(request, now),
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
  });
}

function areAllPlanExercisesSafeAndKnown(
  plan: GeneratedPlan,
  safeExerciseIds: ReadonlySet<string>
): boolean {
  for (const week of plan.weeks) {
    for (const session of week.sessions) {
      for (const block of session.blocks) {
        if (!safeExerciseIds.has(block.exercise_id)) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Sendet das Nutzerprofil an `POST /api/generate-plan` und validiert die
 * Server-Antwort strikt mit Zod gegen `DATA_CONTRACT.md`.
 */
export async function fetchPlanFromApi(
  input: PlanGenerationInput,
  options: PlanApiOptions = {}
): Promise<GeneratedPlan> {
  const request = normalizePlanGenerationInput(input);
  const fetchFn: PlanFetchLike | undefined =
    options.fetchImpl ??
    (typeof globalThis.fetch === "function"
      ? (url, init) => globalThis.fetch(url, init)
      : undefined);

  if (!fetchFn) {
    throw new Error("Fetch-API ist in dieser Umgebung nicht verfügbar.");
  }

  const baseUrl = getApiBaseUrl(options.baseUrl);
  const endpoint = `${baseUrl}/api/generate-plan`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PLAN_API_TIMEOUT_MS;

  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  if (controller && timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
  }

  try {
    const response = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(request),
      signal: controller?.signal,
    });

    if (!response.ok) {
      throw new Error(`Backend-Antwort fehlgeschlagen (HTTP ${response.status}).`);
    }

    const rawBody: unknown = await response.json();
    const parsed = GeneratedPlanSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new Error(
        `Ungültige Plan-Antwort vom Backend: ${parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`
      );
    }

    return parsed.data;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Erstellt einen personalisierten 4-Wochen-Plan über das Backend (`POST /api/generate-plan`).
 * Bei Nichterreichbarkeit, Timeout, ungültiger Zod-Antwort oder Kontraindikations-Konflikt
 * greift deterministisch der lokale SQLite-Fallback, sodass der Nutzer niemals hängen bleibt.
 */
export async function generatePlanWithFallback(
  db: AppDatabase,
  input: PlanGenerationInput,
  options: PlanApiOptions = {}
): Promise<GeneratePlanResult> {
  const request = normalizePlanGenerationInput(input);
  const allExercises = getAllExercises(db);
  const safeExercises = filterSafeExercisesLocally(
    allExercises,
    request.contraindications
  );
  const safeExerciseIds = new Set(safeExercises.map((ex) => ex.exercise_id));

  if (!options.forceOfflineFallback) {
    try {
      const apiPlan = await fetchPlanFromApi(request, options);
      if (
        allExercises.length === 0 ||
        areAllPlanExercisesSafeAndKnown(apiPlan, safeExerciseIds)
      ) {
        return {
          plan: apiPlan,
          source: "api",
        };
      }

      const fallbackPlan = generateLocalFallbackPlan(db, request, {
        now: options.now,
      });
      return {
        plan: fallbackPlan,
        source: "local_fallback",
        fallbackReason: "safety_or_catalog_mismatch",
      };
    } catch (error) {
      const fallbackPlan = generateLocalFallbackPlan(db, request, {
        now: options.now,
      });
      return {
        plan: fallbackPlan,
        source: "local_fallback",
        fallbackReason:
          error instanceof Error ? error.message : "network_unavailable",
      };
    }
  }

  const fallbackPlan = generateLocalFallbackPlan(db, request, {
    now: options.now,
  });
  return {
    plan: fallbackPlan,
    source: "local_fallback",
    fallbackReason: "forced_offline_fallback",
  };
}

/**
 * Generiert einen validen 4-Wochen-Plan (API mit Offline-Fallback) und speichert
 * ihn sofort in SQLite (`user_plans`).
 */
export async function generateAndSavePlan(
  db: AppDatabase,
  input: PlanGenerationInput,
  options: PlanApiOptions = {}
): Promise<GenerateAndSavePlanResult> {
  const result = await generatePlanWithFallback(db, input, options);
  const planRecord = saveUserPlan(db, result.plan);

  return {
    ...result,
    planRecord,
  };
}
