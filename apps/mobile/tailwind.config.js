/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,jsx,ts,tsx}",
    "./components/**/*.{js,jsx,ts,tsx}",
  ],
  presets: [require("nativewind/preset")],
  darkMode: "media",
  theme: {
    extend: {
      colors: {
        // Exakte semantische Farb-Tokens aus DESIGN_SYSTEM.md (Abschnitt 1)
        // Werte werden in global.css über CSS-Variablen für Light & Dark Mode aufgelöst.
        "bg-canvas": "rgb(var(--color-bg-canvas) / <alpha-value>)",
        "bg-surface": "rgb(var(--color-bg-surface) / <alpha-value>)",
        "border-subtle": "rgb(var(--color-border-subtle) / <alpha-value>)",
        "text-primary": "rgb(var(--color-text-primary) / <alpha-value>)",
        "text-secondary": "rgb(var(--color-text-secondary) / <alpha-value>)",
        "brand-primary": "rgb(var(--color-brand-primary) / <alpha-value>)",
        "brand-soft": "rgb(var(--color-brand-soft) / <alpha-value>)",
        "accent-warm": "rgb(var(--color-accent-warm) / <alpha-value>)",
        "status-warning": "rgb(var(--color-status-warning) / <alpha-value>)",

        // Kurze Utility-Aliase für DESIGN_SYSTEM.md Klassen wie `bg-canvas`, `bg-surface`, `text-primary`, `text-secondary`
        canvas: "rgb(var(--color-bg-canvas) / <alpha-value>)",
        surface: "rgb(var(--color-bg-surface) / <alpha-value>)",
        primary: "rgb(var(--color-text-primary) / <alpha-value>)",
        secondary: "rgb(var(--color-text-secondary) / <alpha-value>)",
      },
      fontFamily: {
        serif: ["Lora_500Medium", "Lora_600SemiBold", "Georgia", "serif"],
        "serif-medium": ["Lora_500Medium", "Georgia", "serif"],
        "serif-semibold": ["Lora_600SemiBold", "Georgia", "serif"],
        sans: ["PlusJakartaSans_400Regular", "System"],
        "sans-medium": ["PlusJakartaSans_500Medium", "System"],
        "sans-semibold": ["PlusJakartaSans_600SemiBold", "System"],
      },
    },
  },
  plugins: [],
};
