import { fireEvent, render } from "@testing-library/react-native";
import React from "react";

import TabLayout, { APP_TABS } from "@/app/(tabs)/_layout";
import HeuteScreen from "@/app/(tabs)/index";
import PlanScreen from "@/app/(tabs)/plan";
import ProfileScreen from "@/app/(tabs)/profile";

const capturedScreens: Array<{
  name: string;
  options: {
    title?: string;
    tabBarIcon?: (props: { color: string; size: number }) => React.ReactElement;
  };
}> = [];

jest.mock("expo-router", () => {
  const ReactMock = require("react");
  const { View: RNView, Text: RNText } = require("react-native");

  const TabsComponent = ({ children }: { children: React.ReactNode }) =>
    ReactMock.createElement(RNView, { testID: "tabs-container" }, children);

  const TabsScreen = (props: {
    name: string;
    options: {
      title?: string;
      tabBarIcon?: (args: { color: string; size: number }) => React.ReactElement;
    };
  }) => {
    capturedScreens.push({ name: props.name, options: props.options });
    const icon = props.options.tabBarIcon
      ? props.options.tabBarIcon({ color: "#2F5D50", size: 22 })
      : null;
    return ReactMock.createElement(
      RNView,
      { testID: `tab-${props.name}` },
      icon,
      ReactMock.createElement(RNText, null, props.options.title)
    );
  };

  TabsComponent.Screen = TabsScreen;

  return {
    Tabs: TabsComponent,
  };
});

describe("Heute-Screen & 3-Tab-Navigation (P1.1 / DESIGN_SYSTEM.md)", () => {
  beforeEach(() => {
    capturedScreens.length = 0;
  });

  it("renders exactly 3 tabs (Heute, Plan, Profil) with strokeWidth=1.5 Lucide icons", async () => {
    const { getByText } = await render(<TabLayout />);

    expect(APP_TABS).toHaveLength(3);
    expect(capturedScreens).toHaveLength(3);
    expect(capturedScreens.map((screen) => screen.options.title)).toEqual([
      "Heute",
      "Plan",
      "Profil",
    ]);

    expect(getByText("Heute")).toBeTruthy();
    expect(getByText("Plan")).toBeTruthy();
    expect(getByText("Profil")).toBeTruthy();

    for (const screen of capturedScreens) {
      const iconElement = screen.options.tabBarIcon?.({
        color: "#2F5D50",
        size: 22,
      });
      expect(iconElement).toBeTruthy();
      expect((iconElement?.props as { strokeWidth?: number }).strokeWidth).toBe(
        1.5
      );
    }
  });

  it("renders Heute screen with header, hero focus card, and both quick-action tiles", async () => {
    const onStartSession = jest.fn();
    const onOpenFreeTimer = jest.fn();
    const onOpenSingleExercises = jest.fn();

    const { getByText, getByRole } = await render(
      <HeuteScreen
        planWeek={2}
        planFocus="Atemregulation & Mobilität"
        sessionMinutes={15}
        onStartSession={onStartSession}
        onOpenFreeTimer={onOpenFreeTimer}
        onOpenSingleExercises={onOpenSingleExercises}
      />
    );

    expect(getByText("Heute")).toBeTruthy();
    expect(getByText("Woche 2 · Atemregulation & Mobilität")).toBeTruthy();
    expect(getByText("Deine heutige Einheit · 15 Min.")).toBeTruthy();
    expect(getByText("Freier Atemtimer")).toBeTruthy();
    expect(getByText("Einzelübungen")).toBeTruthy();

    await fireEvent.press(getByRole("button", { name: "Einheit starten" }));
    await fireEvent.press(getByRole("button", { name: "Freier Atemtimer" }));
    await fireEvent.press(getByRole("button", { name: "Einzelübungen" }));

    expect(onStartSession).toHaveBeenCalledTimes(1);
    expect(onOpenFreeTimer).toHaveBeenCalledTimes(1);
    expect(onOpenSingleExercises).toHaveBeenCalledTimes(1);
  });

  it("shows resume CTA when an active paused session timestamp is provided", async () => {
    const { getByRole } = await render(
      <HeuteScreen pausedRemainingLabel="06:40" />
    );

    expect(
      getByRole("button", { name: "Fortsetzen bei 06:40" })
    ).toBeTruthy();
  });

  it("renders Plan and Profil screens including the mandatory Play-Store disclaimer", async () => {
    const planView = await render(<PlanScreen />);
    expect(planView.getByText("Plan")).toBeTruthy();
    expect(planView.getByText("Dein persönlicher Wochenplan")).toBeTruthy();

    const profileView = await render(<ProfileScreen />);
    expect(profileView.getByText("Profil")).toBeTruthy();
    expect(
      profileView.getByText(
        "Trainings- und Entspannungsprogramm, ersetzt keine ärztliche oder urologische Beratung."
      )
    ).toBeTruthy();
  });
});
