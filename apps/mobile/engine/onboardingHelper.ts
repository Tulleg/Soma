import type { Goal, SessionMinutes, UserLevel } from "@/db/validation";

import { formatContraindicationLabel } from "./singleExerciseHelper";

/**
 * Verbindlicher Pflicht-Disclaimer gemäß CLAUDE.md Abschnitt 4 & DESIGN_SYSTEM.md 3E.
 */
export const MANDATORY_HEALTH_DISCLAIMER =
  "Trainings- und Entspannungsprogramm, ersetzt keine ärztliche oder urologische Beratung.";

export const ONBOARDING_TOTAL_STEPS = 5 as const;

export type OnboardingStep = 1 | 2 | 3 | 4 | 5;

export interface OnboardingGoalOption {
  readonly value: Goal;
  readonly title: string;
  readonly subtitle: string;
}

export interface OnboardingDurationOption {
  readonly minutes: SessionMinutes;
  readonly label: string;
  readonly subtitle: string;
}

export interface OnboardingLevelOption {
  readonly level: UserLevel;
  readonly title: string;
  readonly subtitle: string;
}

export interface OnboardingContraindicationOption {
  readonly slug: string;
  readonly label: string;
  readonly subtitle: string;
}

export const ONBOARDING_GOAL_OPTIONS: readonly OnboardingGoalOption[] = [
  {
    value: "stress_relief",
    title: "Stressabbau & Nervensystem-Reset",
    subtitle:
      "Vagusnerv gezielt ansprechen, Atemrhythmus verlangsamen und Anspannung lösen.",
  },
  {
    value: "sleep",
    title: "Besserer Schlaf & Abend-Beruhigung",
    subtitle:
      "Verlängerte Ausatmung und ruhige Mobilisation für eine entspannte Abendroutine.",
  },
  {
    value: "core_stability",
    title: "Rumpfstabilität & Haltung",
    subtitle:
      "Tiefe Rumpfmuskulatur, aufrechte Wirbelsäule und kontrollierte Balance.",
  },
  {
    value: "mobility",
    title: "Mobilität (Rücken & Hüfte)",
    subtitle:
      "Funktionelle Beweglichkeit für Lendenwirbelsäule, Brustwirbelsäule und Hüfte.",
  },
  {
    value: "male_stamina",
    title: "Ausdauer & Beckenboden-Kontrolle",
    subtitle:
      "Verzögerung des Orgasmus / mehr Kontrolle durch Nervensystem- & Beckenboden-Training",
  },
  {
    value: "general_wellbeing",
    title: "Allgemeines Wohlbefinden",
    subtitle:
      "Ausgewogene Mischung aus Atemführung, Gelenkmobilisation und Regeneration.",
  },
];

export const ONBOARDING_DURATION_OPTIONS: readonly OnboardingDurationOption[] = [
  {
    minutes: 10,
    label: "10 Min.",
    subtitle: "Kompakte Kernroutine — leicht im Alltag unterzubringen.",
  },
  {
    minutes: 20,
    label: "20 Min.",
    subtitle: "Ausgewogene Einheit aus Atmung, Mobilisation und Ausklang.",
  },
  {
    minutes: 30,
    label: "30 Min.",
    subtitle: "Vertiefte Praxis mit ruhigen Übergängen und längerer Atemführung.",
  },
];

export const ONBOARDING_LEVEL_OPTIONS: readonly OnboardingLevelOption[] = [
  {
    level: 1,
    title: "Einsteiger",
    subtitle:
      "Neu bei Atemübungen oder Yoga — klare Grundtechniken und sanfte Rhythmen.",
  },
  {
    level: 2,
    title: "Leicht fortgeschritten",
    subtitle:
      "Grundlagen vertraut — bereit für strukturierte Steigerungen von Dauer & Takt.",
  },
  {
    level: 3,
    title: "Erfahren",
    subtitle:
      "Regelmäßige Praxis — längere Atemhaltephasen und vertiefte Körperkontrolle.",
  },
];

/**
 * Häufige Kontraindikationen mit exakt den Slugs aus `yoga_knowledge_base.json`,
 * damit der Safety-Filter in Phase 2.3 direkte Übereinstimmungen erkennt.
 */
export const ONBOARDING_CONTRAINDICATION_OPTIONS: readonly OnboardingContraindicationOption[] =
  [
    {
      slug: "akute_kniebeschwerden",
      label: "Knieprobleme",
      subtitle: "Schmerzen, Instabilität oder Reizung im Kniegelenk.",
    },
    {
      slug: "bluthochdruck_unbehandelt",
      label: "Bluthochdruck",
      subtitle:
        "Erhöhter oder unbehandelter Blutdruck (schließt starkes Atemhalten & Umkehrhaltungen aus).",
    },
    {
      slug: "akuter_bandscheibenvorfall",
      label: "Bandscheiben- / Rückenbeschwerden",
      subtitle: "Akute Beschwerden im unteren Rücken oder an der Wirbelsäule.",
    },
    {
      slug: "akute_handgelenksverletzung",
      label: "Handgelenksbeschwerden",
      subtitle: "Schmerzen bei Stützbelastungen auf den Händen.",
    },
    {
      slug: "akute_nasennebenhoehlenentzuendung",
      label: "Akute Nasennebenhöhlenentzündung",
      subtitle: "Eingeschränkte Nasenatmung oder Druckgefühl im Stirnbereich.",
    },
    {
      slug: "akute_schulterverletzung",
      label: "Schulterbeschwerden",
      subtitle: "Reizung oder eingeschränkte Beweglichkeit im Schultergelenk.",
    },
  ];

const GOAL_TITLE_MAP: Record<Goal, string> = {
  stress_relief: "Stressabbau & Nervensystem-Reset",
  sleep: "Besserer Schlaf & Abend-Beruhigung",
  core_stability: "Rumpfstabilität & Haltung",
  mobility: "Mobilität (Rücken & Hüfte)",
  male_stamina: "Ausdauer & Beckenboden-Kontrolle",
  general_wellbeing: "Allgemeines Wohlbefinden",
};

const LEVEL_LABEL_MAP: Record<UserLevel, string> = {
  1: "Einsteiger",
  2: "Leicht fortgeschritten",
  3: "Erfahren",
};

const CONTRAINDICATION_LABEL_MAP: Record<string, string> = Object.fromEntries(
  ONBOARDING_CONTRAINDICATION_OPTIONS.map((option) => [
    option.slug,
    option.label,
  ])
);

export const PRESET_CONTRAINDICATION_SLUGS = new Set(
  ONBOARDING_CONTRAINDICATION_OPTIONS.map((option) => option.slug)
);

/**
 * Normalisiert eine Freitext-Eingabe (z. B. „Nacken-Verspannung (links)“)
 * in ein DATA_CONTRACT-konformes `snake_case`-Tag (z. B. `nacken_verspannung_links`).
 * Gibt `null` zurück, wenn keine gültigen Buchstaben/Ziffern enthalten sind.
 */
export function normalizeContraindicationTag(raw: string): string | null {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");

  return normalized.length > 0 ? normalized : null;
}

/**
 * Zerlegt eine Freitext-Eingabe (komma- oder semikolongetrennt) in eindeutige,
 * normalisierte `snake_case`-Kontraindikations-Tags.
 */
export function parseContraindicationInput(raw: string): string[] {
  const parts = raw.split(/[,;]+/);
  const result: string[] = [];
  const seen = new Set<string>();

  for (const part of parts) {
    const tag = normalizeContraindicationTag(part);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      result.push(tag);
    }
  }

  return result;
}

export function toggleGoalSelection(
  current: readonly Goal[],
  goal: Goal
): Goal[] {
  if (current.includes(goal)) {
    return current.filter((item) => item !== goal);
  }
  return [...current, goal];
}

export function toggleContraindicationSelection(
  current: readonly string[],
  slug: string
): string[] {
  if (current.includes(slug)) {
    return current.filter((item) => item !== slug);
  }
  return [...current, slug];
}

export function formatOnboardingGoalTitle(goal: Goal): string {
  return GOAL_TITLE_MAP[goal];
}

export function formatUserLevelLabel(level: UserLevel): string {
  return LEVEL_LABEL_MAP[level];
}

export function formatOnboardingContraindicationLabel(slug: string): string {
  return (
    CONTRAINDICATION_LABEL_MAP[slug] ?? formatContraindicationLabel(slug)
  );
}
