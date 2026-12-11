import { useRouter } from "expo-router";
import { ArrowLeft, ChevronRight, Compass } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  getDatabase,
  getExercisesByFilter,
  type AppDatabase,
  type ExerciseRecord,
} from "@/db";
import type { ExerciseCategory, Goal } from "@/db/validation";
import {
  CATEGORY_FILTER_CHIPS,
  GOAL_FILTER_CHIPS,
  formatCategoryLabel,
  formatDifficultyLabel,
} from "@/engine";

export interface ExercisesCatalogScreenProps {
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Optionaler Zurück-Callback (Standard: router.back()). */
  onBack?: () => void;
  /** Optionaler Auswahl-Callback (Standard: Navigation zu /exercises/[id]). */
  onSelectExercise?: (exerciseId: string) => void;
}

function queryFilteredExercises(
  injectedDb: AppDatabase | undefined,
  category: ExerciseCategory | null,
  goal: Goal | null
): ExerciseRecord[] {
  try {
    const db = injectedDb ?? getDatabase();
    return getExercisesByFilter(db, {
      category: category ?? undefined,
      goal: goal ?? undefined,
    });
  } catch {
    return [];
  }
}

export default function ExercisesCatalogScreen({
  db: injectedDb,
  onBack,
  onSelectExercise,
}: ExercisesCatalogScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = typeof useRouter === "function" ? useRouter() : null;

  const [selectedCategory, setSelectedCategory] =
    useState<ExerciseCategory | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);

  const exercises = useMemo(
    () => queryFilteredExercises(injectedDb, selectedCategory, selectedGoal),
    [injectedDb, selectedCategory, selectedGoal]
  );

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    router?.back();
  };

  const handleResetFilters = () => {
    setSelectedCategory(null);
    setSelectedGoal(null);
  };

  const handleOpenExercise = (exerciseId: string) => {
    if (onSelectExercise) {
      onSelectExercise(exerciseId);
      return;
    }
    router?.push({
      pathname: "/exercises/[id]",
      params: { id: exerciseId },
    });
  };

  const countLabel =
    exercises.length === 1 ? "1 Übung" : `${exercises.length} Übungen`;

  const renderExerciseCard = ({ item }: { item: ExerciseRecord }) => {
    const targetSummary = item.target_areas.slice(0, 3).join(" · ");

    return (
      <Pressable
        testID={`exercise-card-${item.exercise_id}`}
        accessibilityRole="button"
        accessibilityLabel={`${item.name_de}, ${formatCategoryLabel(item.category)}, ${formatDifficultyLabel(item.difficulty)}`}
        onPress={() => handleOpenExercise(item.exercise_id)}
        className="mb-3.5 rounded-3xl border border-border-subtle bg-surface p-5 active:opacity-90"
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="rounded-full bg-brand-soft px-3 py-1">
            <Text className="font-sans-medium text-xs text-brand-primary">
              {formatCategoryLabel(item.category)}
            </Text>
          </View>
          <Text
            className="font-sans-medium text-xs text-secondary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {formatDifficultyLabel(item.difficulty)}
          </Text>
        </View>

        <View className="mt-3 flex-row items-center justify-between gap-3">
          <View className="flex-1">
            <Text className="font-serif-semibold text-xl leading-7 text-primary">
              {item.name_de}
            </Text>
            {item.name_sanskrit ? (
              <Text className="mt-0.5 font-sans text-xs text-secondary">
                {item.name_sanskrit}
              </Text>
            ) : null}
          </View>
          <ChevronRight
            color={palette.textSecondary}
            size={20}
            strokeWidth={1.5}
          />
        </View>

        {targetSummary.length > 0 ? (
          <Text
            numberOfLines={2}
            className="mt-3 font-sans text-xs leading-5 text-secondary"
          >
            {targetSummary}
          </Text>
        ) : null}
      </Pressable>
    );
  };

  const renderEmptyState = () => (
    <View
      testID="exercises-empty-state"
      className="mt-4 items-center rounded-3xl border border-border-subtle bg-surface p-6"
    >
      <View className="h-14 w-14 items-center justify-center rounded-full bg-brand-soft">
        <Compass color={palette.brandPrimary} size={24} strokeWidth={1.5} />
      </View>
      <Text className="mt-4 text-center font-serif-semibold text-xl text-primary">
        Keine passenden Übungen gefunden
      </Text>
      <Text className="mt-2 text-center font-sans text-sm leading-6 text-secondary">
        Für diese Kombination aus Kategorie und Ziel liegen aktuell keine
        Übungen vor.
      </Text>
      <Pressable
        testID="reset-filters-button"
        accessibilityRole="button"
        accessibilityLabel="Filter zurücksetzen"
        onPress={handleResetFilters}
        className="mt-5 items-center justify-center rounded-2xl bg-brand-primary px-5 py-3.5 active:opacity-90"
      >
        <Text className="font-sans-semibold text-sm text-bg-canvas">
          Filter zurücksetzen
        </Text>
      </Pressable>
    </View>
  );

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top", "bottom"]}>
      {/* Kopfbereich */}
      <View className="px-6 pt-4 pb-2">
        <View className="flex-row items-center">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zurück"
            onPress={handleBack}
            className="mr-4 h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface active:opacity-80"
          >
            <ArrowLeft
              color={palette.textPrimary}
              size={20}
              strokeWidth={1.5}
            />
          </Pressable>
          <View className="flex-1">
            <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
              Übungskatalog
            </Text>
            <Text className="mt-0.5 font-serif-semibold text-3xl text-primary">
              Einzelübungen
            </Text>
          </View>
          <Text
            testID="exercises-result-count"
            className="font-sans-medium text-xs text-secondary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {countLabel}
          </Text>
        </View>
      </View>

      {/* Filter-Chip-Reihe 1: Kategorie */}
      <View className="mt-3">
        <Text className="mb-2 px-6 font-sans-medium text-xs tracking-wide uppercase text-secondary">
          Kategorie
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2 px-6"
        >
          {CATEGORY_FILTER_CHIPS.map((chip) => {
            const isSelected = selectedCategory === chip.value;
            const testKey = chip.value ?? "all";
            return (
              <Pressable
                key={testKey}
                testID={`filter-category-${testKey}`}
                accessibilityRole="button"
                accessibilityLabel={`Kategorie ${chip.label}`}
                accessibilityState={{ selected: isSelected }}
                onPress={() => setSelectedCategory(chip.value)}
                className={`rounded-2xl border px-4 py-2.5 active:opacity-80 ${
                  isSelected
                    ? "border-brand-primary bg-brand-soft"
                    : "border-border-subtle bg-surface"
                }`}
              >
                <Text
                  className={`font-sans-medium text-sm ${
                    isSelected ? "text-brand-primary" : "text-secondary"
                  }`}
                >
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Filter-Chip-Reihe 2: Ziel */}
      <View className="mt-4 pb-3">
        <Text className="mb-2 px-6 font-sans-medium text-xs tracking-wide uppercase text-secondary">
          Ziel
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2 px-6"
        >
          {GOAL_FILTER_CHIPS.map((chip) => {
            const isSelected = selectedGoal === chip.value;
            const testKey = chip.value ?? "all";
            return (
              <Pressable
                key={testKey}
                testID={`filter-goal-${testKey}`}
                accessibilityRole="button"
                accessibilityLabel={`Ziel ${chip.label}`}
                accessibilityState={{ selected: isSelected }}
                onPress={() => setSelectedGoal(chip.value)}
                className={`rounded-2xl border px-4 py-2.5 active:opacity-80 ${
                  isSelected
                    ? "border-brand-primary bg-brand-soft"
                    : "border-border-subtle bg-surface"
                }`}
              >
                <Text
                  className={`font-sans-medium text-sm ${
                    isSelected ? "text-brand-primary" : "text-secondary"
                  }`}
                >
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Übungsliste */}
      <FlatList
        data={exercises}
        keyExtractor={(item) => item.exercise_id}
        renderItem={renderExerciseCard}
        ListEmptyComponent={renderEmptyState}
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingTop: 8,
          paddingBottom: 32,
          flexGrow: 1,
        }}
        showsVerticalScrollIndicator={false}
      />
    </SafeAreaView>
  );
}
