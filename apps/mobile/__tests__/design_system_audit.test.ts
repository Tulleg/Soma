import fs from "node:fs";
import path from "node:path";

import { THEME_TOKENS } from "@/constants/theme";

const MOBILE_ROOT = path.resolve(__dirname, "..");

function collectFiles(dir: string, extensions: readonly string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Design System & Compliance QA Audit (DESIGN_SYSTEM.md & CLAUDE.md)", () => {
  it("defines all 9 semantic color tokens and Lora/Plus Jakarta Sans fonts in tailwind.config.js", () => {
    const tailwindConfig = require("../tailwind.config.js") as {
      theme: {
        extend: {
          colors: Record<string, string>;
          fontFamily: Record<string, string[]>;
        };
      };
    };

    const requiredTokens = [
      "bg-canvas",
      "bg-surface",
      "border-subtle",
      "text-primary",
      "text-secondary",
      "brand-primary",
      "brand-soft",
      "accent-warm",
      "status-warning",
    ];

    for (const token of requiredTokens) {
      expect(tailwindConfig.theme.extend.colors[token]).toBeDefined();
    }

    expect(tailwindConfig.theme.extend.fontFamily.serif.join(" ")).toContain(
      "Lora"
    );
    expect(tailwindConfig.theme.extend.fontFamily.sans.join(" ")).toContain(
      "PlusJakartaSans"
    );
  });

  it("matches exact Light & Dark hex values from DESIGN_SYSTEM.md", () => {
    expect(THEME_TOKENS.light).toEqual({
      bgCanvas: "#F8F7F4",
      bgSurface: "#EFECE6",
      borderSubtle: "#E2DDD5",
      textPrimary: "#1C2421",
      textSecondary: "#5C6964",
      brandPrimary: "#2F5D50",
      brandSoft: "#E3ECE9",
      accentWarm: "#C87A53",
      statusWarning: "#B85C4F",
    });

    expect(THEME_TOKENS.dark).toEqual({
      bgCanvas: "#121715",
      bgSurface: "#1B2320",
      borderSubtle: "#293530",
      textPrimary: "#F2F1ED",
      textSecondary: "#9CA8A3",
      brandPrimary: "#6CA896",
      brandSoft: "#1F352E",
      accentWarm: "#D98F6A",
      statusWarning: "#D47A6E",
    });
  });

  it("contains zero hardcoded #000000/#FFFFFF colors or forbidden symbols across app source & app.json", () => {
    const sourceFiles = [
      ...collectFiles(path.join(MOBILE_ROOT, "app"), [".ts", ".tsx"]),
      ...collectFiles(path.join(MOBILE_ROOT, "audio"), [".ts", ".tsx"]),
      ...collectFiles(path.join(MOBILE_ROOT, "components"), [".ts", ".tsx"]),
      ...collectFiles(path.join(MOBILE_ROOT, "constants"), [".ts", ".tsx"]),
      ...collectFiles(path.join(MOBILE_ROOT, "engine"), [".ts", ".tsx"]),
      ...collectFiles(path.join(MOBILE_ROOT, "hooks"), [".ts", ".tsx"]),
      ...collectFiles(path.join(MOBILE_ROOT, "services"), [".ts", ".tsx"]),
      path.join(MOBILE_ROOT, "assets", "animations", "animationManifest.ts"),
      path.join(MOBILE_ROOT, "app.json"),
      path.join(MOBILE_ROOT, "global.css"),
    ];

    const forbiddenHexPattern = /#(?:000000|ffffff|000\b|fff\b)/i;
    const forbiddenEsotericPattern =
      /\b(?:chakra|chakren|lotus|mandala|kundalini|prana|mantra)\b/i;

    for (const filePath of sourceFiles) {
      const content = fs.readFileSync(filePath, "utf-8");
      const relPath = path.relative(MOBILE_ROOT, filePath);

      // Strip single-line / block comments so explanatory comments never false-positive
      const withoutComments = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");

      expect({
        file: relPath,
        hasForbiddenHex: forbiddenHexPattern.test(withoutComments),
      }).toEqual({
        file: relPath,
        hasForbiddenHex: false,
      });

      expect({
        file: relPath,
        hasForbiddenEsoteric: forbiddenEsotericPattern.test(withoutComments),
      }).toEqual({
        file: relPath,
        hasForbiddenEsoteric: false,
      });
    }
  });

  it("uses strokeWidth={1.5} on every lucide-react-native icon in app/ and components/", () => {
    const uiFiles = [
      ...collectFiles(path.join(MOBILE_ROOT, "app"), [".ts", ".tsx"]),
      ...collectFiles(path.join(MOBILE_ROOT, "components"), [".ts", ".tsx"]),
    ];

    for (const filePath of uiFiles) {
      const content = fs.readFileSync(filePath, "utf-8");
      const importMatch = content.match(
        /import\s*\{([^}]+)\}\s*from\s*["']lucide-react-native["']/
      );
      if (!importMatch) continue;

      const iconNames = importMatch[1]
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);

      for (const iconName of iconNames) {
        const usageRegex = new RegExp(`<${iconName}\\b([^>]*)/?>`, "g");
        let match: RegExpExecArray | null;
        while ((match = usageRegex.exec(content)) !== null) {
          expect(match[1]).toContain("strokeWidth={1.5}");
        }
      }
    }
  });
});
