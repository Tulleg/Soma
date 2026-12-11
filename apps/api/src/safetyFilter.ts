import {
  GeneratedPlanSchema,
  type Exercise,
  type GeneratedPlan,
  type PlanSession,
  type PlanWeek,
} from "./schemas.js";

/**
 * Deterministische Zuordnung häufiger Nutzereingaben & Onboarding-Begriffe
 * auf die standardisierten Kontraindikations-Slugs aus `yoga_knowledge_base.json`.
 *
 * Wichtig: Bewusst getrennt gehalten für gegensätzliche Befunde (z. B.
 * Bluthochdruck vs. niedriger Blutdruck / Hypotonie).
 */
const CONTRAINDICATION_ALIAS_MAP: Readonly<Record<string, readonly string[]>> =
  {
    // Knie
    knie: ["akute_kniebeschwerden", "akute_knieverletzung"],
    knieprobleme: ["akute_kniebeschwerden", "akute_knieverletzung"],
    knieschmerzen: ["akute_kniebeschwerden", "akute_knieverletzung"],
    kniebeschwerden: ["akute_kniebeschwerden", "akute_knieverletzung"],
    knieverletzung: ["akute_kniebeschwerden", "akute_knieverletzung"],
    akute_kniebeschwerden: ["akute_kniebeschwerden", "akute_knieverletzung"],
    akute_knieverletzung: ["akute_kniebeschwerden", "akute_knieverletzung"],

    // Bluthochdruck (blockt niemals niedriger_blutdruck / hypotonie)
    bluthochdruck: ["bluthochdruck_unbehandelt"],
    bluthochdruck_unbehandelt: ["bluthochdruck_unbehandelt"],
    unbehandelter_bluthochdruck: ["bluthochdruck_unbehandelt"],
    hoher_blutdruck: ["bluthochdruck_unbehandelt"],
    hypertonie: ["bluthochdruck_unbehandelt"],
    blutdruck_hoch: ["bluthochdruck_unbehandelt"],

    // Niedriger Blutdruck
    niedriger_blutdruck: ["niedriger_blutdruck", "ausgepraegte_hypotonie"],
    hypotonie: ["niedriger_blutdruck", "ausgepraegte_hypotonie"],
    ausgepraegte_hypotonie: ["niedriger_blutdruck", "ausgepraegte_hypotonie"],

    // Bandscheibe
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

    // Rücken / LWS / Wirbelsäule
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

    // Nacken / HWS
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

    // Schulter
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

    // Handgelenk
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

    // Nase / Nebenhöhlen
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

    // Schwangerschaft
    schwangerschaft: [
      "schwangerschaft",
      "fortgeschrittene_schwangerschaft_rueckenlage",
    ],
    schwanger: [
      "schwangerschaft",
      "fortgeschrittene_schwangerschaft_rueckenlage",
    ],

    // Schwindel
    schwindel: ["schwindel_akut", "schwindelneigung"],
    schwindel_akut: ["schwindel_akut", "schwindelneigung"],

    // Becken / Beckenboden / Urologie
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

    // Hüfte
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

    // Augen / Glaukom
    glaukom: ["glaukom", "erhoehter_augeninnendruck"],
    gruener_star: ["glaukom", "erhoehter_augeninnendruck"],
    augeninnendruck: ["glaukom", "erhoehter_augeninnendruck"],

    // Bauch / Hernie
    bauchoperation: ["akute_bauchoperation", "bauchwandhernie"],
    hernie: ["bauchwandhernie", "leistenbruch"],
    leistenbruch: ["leistenbruch", "bauchwandhernie"],

    // Herz-Kreislauf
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
 * Esoterik- und Compliance-Blacklist gemäß CLAUDE.md Abschnitt 1 & 4.
 * Prüft generierte Plan-Texte (z. B. von einem LLM) auf unzulässige Begriffe.
 */
const FORBIDDEN_TEXT_PATTERNS: readonly RegExp[] = [
  /\bchakras?\b/i,
  /\bprana\b/i,
  /\bkundalini\b/i,
  /\benergiekan[aä]l(?:e|en)?\b/i,
  /\bmeridian(?:e|en)?\b/i,
  /\baura\b/i,
  /\bmantras?\b/i,
  /\bnadis?\b/i,
  /\bdrittes\s+auge\b/i,
  /\bkosmisch(?:e|er|es|en)?\b/i,
];

/**
 * Normalisiert eine Kontraindikation deterministisch und case-insensitive
 * in einen einheitlichen `snake_case`-Schlüssel (inkl. deutscher Umlaute).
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
 * Erzeugt die vollständige Menge aller normalisierten Kontraindikations-Schlüssel,
 * die aufgrund der Nutzereingaben deterministisch gesperrt werden müssen.
 */
export function expandUserContraindications(
  userContraindications: readonly string[]
): ReadonlySet<string> {
  const blocked = new Set<string>();

  for (const rawEntry of userContraindications) {
    const normalized = normalizeContraindication(rawEntry);
    if (!normalized) {
      continue;
    }

    blocked.add(normalized);

    const directAliases = CONTRAINDICATION_ALIAS_MAP[normalized];
    if (directAliases) {
      for (const alias of directAliases) {
        blocked.add(alias);
      }
    }

    // Falls der Nutzer z. B. "akute Knieprobleme" oder "starker Bluthochdruck" eingibt,
    // prüfen wir zusätzlich die einzelnen Token gegen die sichere Alias-Tabelle.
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
 * Prüft deterministisch, ob eine Übung mit mindestens einer Kontraindikation
 * des Nutzers kollidiert.
 */
export function hasContraindicationConflict(
  exercise: Pick<Exercise, "contraindications">,
  blockedContraindications: ReadonlySet<string>
): boolean {
  if (blockedContraindications.size === 0) {
    return false;
  }

  for (const rawExerciseContra of exercise.contraindications) {
    const normalized = normalizeContraindication(rawExerciseContra);
    if (!normalized) {
      continue;
    }
    if (blockedContraindications.has(normalized)) {
      return true;
    }
  }

  return false;
}

/**
 * HARTER CODE-LEVEL-SAFETY-FILTER (PFLICHT gemäß CLAUDE.md):
 * Entfernt deterministisch und unabhängig vom LLM jede Übung, die mit
 * mindestens einer Kontraindikation des Nutzers kollidiert.
 */
export function filterSafeExercises<
  T extends Pick<Exercise, "exercise_id" | "contraindications">,
>(exercises: readonly T[], userContraindications: readonly string[]): T[] {
  const blocked = expandUserContraindications(userContraindications);
  if (blocked.size === 0) {
    return [...exercises];
  }

  return exercises.filter(
    (exercise) => !hasContraindicationConflict(exercise, blocked)
  );
}

export interface PlanSafetyViolation {
  readonly week_number: number;
  readonly session_id: string | null;
  readonly block_index: number | null;
  readonly exercise_id: string | null;
  readonly reason:
    | "unsafe_or_unknown_exercise_id"
    | "esoteric_or_non_compliant_text";
  readonly detail: string;
}

export interface PlanSafetyResult {
  readonly safe: boolean;
  readonly violations: readonly PlanSafetyViolation[];
  readonly sanitizedPlan: GeneratedPlan | null;
}

export class PlanSafetyError extends Error {
  public readonly violations: readonly PlanSafetyViolation[];

  constructor(message: string, violations: readonly PlanSafetyViolation[]) {
    super(message);
    this.name = "PlanSafetyError";
    this.violations = violations;
  }
}

function findForbiddenTerm(text: string): string | null {
  for (const pattern of FORBIDDEN_TEXT_PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      return match[0];
    }
  }
  return null;
}

/**
 * NACHTRÄGLICHE PLAN-SICHERHEITSPRÜFUNG (PFLICHT gemäß CLAUDE.md):
 * Prüft einen erzeugten Plan (insbesondere vom LLM) hart gegen die Menge der
 * zulässigen, sicheren `exercise_id`s sowie gegen verbotene Esoterik-Begriffe.
 *
 * - Bei Verstößen ist `safe === false` und `violations` listet jeden Treffer exakt auf.
 * - Zusätzlich wird `sanitizedPlan` berechnet (Bereinigung unsicherer Blöcke),
 *   sofern nach Entfernung noch ein gültiger 4-Wochen-Plan mit mindestens einer
 *   Übung pro Session entsteht; andernfalls ist `sanitizedPlan === null`.
 */
export function validatePlanSafety(
  plan: GeneratedPlan,
  safeExerciseIds: ReadonlySet<string> | readonly string[]
): PlanSafetyResult {
  const allowedIds =
    safeExerciseIds instanceof Set
      ? safeExerciseIds
      : new Set<string>(safeExerciseIds);

  const violations: PlanSafetyViolation[] = [];
  let hasTextViolation = false;

  const sanitizedWeeks: PlanWeek[] = [];

  for (const week of plan.weeks) {
    for (const fieldValue of [week.week_focus, week.progression_note]) {
      const forbidden = findForbiddenTerm(fieldValue);
      if (forbidden) {
        hasTextViolation = true;
        violations.push({
          week_number: week.week_number,
          session_id: null,
          block_index: null,
          exercise_id: null,
          reason: "esoteric_or_non_compliant_text",
          detail: `Unzulässiger Begriff '${forbidden}' in Woche ${week.week_number}.`,
        });
      }
    }

    const sanitizedSessions: PlanSession[] = [];

    for (const session of week.sessions) {
      for (const fieldValue of [session.title, session.focus]) {
        const forbidden = findForbiddenTerm(fieldValue);
        if (forbidden) {
          hasTextViolation = true;
          violations.push({
            week_number: week.week_number,
            session_id: session.session_id,
            block_index: null,
            exercise_id: null,
            reason: "esoteric_or_non_compliant_text",
            detail: `Unzulässiger Begriff '${forbidden}' in Session '${session.session_id}'.`,
          });
        }
      }

      const safeBlocks = session.blocks.filter((block, blockIndex) => {
        if (allowedIds.has(block.exercise_id)) {
          return true;
        }
        violations.push({
          week_number: week.week_number,
          session_id: session.session_id,
          block_index: blockIndex,
          exercise_id: block.exercise_id,
          reason: "unsafe_or_unknown_exercise_id",
          detail: `Übung '${block.exercise_id}' ist nicht in der sicheren Übungsmenge enthalten.`,
        });
        return false;
      });

      if (safeBlocks.length > 0) {
        const totalSeconds = safeBlocks.reduce(
          (sum, block) => sum + block.duration_seconds,
          0
        );
        sanitizedSessions.push({
          ...session,
          estimated_minutes: Math.max(1, Math.round(totalSeconds / 60)),
          blocks: safeBlocks,
        });
      }
    }

    sanitizedWeeks.push({
      ...week,
      sessions: sanitizedSessions,
    });
  }

  if (violations.length === 0) {
    return {
      safe: true,
      violations: [],
      sanitizedPlan: plan,
    };
  }

  let sanitizedPlan: GeneratedPlan | null = null;
  if (!hasTextViolation) {
    const candidate = {
      ...plan,
      weeks: sanitizedWeeks,
    };
    const parsedCandidate = GeneratedPlanSchema.safeParse(candidate);
    if (parsedCandidate.success) {
      sanitizedPlan = parsedCandidate.data;
    }
  }

  return {
    safe: false,
    violations,
    sanitizedPlan,
  };
}
