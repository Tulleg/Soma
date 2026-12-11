import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function PlanScreen() {
  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top"]}>
      <ScrollView
        className="flex-1 bg-canvas"
        contentContainerClassName="px-6 pt-6 pb-12"
        showsVerticalScrollIndicator={false}
      >
        <Text className="font-sans-medium text-sm text-secondary">
          Mehrwochen-Progression
        </Text>
        <Text className="mt-1.5 font-serif-semibold text-3xl text-primary">
          Plan
        </Text>

        <View className="mt-8 rounded-3xl border border-border-subtle bg-surface p-6">
          <Text className="font-serif-medium text-xl text-primary">
            Dein persönlicher Wochenplan
          </Text>
          <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
            Hier entsteht in Phase 2 deine strukturierte Wochenübersicht mit
            sicherer, schrittweiser Steigerung von Atemrhythmus und Dauer.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
