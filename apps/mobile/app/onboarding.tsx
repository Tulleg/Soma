import { useRouter } from "expo-router";
import { ArrowLeft, Check, Plus, ShieldCheck, X } from "lucide-react-native";
import { type ComponentRef, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  getDatabase,
  getUserProfile,
  saveUserProfile,
  type AppDatabase,
  type Goal,
  type SessionMinutes,
  type UserLevel,
  type UserProfileRecord,
} from "@/db";
import {
  MANDATORY_HEALTH_DISCLAIMER,
  ONBOARDING_CONTRAINDICATION_OPTIONS,
  ONBOARDING_DURATION_OPTIONS,
  ONBOARDING_GOAL_OPTIONS,
  ONBOARDING_LEVEL_OPTIONS,
  ONBOARDING_TOTAL_STEPS,
  PRESET_CONTRAINDICATION_SLUGS,
  formatOnboardingContraindicationLabel,
  formatOnboardingGoalTitle,
  formatUserLevelLabel,
  parseContraindicationInput,
  toggleContraindicationSelection,
  toggleGoalSelection,
  type OnboardingStep,
} from "@/engine";
import {
  generateAndSavePlan,
  type GenerateAndSavePlanResult,
  type PlanApiOptions,
} from "@/services/planApi";

export interface OnboardingScreenProps {
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Optionale API-Optionen für die Plan-Generierung (z. B. für Tests). */
  planApiOptions?: PlanApiOptions;
  /** Optionaler Abschluss-Callback (Standard: Navigation zurück zu Heute). */
  onComplete?: (
    profile: UserProfileRecord,
    planResult?: GenerateAndSavePlanResult
  ) => void;
  /** Optionaler Abbruch-/Zurück-Callback auf Schritt 1 (Standard: router.back()). */
  onClose?: () => void;
}

function readExistingProfile(injectedDb?: AppDatabase): UserProfileRecord | null {
  try {
    const db = injectedDb ?? getDatabase();
    return getUserProfile(db);
  } catch {
    return null;
  }
}

export default function OnboardingScreen({
  db: injectedDb,
  planApiOptions,
  onComplete,
  onClose,
}: OnboardingScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = typeof useRouter === "function" ? useRouter() : null;
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const initialProfile = useMemo(
    () => readExistingProfile(injectedDb),
    [injectedDb]
  );

  const [step, setStep] = useState<OnboardingStep>(1);
  const [selectedGoals, setSelectedGoals] = useState<Goal[]>(
    initialProfile?.goals ?? []
  );
  const [selectedMinutes, setSelectedMinutes] = useState<SessionMinutes | null>(
    initialProfile?.session_minutes ?? null
  );
  const [selectedLevel, setSelectedLevel] = useState<UserLevel | null>(
    initialProfile?.level ?? null
  );
  const [selectedContraindications, setSelectedContraindications] = useState<
    string[]
  >(initialProfile?.contraindications ?? []);
  const [customContraInput, setCustomContraInput] = useState("");
  const [customContraError, setCustomContraError] = useState<string | null>(
    null
  );
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(false);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const progressPercent = Math.round((step / ONBOARDING_TOTAL_STEPS) * 100);

  const customTags = useMemo(
    () =>
      selectedContraindications.filter(
        (slug) => !PRESET_CONTRAINDICATION_SLUGS.has(slug)
      ),
    [selectedContraindications]
  );

  const canProceed = useMemo(() => {
    switch (step) {
      case 1:
        return selectedGoals.length > 0;
      case 2:
        return selectedMinutes !== null;
      case 3:
        return selectedLevel !== null;
      case 4:
        return true;
      case 5:
        return (
          disclaimerAccepted &&
          selectedGoals.length > 0 &&
          selectedMinutes !== null &&
          selectedLevel !== null
        );
    }
  }, [
    step,
    selectedGoals,
    selectedMinutes,
    selectedLevel,
    disclaimerAccepted,
  ]);

  const scrollToTop = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const handleToggleGoal = (goal: Goal) => {
    setSelectedGoals((prev) => toggleGoalSelection(prev, goal));
  };

  const handleSelectNoneContraindications = () => {
    setSelectedContraindications([]);
    setCustomContraInput("");
    setCustomContraError(null);
  };

  const handleToggleContraindication = (slug: string) => {
    setSelectedContraindications((prev) =>
      toggleContraindicationSelection(prev, slug)
    );
  };

  const handleAddCustomContraindication = () => {
    const trimmed = customContraInput.trim();
    if (trimmed.length === 0) {
      return;
    }

    const parsedTags = parseContraindicationInput(trimmed);
    if (parsedTags.length === 0) {
      setCustomContraError(
        "Bitte gib mindestens ein Wort mit Buchstaben oder Zahlen ein."
      );
      return;
    }

    setSelectedContraindications((prev) => {
      const next = [...prev];
      for (const tag of parsedTags) {
        if (!next.includes(tag)) {
          next.push(tag);
        }
      }
      return next;
    });
    setCustomContraInput("");
    setCustomContraError(null);
  };

  const handleRemoveCustomTag = (tag: string) => {
    setSelectedContraindications((prev) =>
      prev.filter((item) => item !== tag)
    );
  };

  const handleBack = () => {
    setSaveError(null);
    if (step === 1) {
      if (onClose) {
        onClose();
        return;
      }
      router?.back();
      return;
    }
    setStep((prev) => (prev - 1) as OnboardingStep);
    scrollToTop();
  };

  const handleNext = () => {
    if (!canProceed) {
      return;
    }

    if (step === 4 && customContraInput.trim().length > 0) {
      const parsedTags = parseContraindicationInput(customContraInput);
      if (parsedTags.length > 0) {
        setSelectedContraindications((prev) => {
          const next = [...prev];
          for (const tag of parsedTags) {
            if (!next.includes(tag)) {
              next.push(tag);
            }
          }
          return next;
        });
      }
      setCustomContraInput("");
      setCustomContraError(null);
    }

    if (step < ONBOARDING_TOTAL_STEPS) {
      setStep((prev) => (prev + 1) as OnboardingStep);
      scrollToTop();
    }
  };

  const handleFinish = async () => {
    if (
      isGeneratingPlan ||
      !disclaimerAccepted ||
      selectedGoals.length === 0 ||
      selectedMinutes === null ||
      selectedLevel === null
    ) {
      return;
    }

    setIsGeneratingPlan(true);
    setSaveError(null);

    try {
      const db = injectedDb ?? getDatabase();
      const savedProfile = saveUserProfile(db, {
        goals: selectedGoals,
        sessionMinutes: selectedMinutes,
        level: selectedLevel,
        contraindications: selectedContraindications,
        disclaimerAcceptedAt: new Date().toISOString(),
      });

      const planResult = await generateAndSavePlan(
        db,
        savedProfile,
        planApiOptions
      );

      if (onComplete) {
        onComplete(savedProfile, planResult);
        return;
      }

      router?.replace("/(tabs)");
    } catch {
      setSaveError(
        "Profil oder Wochenplan konnte nicht erstellt werden. Bitte prüfe deine Angaben und versuche es erneut."
      );
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {/* Ruhiger Header & Fortschrittsbalken */}
        <View className="px-6 pt-4 pb-4">
          <View className="flex-row items-center justify-between">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                step === 1 ? "Onboarding schließen" : "Vorherige Frage"
              }
              onPress={handleBack}
              className="h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface active:opacity-80"
            >
              <ArrowLeft
                color={palette.textPrimary}
                size={20}
                strokeWidth={1.5}
              />
            </Pressable>

            <Text
              testID="onboarding-step-indicator"
              className="font-sans-medium text-xs tracking-wide text-secondary"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              Schritt {step} von {ONBOARDING_TOTAL_STEPS}
            </Text>
          </View>

          <View
            testID="onboarding-progress-track"
            className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-surface"
          >
            <View
              testID="onboarding-progress-fill"
              className="h-full rounded-full bg-brand-primary"
              style={{ width: `${progressPercent}%` }}
            />
          </View>
        </View>

        {/* Exakt 1 Frage pro Screen */}
        <ScrollView
          ref={scrollRef}
          className="flex-1 bg-canvas"
          contentContainerClassName="px-6 pt-2 pb-10"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {step === 1 ? (
            <View testID="onboarding-step-1">
              <Text className="font-sans-medium text-xs uppercase tracking-wider text-secondary">
                Hauptziele · Mehrfachauswahl
              </Text>
              <Text className="mt-2 font-serif-semibold text-2xl leading-8 text-primary">
                Wobei soll dich dein Trainingsplan unterstützen?
              </Text>
              <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
                Wähle ein oder mehrere Schwerpunkte. Deine Übungen werden
                anatomisch passend darauf abgestimmt.
              </Text>

              <View className="mt-6 gap-3">
                {ONBOARDING_GOAL_OPTIONS.map((option) => {
                  const isSelected = selectedGoals.includes(option.value);
                  return (
                    <Pressable
                      key={option.value}
                      testID={`goal-option-${option.value}`}
                      accessibilityRole="button"
                      accessibilityLabel={option.title}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => handleToggleGoal(option.value)}
                      className={`min-h-[64px] flex-row items-center justify-between rounded-3xl border p-5 active:opacity-85 ${
                        isSelected
                          ? "border-brand-primary bg-brand-soft"
                          : "border-border-subtle bg-surface"
                      }`}
                    >
                      <View className="mr-4 flex-1">
                        <Text
                          className={`font-sans-semibold text-base ${
                            isSelected ? "text-brand-primary" : "text-primary"
                          }`}
                        >
                          {option.title}
                        </Text>
                        <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
                          {option.subtitle}
                        </Text>
                      </View>

                      <View
                        className={`h-7 w-7 items-center justify-center rounded-full border ${
                          isSelected
                            ? "border-brand-primary bg-brand-primary"
                            : "border-border-subtle bg-canvas"
                        }`}
                      >
                        {isSelected ? (
                          <Check
                            color={palette.bgCanvas}
                            size={15}
                            strokeWidth={1.5}
                          />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {step === 2 ? (
            <View testID="onboarding-step-2">
              <Text className="font-sans-medium text-xs uppercase tracking-wider text-secondary">
                Zeitbudget · Einfachauswahl
              </Text>
              <Text className="mt-2 font-serif-semibold text-2xl leading-8 text-primary">
                Wie viel Zeit möchtest du pro Einheit einplanen?
              </Text>
              <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
                Wähle eine realistische Dauer, die du regelmäßig umsetzen
                kannst.
              </Text>

              <View className="mt-6 gap-3">
                {ONBOARDING_DURATION_OPTIONS.map((option) => {
                  const isSelected = selectedMinutes === option.minutes;
                  return (
                    <Pressable
                      key={option.minutes}
                      testID={`duration-option-${option.minutes}`}
                      accessibilityRole="button"
                      accessibilityLabel={option.label}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => setSelectedMinutes(option.minutes)}
                      className={`min-h-[64px] flex-row items-center justify-between rounded-3xl border p-5 active:opacity-85 ${
                        isSelected
                          ? "border-brand-primary bg-brand-soft"
                          : "border-border-subtle bg-surface"
                      }`}
                    >
                      <View className="mr-4 flex-1">
                        <Text
                          className={`font-serif-semibold text-xl ${
                            isSelected ? "text-brand-primary" : "text-primary"
                          }`}
                          style={{ fontVariant: ["tabular-nums"] }}
                        >
                          {option.label}
                        </Text>
                        <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
                          {option.subtitle}
                        </Text>
                      </View>

                      <View
                        className={`h-7 w-7 items-center justify-center rounded-full border ${
                          isSelected
                            ? "border-brand-primary bg-brand-primary"
                            : "border-border-subtle bg-canvas"
                        }`}
                      >
                        {isSelected ? (
                          <Check
                            color={palette.bgCanvas}
                            size={15}
                            strokeWidth={1.5}
                          />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {step === 3 ? (
            <View testID="onboarding-step-3">
              <Text className="font-sans-medium text-xs uppercase tracking-wider text-secondary">
                Erfahrungslevel · Einfachauswahl
              </Text>
              <Text className="mt-2 font-serif-semibold text-2xl leading-8 text-primary">
                Wie vertraut bist du mit Atem- und Mobilitätsübungen?
              </Text>
              <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
                Davon hängen Ausgangs-Atemverhältnis und Steigerungstempo deines
                Plans ab.
              </Text>

              <View className="mt-6 gap-3">
                {ONBOARDING_LEVEL_OPTIONS.map((option) => {
                  const isSelected = selectedLevel === option.level;
                  return (
                    <Pressable
                      key={option.level}
                      testID={`level-option-${option.level}`}
                      accessibilityRole="button"
                      accessibilityLabel={option.title}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => setSelectedLevel(option.level)}
                      className={`min-h-[64px] flex-row items-center justify-between rounded-3xl border p-5 active:opacity-85 ${
                        isSelected
                          ? "border-brand-primary bg-brand-soft"
                          : "border-border-subtle bg-surface"
                      }`}
                    >
                      <View className="mr-4 flex-1">
                        <View className="flex-row items-center gap-2">
                          <Text
                            className={`font-sans-semibold text-base ${
                              isSelected ? "text-brand-primary" : "text-primary"
                            }`}
                          >
                            {option.title}
                          </Text>
                          <Text
                            className="font-sans-medium text-xs text-secondary"
                            style={{ fontVariant: ["tabular-nums"] }}
                          >
                            Level {option.level}
                          </Text>
                        </View>
                        <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
                          {option.subtitle}
                        </Text>
                      </View>

                      <View
                        className={`h-7 w-7 items-center justify-center rounded-full border ${
                          isSelected
                            ? "border-brand-primary bg-brand-primary"
                            : "border-border-subtle bg-canvas"
                        }`}
                      >
                        {isSelected ? (
                          <Check
                            color={palette.bgCanvas}
                            size={15}
                            strokeWidth={1.5}
                          />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {step === 4 ? (
            <View testID="onboarding-step-4">
              <Text className="font-sans-medium text-xs uppercase tracking-wider text-secondary">
                Sicherheit · Mehrfachauswahl oder Keine
              </Text>
              <Text className="mt-2 font-serif-semibold text-2xl leading-8 text-primary">
                Gibt es körperliche Einschränkungen?
              </Text>
              <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
                Ungeeignete Übungen und Atemhaltephasen werden anhand dieser
                Angaben automatisch herausgefiltert.
              </Text>

              <View className="mt-6 gap-3">
                {/* Explizite „Keine“-Auswahl */}
                <Pressable
                  testID="contraindication-option-none"
                  accessibilityRole="button"
                  accessibilityLabel="Keine körperlichen Einschränkungen"
                  accessibilityState={{
                    selected: selectedContraindications.length === 0,
                  }}
                  onPress={handleSelectNoneContraindications}
                  className={`min-h-[64px] flex-row items-center justify-between rounded-3xl border p-5 active:opacity-85 ${
                    selectedContraindications.length === 0
                      ? "border-brand-primary bg-brand-soft"
                      : "border-border-subtle bg-surface"
                  }`}
                >
                  <View className="mr-4 flex-1">
                    <Text
                      className={`font-sans-semibold text-base ${
                        selectedContraindications.length === 0
                          ? "text-brand-primary"
                          : "text-primary"
                      }`}
                    >
                      Keine körperlichen Einschränkungen
                    </Text>
                    <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
                      Alle Übungen deines Levels stehen zur Verfügung.
                    </Text>
                  </View>

                  <View
                    className={`h-7 w-7 items-center justify-center rounded-full border ${
                      selectedContraindications.length === 0
                        ? "border-brand-primary bg-brand-primary"
                        : "border-border-subtle bg-canvas"
                    }`}
                  >
                    {selectedContraindications.length === 0 ? (
                      <Check
                        color={palette.bgCanvas}
                        size={15}
                        strokeWidth={1.5}
                      />
                    ) : null}
                  </View>
                </Pressable>

                {ONBOARDING_CONTRAINDICATION_OPTIONS.map((option) => {
                  const isSelected = selectedContraindications.includes(
                    option.slug
                  );
                  return (
                    <Pressable
                      key={option.slug}
                      testID={`contraindication-option-${option.slug}`}
                      accessibilityRole="button"
                      accessibilityLabel={option.label}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => handleToggleContraindication(option.slug)}
                      className={`min-h-[64px] flex-row items-center justify-between rounded-3xl border p-5 active:opacity-85 ${
                        isSelected
                          ? "border-brand-primary bg-brand-soft"
                          : "border-border-subtle bg-surface"
                      }`}
                    >
                      <View className="mr-4 flex-1">
                        <Text
                          className={`font-sans-semibold text-base ${
                            isSelected ? "text-brand-primary" : "text-primary"
                          }`}
                        >
                          {option.label}
                        </Text>
                        <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
                          {option.subtitle}
                        </Text>
                      </View>

                      <View
                        className={`h-7 w-7 items-center justify-center rounded-full border ${
                          isSelected
                            ? "border-brand-primary bg-brand-primary"
                            : "border-border-subtle bg-canvas"
                        }`}
                      >
                        {isSelected ? (
                          <Check
                            color={palette.bgCanvas}
                            size={15}
                            strokeWidth={1.5}
                          />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              {/* Optionale Freitext-Ergänzung */}
              <View className="mt-5 rounded-3xl border border-border-subtle bg-surface p-5">
                <Text className="font-sans-semibold text-sm text-primary">
                  Weitere Einschränkung ergänzen (optional)
                </Text>
                <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
                  Wird automatisch als standardisiertes Sicherheits-Tag
                  gespeichert.
                </Text>

                <View className="mt-3 flex-row items-center gap-2.5">
                  <TextInput
                    testID="custom-contraindication-input"
                    accessibilityLabel="Weitere Einschränkung eingeben"
                    value={customContraInput}
                    onChangeText={(text) => {
                      setCustomContraInput(text);
                      if (customContraError) setCustomContraError(null);
                    }}
                    placeholder="z. B. Nackenverspannung, Schwindel"
                    placeholderTextColor={palette.textSecondary}
                    className="flex-1 rounded-2xl border border-border-subtle bg-canvas px-4 py-3 font-sans text-sm text-primary"
                    maxLength={80}
                    returnKeyType="done"
                    onSubmitEditing={handleAddCustomContraindication}
                  />
                  <Pressable
                    testID="add-custom-contraindication-button"
                    accessibilityRole="button"
                    accessibilityLabel="Einschränkung hinzufügen"
                    onPress={handleAddCustomContraindication}
                    className="h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary active:opacity-85"
                  >
                    <Plus
                      color={palette.bgCanvas}
                      size={18}
                      strokeWidth={1.5}
                    />
                  </Pressable>
                </View>

                {customContraError ? (
                  <Text className="mt-2 font-sans text-xs text-status-warning">
                    {customContraError}
                  </Text>
                ) : null}

                {customTags.length > 0 ? (
                  <View className="mt-3 flex-row flex-wrap gap-2">
                    {customTags.map((tag) => (
                      <View
                        key={tag}
                        testID={`custom-contraindication-chip-${tag}`}
                        className="flex-row items-center rounded-2xl border border-brand-primary bg-brand-soft px-3 py-1.5"
                      >
                        <Text className="mr-2 font-sans-medium text-xs text-brand-primary">
                          {formatOnboardingContraindicationLabel(tag)}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${tag} entfernen`}
                          onPress={() => handleRemoveCustomTag(tag)}
                          hitSlop={8}
                        >
                          <X
                            color={palette.brandPrimary}
                            size={14}
                            strokeWidth={1.5}
                          />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            </View>
          ) : null}

          {step === 5 ? (
            <View testID="onboarding-step-5">
              <Text className="font-sans-medium text-xs uppercase tracking-wider text-secondary">
                Abschluss &amp; Verantwortung
              </Text>
              <Text className="mt-2 font-serif-semibold text-2xl leading-8 text-primary">
                Hinweis bestätigen &amp; Profil speichern
              </Text>
              <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
                Alle Angaben bleiben ausschließlich lokal auf deinem Gerät
                gespeichert und können jederzeit im Profil angepasst werden.
              </Text>

              {/* Vertrauens-Karte mit Pflicht-Disclaimer */}
              <View
                testID="mandatory-disclaimer-card"
                className="mt-6 rounded-3xl border border-border-subtle bg-surface p-6"
              >
                <View className="flex-row items-center gap-3">
                  <View className="h-10 w-10 items-center justify-center rounded-2xl bg-brand-soft">
                    <ShieldCheck
                      color={palette.brandPrimary}
                      size={20}
                      strokeWidth={1.5}
                    />
                  </View>
                  <Text className="flex-1 font-serif-medium text-lg text-primary">
                    Wichtiger Hinweis
                  </Text>
                </View>

                <Text
                  testID="mandatory-disclaimer-text"
                  className="mt-4 font-sans-medium text-sm leading-6 text-primary"
                >
                  {MANDATORY_HEALTH_DISCLAIMER}
                </Text>

                <Text className="mt-3 font-sans text-xs leading-5 text-secondary">
                  Bei akuten Beschwerden, Schmerzen oder Schwindel beende jede
                  Übung sofort und kläre Symptome medizinisch ab.
                </Text>
              </View>

              {/* Explizite Bestätigungs-Checkbox */}
              <Pressable
                testID="disclaimer-checkbox"
                accessibilityRole="checkbox"
                accessibilityLabel="Verstanden & akzeptiert"
                accessibilityState={{ checked: disclaimerAccepted }}
                onPress={() => setDisclaimerAccepted((prev) => !prev)}
                className={`mt-4 min-h-[64px] flex-row items-center rounded-3xl border p-5 active:opacity-85 ${
                  disclaimerAccepted
                    ? "border-brand-primary bg-brand-soft"
                    : "border-border-subtle bg-surface"
                }`}
              >
                <View
                  className={`mr-4 h-7 w-7 items-center justify-center rounded-xl border ${
                    disclaimerAccepted
                      ? "border-brand-primary bg-brand-primary"
                      : "border-border-subtle bg-canvas"
                  }`}
                >
                  {disclaimerAccepted ? (
                    <Check
                      color={palette.bgCanvas}
                      size={16}
                      strokeWidth={1.5}
                    />
                  ) : null}
                </View>
                <View className="flex-1">
                  <Text
                    className={`font-sans-semibold text-base ${
                      disclaimerAccepted ? "text-brand-primary" : "text-primary"
                    }`}
                  >
                    Verstanden &amp; akzeptiert
                  </Text>
                  <Text className="mt-0.5 font-sans text-xs leading-5 text-secondary">
                    Ich habe den Hinweis gelesen und möchte mein Profil lokal
                    speichern.
                  </Text>
                </View>
              </Pressable>

              {/* Ruhige Zusammenfassung der Angaben */}
              <View className="mt-5 rounded-3xl border border-border-subtle bg-surface p-5">
                <Text className="font-sans-semibold text-xs uppercase tracking-wider text-secondary">
                  Deine Zusammenfassung
                </Text>

                <View className="mt-3 gap-2.5">
                  <View>
                    <Text className="font-sans text-xs text-secondary">
                      Hauptziele
                    </Text>
                    <Text className="mt-0.5 font-sans-medium text-sm text-primary">
                      {selectedGoals
                        .map((goal) => formatOnboardingGoalTitle(goal))
                        .join(" · ")}
                    </Text>
                  </View>

                  <View className="h-px bg-border-subtle" />

                  <View className="flex-row justify-between">
                    <View className="flex-1 pr-3">
                      <Text className="font-sans text-xs text-secondary">
                        Zeitbudget
                      </Text>
                      <Text
                        className="mt-0.5 font-sans-medium text-sm text-primary"
                        style={{ fontVariant: ["tabular-nums"] }}
                      >
                        {selectedMinutes ?? 20} Min. pro Einheit
                      </Text>
                    </View>
                    <View className="flex-1">
                      <Text className="font-sans text-xs text-secondary">
                        Erfahrungslevel
                      </Text>
                      <Text className="mt-0.5 font-sans-medium text-sm text-primary">
                        {selectedLevel
                          ? formatUserLevelLabel(selectedLevel)
                          : "—"}
                      </Text>
                    </View>
                  </View>

                  <View className="h-px bg-border-subtle" />

                  <View>
                    <Text className="font-sans text-xs text-secondary">
                      Einschränkungen
                    </Text>
                    <Text className="mt-0.5 font-sans-medium text-sm text-primary">
                      {selectedContraindications.length === 0
                        ? "Keine angegeben"
                        : selectedContraindications
                            .map((slug) =>
                              formatOnboardingContraindicationLabel(slug)
                            )
                            .join(", ")}
                    </Text>
                  </View>
                </View>
              </View>

              {isGeneratingPlan ? (
                <View
                  testID="onboarding-generating-state"
                  className="mt-4 flex-row items-center rounded-3xl border border-brand-primary bg-brand-soft p-4"
                >
                  <ActivityIndicator
                    size="small"
                    color={palette.brandPrimary}
                    style={{ marginRight: 12 }}
                  />
                  <View className="flex-1">
                    <Text className="font-sans-semibold text-sm text-brand-primary">
                      Wochenplan wird zusammengestellt
                    </Text>
                    <Text className="mt-0.5 font-sans text-xs text-secondary">
                      Übungen und Progressionsstufen werden auf dein Profil und
                      deine Sicherheitshinweise abgestimmt.
                    </Text>
                  </View>
                </View>
              ) : null}

              {saveError ? (
                <Text
                  testID="onboarding-save-error"
                  className="mt-4 font-sans text-xs text-status-warning"
                >
                  {saveError}
                </Text>
              ) : null}
            </View>
          ) : null}
        </ScrollView>

        {/* Bottom Navigation Footer */}
        <View className="border-t border-border-subtle bg-canvas px-6 pt-3 pb-4">
          <View className="flex-row items-center gap-3">
            {step > 1 ? (
              <Pressable
                testID="onboarding-back-button"
                accessibilityRole="button"
                accessibilityLabel="Zurück"
                disabled={isGeneratingPlan}
                onPress={handleBack}
                className={`rounded-2xl border border-border-subtle bg-surface px-5 py-4 active:opacity-80 ${
                  isGeneratingPlan ? "opacity-40" : ""
                }`}
              >
                <Text className="font-sans-semibold text-base text-primary">
                  Zurück
                </Text>
              </Pressable>
            ) : null}

            {step < ONBOARDING_TOTAL_STEPS ? (
              <Pressable
                testID="onboarding-next-button"
                accessibilityRole="button"
                accessibilityLabel="Weiter"
                accessibilityState={{ disabled: !canProceed }}
                disabled={!canProceed}
                onPress={handleNext}
                className={`flex-1 items-center justify-center rounded-2xl bg-brand-primary px-5 py-4 active:opacity-90 ${
                  !canProceed ? "opacity-40" : ""
                }`}
              >
                <Text className="font-sans-semibold text-base text-bg-canvas">
                  Weiter
                </Text>
              </Pressable>
            ) : (
              <Pressable
                testID="onboarding-submit-button"
                accessibilityRole="button"
                accessibilityLabel={
                  isGeneratingPlan
                    ? "Wochenplan wird erstellt"
                    : "Profil speichern & Plan erstellen"
                }
                accessibilityState={{
                  disabled: !canProceed || isGeneratingPlan,
                  busy: isGeneratingPlan,
                }}
                disabled={!canProceed || isGeneratingPlan}
                onPress={() => {
                  void handleFinish();
                }}
                className={`flex-1 flex-row items-center justify-center rounded-2xl bg-brand-primary px-5 py-4 active:opacity-90 ${
                  !canProceed || isGeneratingPlan ? "opacity-40" : ""
                }`}
              >
                {isGeneratingPlan ? (
                  <ActivityIndicator
                    size="small"
                    color={palette.bgCanvas}
                    style={{ marginRight: 10 }}
                  />
                ) : null}
                <Text className="font-sans-semibold text-base text-bg-canvas">
                  {isGeneratingPlan
                    ? "Wochenplan wird erstellt …"
                    : "Profil speichern & Plan erstellen"}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
