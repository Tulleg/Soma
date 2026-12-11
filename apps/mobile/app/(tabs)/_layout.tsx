import { Tabs } from "expo-router";
import { Calendar, Sun, User } from "lucide-react-native";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";

export const APP_TABS = [
  { name: "index", title: "Heute" },
  { name: "plan", title: "Plan" },
  { name: "profile", title: "Profil" },
] as const;

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.brandPrimary,
        tabBarInactiveTintColor: palette.textSecondary,
        tabBarStyle: {
          backgroundColor: palette.bgCanvas,
          borderTopColor: palette.borderSubtle,
          borderTopWidth: 1,
          elevation: 0,
        },
        tabBarLabelStyle: {
          fontFamily: "PlusJakartaSans_500Medium",
          fontSize: 12,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Heute",
          tabBarIcon: ({ color, size }) => (
            <Sun color={color} size={size} strokeWidth={1.5} />
          ),
        }}
      />
      <Tabs.Screen
        name="plan"
        options={{
          title: "Plan",
          tabBarIcon: ({ color, size }) => (
            <Calendar color={color} size={size} strokeWidth={1.5} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profil",
          tabBarIcon: ({ color, size }) => (
            <User color={color} size={size} strokeWidth={1.5} />
          ),
        }}
      />
    </Tabs>
  );
}
