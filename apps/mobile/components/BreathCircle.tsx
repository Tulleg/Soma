import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  formatDurationMMSS,
  type BreathPattern,
  type BreathPhase,
  type BreathPhaseState,
  type PlayerStatus,
} from "@/engine";

const MIN_BREATH_SCALE = 0.72;
const MAX_BREATH_SCALE = 1.0;
const STEADY_SCALE = 0.88;

const PHASE_LABELS: Record<BreathPhase, string> = {
  inhale: "Einatmen",
  hold_in: "Halten",
  exhale: "Ausatmen",
  hold_out: "Pause",
};

export interface BreathCircleProps {
  breathPattern: BreathPattern | null;
  breathPhase: BreathPhaseState | null;
  status: PlayerStatus;
  remainingSeconds: number;
  blockProgress?: number;
  transitionRemainingSeconds?: number;
}

/**
 * Visueller Atem-Taktgeber mit React Native Reanimated (DESIGN_SYSTEM.md Abschnitt 3D):
 * - Dehnt sich beim Einatmen ruhig aus (`brand-primary`).
 * - Bleibt in Halte-/Leer-Phasen still stehen (`accent-warm`).
 * - Zieht sich beim Ausatmen weich zusammen (`brand-primary`).
 * - Ohne `breath_ratio` (`null`): ruhiger, gleichmäßiger Timer-Zustand ohne Pulsieren.
 */
export function BreathCircle({
  breathPattern,
  breathPhase,
  status,
  remainingSeconds,
  blockProgress = 0,
  transitionRemainingSeconds = 0,
}: BreathCircleProps) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);

  const hasBreathPattern = breathPattern !== null;
  const activePhase = breathPhase?.phase ?? null;
  const isHoldPhase = activePhase === "hold_in" || activePhase === "hold_out";

  const scale = useSharedValue(
    hasBreathPattern ? MIN_BREATH_SCALE : STEADY_SCALE
  );

  // Aktuelle Restzeit der Phase über Ref lesen, damit die Reanimated-Kurve
  // nur bei Phasen-/Zyklus-/Statuswechsel startet (ohne 1-Sekunden-Ruckler).
  const phaseRemainingSecRef = useRef(breathPhase?.phaseRemainingSec ?? 0);
  phaseRemainingSecRef.current = breathPhase?.phaseRemainingSec ?? 0;

  const activeCycleIndex = breathPhase?.cycleIndex ?? -1;

  useEffect(() => {
    if (status === "paused") {
      cancelAnimation(scale);
      return;
    }

    if (status === "transition" || !hasBreathPattern || !activePhase) {
      scale.value = withTiming(STEADY_SCALE, {
        duration: 450,
        easing: Easing.out(Easing.quad),
      });
      return;
    }

    if (status !== "running") {
      scale.value = withTiming(MIN_BREATH_SCALE, {
        duration: 400,
        easing: Easing.out(Easing.quad),
      });
      return;
    }

    const remainingPhaseMs = Math.max(
      250,
      Math.round(phaseRemainingSecRef.current * 1000)
    );

    if (activePhase === "inhale") {
      scale.value = withTiming(MAX_BREATH_SCALE, {
        duration: remainingPhaseMs,
        easing: Easing.inOut(Easing.sin),
      });
    } else if (activePhase === "hold_in") {
      scale.value = withTiming(MAX_BREATH_SCALE, {
        duration: 200,
        easing: Easing.out(Easing.quad),
      });
    } else if (activePhase === "exhale") {
      scale.value = withTiming(MIN_BREATH_SCALE, {
        duration: remainingPhaseMs,
        easing: Easing.inOut(Easing.sin),
      });
    } else if (activePhase === "hold_out") {
      scale.value = withTiming(MIN_BREATH_SCALE, {
        duration: 200,
        easing: Easing.out(Easing.quad),
      });
    }
  }, [hasBreathPattern, status, activePhase, activeCycleIndex, scale]);

  const animatedCircleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  // Farben streng nach DESIGN_SYSTEM.md (brand-primary / accent-warm / brand-soft)
  const ringBorderColor =
    status === "transition"
      ? palette.borderSubtle
      : hasBreathPattern && isHoldPhase
        ? palette.accentWarm
        : palette.brandPrimary;

  const phaseTextColor =
    hasBreathPattern && isHoldPhase
      ? palette.accentWarm
      : palette.brandPrimary;

  let phaseLabel = "Ruhiges Halten";
  if (status === "transition") {
    phaseLabel = "Übergang";
  } else if (status === "paused") {
    phaseLabel =
      hasBreathPattern && activePhase
        ? `${PHASE_LABELS[activePhase]} · Pausiert`
        : "Pausiert";
  } else if (hasBreathPattern && activePhase) {
    phaseLabel = PHASE_LABELS[activePhase];
  } else if (status === "idle") {
    phaseLabel = "Bereit";
  }

  const phaseCountdownSeconds =
    hasBreathPattern && breathPhase
      ? Math.max(1, Math.ceil(breathPhase.phaseRemainingSec))
      : null;

  const clampedProgress = Math.min(1, Math.max(0, blockProgress));

  return (
    <View
      testID="breath-circle-container"
      className="items-center justify-center py-4"
    >
      {/* Äußerer Referenz-Ring für ruhige räumliche Orientierung */}
      <View
        className="h-64 w-64 items-center justify-center rounded-full border border-border-subtle bg-surface"
      >
        {/* Animierter Atem-Kreis */}
        <Animated.View
          testID="breath-circle-animated"
          style={[
            animatedCircleStyle,
            {
              width: 224,
              height: 224,
              borderRadius: 112,
              borderWidth: hasBreathPattern ? 3 : 2,
              borderColor: ringBorderColor,
              backgroundColor: palette.brandSoft,
              alignItems: "center",
              justifyContent: "center",
            },
          ]}
        >
          {/* Inneres Zentrum mit Phase & Timer */}
          <View className="items-center justify-center px-4">
            <Text
              testID="breath-phase-label"
              className="font-sans-semibold text-sm tracking-wide uppercase"
              style={{ color: phaseTextColor }}
            >
              {phaseLabel}
            </Text>

            {status === "transition" ? (
              <Text
                testID="breath-transition-countdown"
                className="mt-2 font-serif-semibold text-4xl text-primary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {transitionRemainingSeconds} s
              </Text>
            ) : hasBreathPattern && phaseCountdownSeconds !== null ? (
              <>
                <Text
                  testID="breath-phase-countdown"
                  className="mt-1.5 font-serif-semibold text-5xl text-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {phaseCountdownSeconds}
                </Text>
                <Text
                  testID="breath-block-remaining"
                  className="mt-2 font-sans-medium text-sm text-secondary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  Restzeit {formatDurationMMSS(remainingSeconds)}
                </Text>
              </>
            ) : (
              <>
                <Text
                  testID="breath-block-remaining"
                  className="mt-2 font-serif-semibold text-4xl text-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {formatDurationMMSS(remainingSeconds)}
                </Text>
                <View className="mt-3 h-1.5 w-28 overflow-hidden rounded-full bg-surface">
                  <View
                    testID="steady-progress-fill"
                    className="h-full rounded-full bg-brand-primary"
                    style={{ width: `${Math.round(clampedProgress * 100)}%` }}
                  />
                </View>
              </>
            )}
          </View>
        </Animated.View>
      </View>

      {/* Dezente Rhythmus-Anzeige unterhalb des Kreises bei Pranayama */}
      {hasBreathPattern && breathPattern && status !== "transition" ? (
        <Text
          testID="breath-ratio-meta"
          className="mt-4 font-sans-medium text-xs tracking-wider text-secondary"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          Atemrhythmus {breathPattern.inhaleSec}-{breathPattern.holdInSec}-
          {breathPattern.exhaleSec}
          {breathPattern.holdOutSec > 0 ? `-${breathPattern.holdOutSec}` : ""}{" "}
          Sek.
        </Text>
      ) : null}
    </View>
  );
}
