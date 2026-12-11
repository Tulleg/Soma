import { useEffect, useMemo, type ComponentType } from "react";
import { Text, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Ellipse,
  Line,
  Path,
  type CircleProps,
  type EllipseProps,
  type PathProps,
} from "react-native-svg";

import {
  getExerciseAnimationAsset,
  type AnimationFocusOverlay,
  type AnimationJoints,
  type ExerciseAnimationData,
  type ExerciseAnimationKeyframe,
} from "@/assets/animations/animationManifest";
import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";

export const FIGURE_STROKE_WIDTH = 2;
const DEFAULT_CANVAS_WIDTH = 240;
const DEFAULT_CANVAS_HEIGHT = 180;
const HEAD_RADIUS_RATIO = 0.055;

const FOCUS_OVERLAY_LABELS: Readonly<Record<AnimationFocusOverlay, string>> = {
  breathing_diaphragm: "Atem- & Zwerchfell-Fokus",
  pelvic_floor_contract: "Beckenboden-Aktivierung & Lösen",
  pelvic_floor_relax: "Beckenboden-Entspannung",
};

type AnimatedSvgProps<P> = P & { animatedProps?: Record<string, unknown> };

function makeAnimatedSvg<P extends object>(
  Component: ComponentType<P>
): ComponentType<AnimatedSvgProps<P>> {
  if (typeof Animated?.createAnimatedComponent === "function") {
    return Animated.createAnimatedComponent(
      Component as ComponentType<Record<string, unknown>>
    ) as unknown as ComponentType<AnimatedSvgProps<P>>;
  }
  return Component as unknown as ComponentType<AnimatedSvgProps<P>>;
}

const AnimatedPath = makeAnimatedSvg<PathProps>(Path);
const AnimatedCircle = makeAnimatedSvg<CircleProps>(Circle);
const AnimatedEllipse = makeAnimatedSvg<EllipseProps>(Ellipse);

export interface InterpolatedPoint {
  readonly x: number;
  readonly y: number;
}

export interface InterpolatedAnimationFrame {
  readonly head: InterpolatedPoint;
  readonly neck: InterpolatedPoint;
  readonly chest: InterpolatedPoint;
  readonly pelvis: InterpolatedPoint;
  readonly left_shoulder: InterpolatedPoint;
  readonly right_shoulder: InterpolatedPoint;
  readonly left_elbow: InterpolatedPoint;
  readonly right_elbow: InterpolatedPoint;
  readonly left_hand: InterpolatedPoint;
  readonly right_hand: InterpolatedPoint;
  readonly left_knee: InterpolatedPoint;
  readonly right_knee: InterpolatedPoint;
  readonly left_foot: InterpolatedPoint;
  readonly right_foot: InterpolatedPoint;
  readonly focusOverlay: AnimationFocusOverlay | null;
  readonly focusIntensity: number;
}

function lerpCoord(
  a: readonly [number, number],
  b: readonly [number, number],
  t: number,
  width: number,
  height: number
): InterpolatedPoint {
  "worklet";
  return {
    x: (a[0] + (b[0] - a[0]) * t) * width,
    y: (a[1] + (b[1] - a[1]) * t) * height,
  };
}

/**
 * Interpoliert zyklisch zwischen allen 2–4 Keyframes einer Übungs-Animation
 * (inkl. weicher Kosinus-Übergänge pro Segment und sauberem Rücklauf zu Keyframe 0).
 */
export function interpolateAnimationFrame(
  keyframes: readonly ExerciseAnimationKeyframe[],
  progress: number,
  width: number,
  height: number,
  fallbackOverlay: AnimationFocusOverlay | null = null
): InterpolatedAnimationFrame {
  "worklet";
  const count = keyframes.length;
  const clamped = progress - Math.floor(progress);
  const scaled = clamped * count;
  const fromIdx = Math.floor(scaled) % count;
  const toIdx = (fromIdx + 1) % count;
  const rawLocalT = scaled - Math.floor(scaled);
  const easedT = 0.5 - 0.5 * Math.cos(Math.PI * rawLocalT);

  const fromKf = keyframes[fromIdx];
  const toKf = keyframes[toIdx];
  const a: AnimationJoints = fromKf.joints;
  const b: AnimationJoints = toKf.joints;

  const activeOverlay =
    (easedT < 0.5 ? fromKf.focus_overlay : toKf.focus_overlay) ??
    fromKf.focus_overlay ??
    toKf.focus_overlay ??
    fallbackOverlay;

  const focusIntensity =
    fromKf.focus_intensity +
    (toKf.focus_intensity - fromKf.focus_intensity) * easedT;

  return {
    head: lerpCoord(a.head, b.head, easedT, width, height),
    neck: lerpCoord(a.neck, b.neck, easedT, width, height),
    chest: lerpCoord(a.chest, b.chest, easedT, width, height),
    pelvis: lerpCoord(a.pelvis, b.pelvis, easedT, width, height),
    left_shoulder: lerpCoord(a.left_shoulder, b.left_shoulder, easedT, width, height),
    right_shoulder: lerpCoord(a.right_shoulder, b.right_shoulder, easedT, width, height),
    left_elbow: lerpCoord(a.left_elbow, b.left_elbow, easedT, width, height),
    right_elbow: lerpCoord(a.right_elbow, b.right_elbow, easedT, width, height),
    left_hand: lerpCoord(a.left_hand, b.left_hand, easedT, width, height),
    right_hand: lerpCoord(a.right_hand, b.right_hand, easedT, width, height),
    left_knee: lerpCoord(a.left_knee, b.left_knee, easedT, width, height),
    right_knee: lerpCoord(a.right_knee, b.right_knee, easedT, width, height),
    left_foot: lerpCoord(a.left_foot, b.left_foot, easedT, width, height),
    right_foot: lerpCoord(a.right_foot, b.right_foot, easedT, width, height),
    focusOverlay: activeOverlay,
    focusIntensity,
  };
}

function fmt(n: number): string {
  "worklet";
  return `${Math.round(n * 10) / 10}`;
}

/**
 * Erzeugt einen minimalistischen, durchgehend glatten SVG-Pfad für Wirbelsäule,
 * Schultergürtel, Arme und Beine (strokeWidth={2}, strokeLinecap="round").
 */
export function buildSkeletonSvgPath(frame: InterpolatedAnimationFrame): string {
  "worklet";
  const {
    neck,
    chest,
    pelvis,
    left_shoulder,
    right_shoulder,
    left_elbow,
    right_elbow,
    left_hand,
    right_hand,
    left_knee,
    right_knee,
    left_foot,
    right_foot,
  } = frame;

  return (
    // Wirbelsäule als weiche quadratische Kurve (Nacken -> Brustkorb -> Becken)
    `M ${fmt(neck.x)} ${fmt(neck.y)} Q ${fmt(chest.x)} ${fmt(chest.y)} ${fmt(pelvis.x)} ${fmt(pelvis.y)} ` +
    // Schulterlinie
    `M ${fmt(left_shoulder.x)} ${fmt(left_shoulder.y)} L ${fmt(right_shoulder.x)} ${fmt(right_shoulder.y)} ` +
    // Linker Arm
    `M ${fmt(left_shoulder.x)} ${fmt(left_shoulder.y)} L ${fmt(left_elbow.x)} ${fmt(left_elbow.y)} L ${fmt(left_hand.x)} ${fmt(left_hand.y)} ` +
    // Rechter Arm
    `M ${fmt(right_shoulder.x)} ${fmt(right_shoulder.y)} L ${fmt(right_elbow.x)} ${fmt(right_elbow.y)} L ${fmt(right_hand.x)} ${fmt(right_hand.y)} ` +
    // Linkes Bein
    `M ${fmt(pelvis.x)} ${fmt(pelvis.y)} L ${fmt(left_knee.x)} ${fmt(left_knee.y)} L ${fmt(left_foot.x)} ${fmt(left_foot.y)} ` +
    // Rechtes Bein
    `M ${fmt(pelvis.x)} ${fmt(pelvis.y)} L ${fmt(right_knee.x)} ${fmt(right_knee.y)} L ${fmt(right_foot.x)} ${fmt(right_foot.y)}`
  );
}

/**
 * Erzeugt einen optionalen anatomischen Richtungsbogen für Beckenboden-Fokus
 * (`pelvic_floor_contract` = sanft nach innen/oben, `pelvic_floor_relax` = sanft weitend nach unten).
 */
export function buildPelvicFocusArcPath(
  frame: InterpolatedAnimationFrame,
  unitScale: number
): string {
  "worklet";
  if (
    frame.focusOverlay !== "pelvic_floor_contract" &&
    frame.focusOverlay !== "pelvic_floor_relax"
  ) {
    return "";
  }

  const intensity = Math.max(0.15, Math.min(1, frame.focusIntensity));
  const halfSpan = unitScale * (0.065 + 0.045 * intensity);
  const cx = frame.pelvis.x;
  const cy = frame.pelvis.y + unitScale * 0.02;

  if (frame.focusOverlay === "pelvic_floor_contract") {
    // Sanft nach innen/oben anhebender Bogen
    const lift = unitScale * (0.045 + 0.04 * intensity);
    return `M ${fmt(cx - halfSpan)} ${fmt(cy + lift * 0.35)} Q ${fmt(cx)} ${fmt(cy - lift)} ${fmt(cx + halfSpan)} ${fmt(cy + lift * 0.35)}`;
  }

  // `pelvic_floor_relax`: sanft nach außen/unten lösender Bogen
  const drop = unitScale * (0.04 + 0.045 * intensity);
  return `M ${fmt(cx - halfSpan)} ${fmt(cy - drop * 0.25)} Q ${fmt(cx)} ${fmt(cy + drop)} ${fmt(cx + halfSpan)} ${fmt(cy - drop * 0.25)}`;
}

export interface ExerciseAnimationProps {
  /** Schlüssel aus `animationManifest.ts` (Standard: `animation_asset_key ?? exercise_id`). */
  animationKey?: string | null;
  /** Optionale direkt übergebene Animationsdaten (z. B. für Tests). */
  animationData?: ExerciseAnimationData | null;
  /** Breite der SVG-Zeichenfläche in px (Standard: 240). */
  width?: number;
  /** Höhe der SVG-Zeichenfläche in px (Standard: 180). */
  height?: number;
  /** Pausiert die Reanimated-Loop-Interpolation (z. B. wenn der Player pausiert ist). */
  paused?: boolean;
  /** Zeigt den ruhigen Phasen-Ablauf unterhalb der Figur an (Standard: true). */
  showPhaseCaption?: boolean;
  /** Optionale Test-ID für den äußeren Container. */
  testID?: string;
}

/**
 * Minimalistische Vektor-Bewegungs-Vorschau gemäß DESIGN_SYSTEM.md (Abschnitt 3C/3D):
 * - Linienfigur mit `strokeWidth={2}` in `brand-primary` (Light/Dark-Token).
 * - Fokus-Indikator für Atmung (`breathing_diaphragm`) & Beckenboden
 *   (`pelvic_floor_contract` / `pelvic_floor_relax`) in `accent-warm`.
 * - Flüssige, offline laufende Keyframe-Interpolation via `react-native-reanimated`.
 */
export function ExerciseAnimation({
  animationKey,
  animationData,
  width = DEFAULT_CANVAS_WIDTH,
  height = DEFAULT_CANVAS_HEIGHT,
  paused = false,
  showPhaseCaption = true,
  testID = "exercise-animation",
}: ExerciseAnimationProps) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);

  const resolvedData = useMemo<ExerciseAnimationData | null>(() => {
    if (animationData) {
      return animationData;
    }
    return getExerciseAnimationAsset(animationKey);
  }, [animationData, animationKey]);

  const progress = useSharedValue(0);

  const loopDurationMs = resolvedData?.loop_duration_ms ?? 5000;
  const hasValidKeyframes =
    resolvedData !== null && resolvedData.keyframes.length >= 2;

  useEffect(() => {
    if (!hasValidKeyframes || paused) {
      if (typeof cancelAnimation === "function") {
        cancelAnimation(progress);
      }
      return;
    }

    const linearEasing =
      typeof Easing?.linear === "function"
        ? Easing.linear
        : (value: number) => value;
    const timing = withTiming(1, {
      duration: loopDurationMs,
      easing: linearEasing,
    });

    progress.value =
      typeof withRepeat === "function" ? withRepeat(timing, -1, false) : timing;

    return () => {
      if (typeof cancelAnimation === "function") {
        cancelAnimation(progress);
      }
    };
  }, [hasValidKeyframes, paused, loopDurationMs, progress, resolvedData?.exercise_id]);

  const keyframes = resolvedData?.keyframes ?? [];
  const defaultFocusOverlay = resolvedData?.focus_overlay ?? null;
  const unitScale = Math.min(width, height);
  const headRadius = Math.max(6, Math.round(unitScale * HEAD_RADIUS_RATIO));

  const initialFrame = useMemo<InterpolatedAnimationFrame | null>(() => {
    if (!hasValidKeyframes) {
      return null;
    }
    return interpolateAnimationFrame(
      keyframes,
      0,
      width,
      height,
      defaultFocusOverlay
    );
  }, [hasValidKeyframes, keyframes, width, height, defaultFocusOverlay]);

  const safeUseAnimatedProps =
    typeof useAnimatedProps === "function"
      ? useAnimatedProps
      : <T extends Record<string, unknown>>(factory: () => T): T => factory();

  const skeletonAnimatedProps = safeUseAnimatedProps(() => {
    if (keyframes.length < 2) {
      return { d: "" };
    }
    const frame = interpolateAnimationFrame(
      keyframes,
      progress.value,
      width,
      height,
      defaultFocusOverlay
    );
    return {
      d: buildSkeletonSvgPath(frame),
    };
  });

  const headAnimatedProps = safeUseAnimatedProps(() => {
    if (keyframes.length < 2) {
      return { cx: width * 0.5, cy: height * 0.25 };
    }
    const frame = interpolateAnimationFrame(
      keyframes,
      progress.value,
      width,
      height,
      defaultFocusOverlay
    );
    return {
      cx: frame.head.x,
      cy: frame.head.y,
    };
  });

  const focusEllipseAnimatedProps = safeUseAnimatedProps(() => {
    if (keyframes.length < 2) {
      return { cx: width * 0.5, cy: height * 0.5, rx: 0, ry: 0, opacity: 0 };
    }
    const frame = interpolateAnimationFrame(
      keyframes,
      progress.value,
      width,
      height,
      defaultFocusOverlay
    );
    if (!frame.focusOverlay) {
      return { cx: frame.chest.x, cy: frame.chest.y, rx: 0, ry: 0, opacity: 0 };
    }

    const intensity = Math.max(0.15, Math.min(1, frame.focusIntensity));
    if (frame.focusOverlay === "breathing_diaphragm") {
      const cx = (frame.chest.x + frame.pelvis.x) * 0.5;
      const cy = frame.chest.y + (frame.pelvis.y - frame.chest.y) * 0.42;
      const rx = unitScale * (0.06 + 0.055 * intensity);
      const ry = unitScale * (0.045 + 0.04 * intensity);
      return {
        cx,
        cy,
        rx,
        ry,
        opacity: 0.25 + 0.55 * intensity,
      };
    }

    // Beckenboden-Fokus am Becken
    const isContract = frame.focusOverlay === "pelvic_floor_contract";
    const radiusBase = isContract
      ? unitScale * (0.075 - 0.025 * intensity)
      : unitScale * (0.05 + 0.045 * intensity);

    return {
      cx: frame.pelvis.x,
      cy: frame.pelvis.y + unitScale * 0.015,
      rx: Math.max(5, radiusBase),
      ry: Math.max(4, radiusBase * 0.72),
      opacity: 0.25 + 0.55 * intensity,
    };
  });

  const pelvicArcAnimatedProps = safeUseAnimatedProps(() => {
    if (keyframes.length < 2) {
      return { d: "", opacity: 0 };
    }
    const frame = interpolateAnimationFrame(
      keyframes,
      progress.value,
      width,
      height,
      defaultFocusOverlay
    );
    const d = buildPelvicFocusArcPath(frame, unitScale);
    return {
      d,
      opacity: d.length > 0 ? 0.4 + 0.55 * frame.focusIntensity : 0,
    };
  });

  // Ruhiger Fallback bei fehlendem oder unbekanntem Schlüssel
  if (!resolvedData || !initialFrame) {
    return (
      <View
        testID="exercise-animation-fallback"
        accessibilityLabel="Keine Bewegungs-Vorschau verfügbar"
        className="items-center justify-center rounded-3xl border border-border-subtle bg-surface px-5 py-6"
      >
        <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
          Bewegungs-Vorschau
        </Text>
        <Text className="mt-1.5 text-center font-sans text-sm leading-5 text-secondary">
          Für diese Übung liegt aktuell keine Vektor-Vorschau vor. Orientiere
          dich ruhig an den anatomischen Hinweisen.
        </Text>
      </View>
    );
  }

  const hasFocusOverlay =
    defaultFocusOverlay !== null ||
    keyframes.some((kf) => kf.focus_overlay !== null);
  const focusLabelKey =
    defaultFocusOverlay ??
    keyframes.find((kf) => kf.focus_overlay !== null)?.focus_overlay ??
    null;

  const uniquePhaseLabels = Array.from(
    new Set(keyframes.map((kf) => kf.label.trim()).filter(Boolean))
  );
  const groundY = Math.round(height * 0.88);
  const initialSkeletonD = buildSkeletonSvgPath(initialFrame);
  const initialPelvicD = buildPelvicFocusArcPath(initialFrame, unitScale);

  return (
    <View
      testID={testID}
      accessibilityLabel={`Bewegungs-Ablauf: ${uniquePhaseLabels.join(" – ")}`}
      className="items-center justify-center rounded-3xl border border-border-subtle bg-surface px-4 py-4"
    >
      <Svg
        testID="exercise-animation-svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
      >
        {/* Dezente Boden-Referenzlinie */}
        <Line
          x1={width * 0.14}
          y1={groundY}
          x2={width * 0.86}
          y2={groundY}
          stroke={palette.borderSubtle}
          strokeWidth={1.5}
          strokeLinecap="round"
        />

        {/* Fokus-Indikator in accent-warm (Atmung / Beckenboden) */}
        {hasFocusOverlay ? (
          <>
            <AnimatedEllipse
              testID="exercise-animation-focus-indicator"
              cx={initialFrame.chest.x}
              cy={initialFrame.chest.y}
              rx={Math.round(unitScale * 0.08)}
              ry={Math.round(unitScale * 0.06)}
              fill={palette.accentWarm}
              fillOpacity={0.18}
              stroke={palette.accentWarm}
              strokeWidth={1.5}
              animatedProps={focusEllipseAnimatedProps}
            />
            <AnimatedPath
              testID="exercise-animation-pelvic-arc"
              d={initialPelvicD}
              fill="none"
              stroke={palette.accentWarm}
              strokeWidth={FIGURE_STROKE_WIDTH}
              strokeLinecap="round"
              animatedProps={pelvicArcAnimatedProps}
            />
          </>
        ) : null}

        {/* Minimalistische Linienfigur (strokeWidth={2}, brand-primary) */}
        <AnimatedPath
          testID="exercise-animation-figure"
          d={initialSkeletonD}
          fill="none"
          stroke={palette.brandPrimary}
          strokeWidth={FIGURE_STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          animatedProps={skeletonAnimatedProps}
        />

        {/* Kopf */}
        <AnimatedCircle
          testID="exercise-animation-head"
          cx={initialFrame.head.x}
          cy={initialFrame.head.y}
          r={headRadius}
          fill={palette.bgSurface}
          stroke={palette.brandPrimary}
          strokeWidth={FIGURE_STROKE_WIDTH}
          animatedProps={headAnimatedProps}
        />
      </Svg>

      {showPhaseCaption ? (
        <View className="mt-2 items-center">
          <Text
            testID="exercise-animation-phases"
            className="text-center font-sans-medium text-xs leading-5 text-secondary"
          >
            {uniquePhaseLabels.join("  ·  ")}
          </Text>
          {focusLabelKey ? (
            <View className="mt-1.5 flex-row items-center rounded-full bg-canvas px-3 py-1">
              <View
                className="mr-1.5 h-2 w-2 rounded-full"
                style={{ backgroundColor: palette.accentWarm }}
              />
              <Text
                testID="exercise-animation-focus-label"
                className="font-sans-medium text-xs"
                style={{ color: palette.accentWarm }}
              >
                {FOCUS_OVERLAY_LABELS[focusLabelKey]}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
