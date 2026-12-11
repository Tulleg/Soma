import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function ProfileScreen() {
  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top"]}>
      <ScrollView
        className="flex-1 bg-canvas"
        contentContainerClassName="px-6 pt-6 pb-12"
        showsVerticalScrollIndicator={false}
      >
        <Text className="font-sans-medium text-sm text-secondary">
          Einstellungen &amp; Hinweise
        </Text>
        <Text className="mt-1.5 font-serif-semibold text-3xl text-primary">
          Profil
        </Text>

        <View className="mt-8 rounded-3xl border border-border-subtle bg-surface p-6">
          <Text className="font-serif-medium text-xl text-primary">
            Offline-Datenbank aktiv
          </Text>
          <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
            Alle Übungen, Atemrhythmen und eigenen Timer-Presets werden lokal
            auf deinem Gerät gespeichert.
          </Text>
        </View>

        <View className="mt-4 rounded-3xl border border-border-subtle bg-surface p-5">
          <Text className="font-sans-semibold text-xs uppercase tracking-wider text-secondary">
            Hinweis
          </Text>
          <Text className="mt-2 font-sans text-xs leading-5 text-secondary">
            Trainings- und Entspannungsprogramm, ersetzt keine ärztliche oder
            urologische Beratung.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
