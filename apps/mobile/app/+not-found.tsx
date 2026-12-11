import { Link, Stack } from "expo-router";
import { Text, View } from "react-native";

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ title: "Nicht gefunden" }} />
      <View className="flex-1 items-center justify-center bg-canvas px-6">
        <Text className="font-serif-semibold text-2xl text-primary text-center">
          Dieser Bereich existiert nicht.
        </Text>
        <Link href="/" className="mt-6 rounded-2xl bg-brand-primary px-6 py-3">
          <Text className="font-sans-medium text-base text-bg-canvas">
            Zurück zu Heute
          </Text>
        </Link>
      </View>
    </>
  );
}
