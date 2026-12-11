import { Compass, Play, Wind } from "lucide-react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";

export interface HeuteScreenProps {
  planWeek?: number;
  planFocus?: string;
  sessionMinutes?: number;
  pausedRemainingLabel?: string | null;
  onStartSession?: () => void;
  onOpenFreeTimer?: () => void;
  onOpenSingleExercises?: () => void;
}

export default function HeuteScreen({
  planWeek = 1,
  planFocus = "Grundlagen Atmung & Mobilität",
  sessionMinutes = 15,
  pausedRemainingLabel = null,
  onStartSession,
  onOpenFreeTimer,
  onOpenSingleExercises,
}: HeuteScreenProps) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);

  const ctaLabel = pausedRemainingLabel
    ? `Fortsetzen bei ${pausedRemainingLabel}`
    : "Einheit starten";

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top"]}>
      <ScrollView
        className="flex-1 bg-canvas"
        contentContainerClassName="px-6 pt-6 pb-12"
        showsVerticalScrollIndicator={false}
      >
        {/* Header: Kurze, nüchterne Begrüßung + aktuelle Plan-Woche */}
        <View className="mb-8">
          <Text className="font-sans-medium text-sm tracking-wide text-secondary">
            Woche {planWeek} · {planFocus}
          </Text>
          <Text className="mt-1.5 font-serif-semibold text-3xl text-primary">
            Heute
          </Text>
        </View>

        {/* Hero-Fokus-Karte */}
        <View className="rounded-3xl border border-border-subtle bg-surface p-6">
          <View className="self-start rounded-full bg-brand-soft px-3.5 py-1.5">
            <Text className="font-sans-medium text-xs text-brand-primary">
              Tagesfokus · Woche {planWeek}
            </Text>
          </View>

          <Text
            className="mt-4 font-serif-semibold text-2xl leading-8 text-primary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            Deine heutige Einheit · {sessionMinutes} Min.
          </Text>

          <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
            Geführte Atemregulation, ruhige Gelenkmobilisation und bewusste
            Entspannung — vollständig offline verfügbar.
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ctaLabel}
            onPress={onStartSession}
            className="mt-6 flex-row items-center justify-center rounded-2xl bg-brand-primary px-5 py-4 active:opacity-90"
          >
            <Play
              color={palette.bgCanvas}
              size={18}
              strokeWidth={1.5}
              style={{ marginRight: 10 }}
            />
            <Text
              className="font-sans-semibold text-base text-bg-canvas"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {ctaLabel}
            </Text>
          </Pressable>
        </View>

        {/* Quick-Action-Grid (2 Spalten) */}
        <View className="mt-5 flex-row gap-4">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Freier Atemtimer"
            onPress={onOpenFreeTimer}
            className="flex-1 rounded-3xl border border-border-subtle bg-surface p-5 active:opacity-90"
          >
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft">
              <Wind color={palette.brandPrimary} size={22} strokeWidth={1.5} />
            </View>
            <Text className="mt-4 font-sans-semibold text-base text-primary">
              Freier Atemtimer
            </Text>
            <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
              Eigener Rhythmus &amp; Presets
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Einzelübungen"
            onPress={onOpenSingleExercises}
            className="flex-1 rounded-3xl border border-border-subtle bg-surface p-5 active:opacity-90"
          >
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft">
              <Compass
                color={palette.brandPrimary}
                size={22}
                strokeWidth={1.5}
              />
            </View>
            <Text className="mt-4 font-sans-semibold text-base text-primary">
              Einzelübungen
            </Text>
            <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
              Nach Ziel &amp; Kategorie filtern
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
