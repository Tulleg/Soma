// Global Jest setup for React Native Testing Library, Safe Area & Reanimated mocks
jest.mock("react-native-safe-area-context", () => {
  const React = require("react");
  const { View } = require("react-native");
  return {
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) =>
      React.createElement(View, null, children),
    SafeAreaView: ({
      children,
      ...props
    }: {
      children: React.ReactNode;
      [key: string]: unknown;
    }) => React.createElement(View, props, children),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});

jest.mock("react-native-reanimated", () => {
  const React = require("react");
  const { View } = require("react-native");

  const AnimatedView = React.forwardRef(
    (
      props: { children?: React.ReactNode; [key: string]: unknown },
      ref: unknown
    ) => React.createElement(View, { ...props, ref }, props.children)
  );

  const createAnimatedComponent = <T,>(Component: T): T => {
    const Wrapped = React.forwardRef(
      (
        props: {
          animatedProps?: Record<string, unknown>;
          children?: React.ReactNode;
          [key: string]: unknown;
        },
        ref: unknown
      ) => {
        const { animatedProps, ...rest } = props;
        return React.createElement(
          Component as React.ComponentType<Record<string, unknown>>,
          { ...rest, ...(animatedProps ?? {}), ref },
          props.children
        );
      }
    );
    return Wrapped as unknown as T;
  };

  return {
    __esModule: true,
    default: {
      View: AnimatedView,
      createAnimatedComponent,
    },
    View: AnimatedView,
    createAnimatedComponent,
    Easing: {
      linear: (v: number) => v,
      inOut: (fn: unknown) => fn,
      out: (fn: unknown) => fn,
      sin: (v: number) => v,
      quad: (v: number) => v,
    },
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (factory: () => Record<string, unknown>) => factory(),
    useAnimatedProps: (factory: () => Record<string, unknown>) => factory(),
    withTiming: (toValue: number) => toValue,
    withRepeat: (animation: unknown) => animation,
    cancelAnimation: jest.fn(),
  };
});
