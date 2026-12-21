import fs from "node:fs";
import path from "node:path";

const MOBILE_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(MOBILE_ROOT, "..", "..");
const PLAY_STORE_DIR = path.join(REPO_ROOT, "docs", "play-store");

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngHeader(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.length).toBeGreaterThan(24);
  expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function extractMarkedSection(markdown: string, name: string): string {
  const regex = new RegExp(
    `<!--\\s*${name}_START\\s*-->([\\s\\S]*?)<!--\\s*${name}_END\\s*-->`
  );
  const match = markdown.match(regex);
  if (!match) {
    throw new Error(`Missing marker section ${name} in markdown`);
  }
  return match[1].trim();
}

describe("P3.4 EAS Build, App Branding & Google Play Store Compliance QA", () => {
  describe("eas.json Build Profiles", () => {
    const easPath = path.join(MOBILE_ROOT, "eas.json");
    const easConfig = JSON.parse(fs.readFileSync(easPath, "utf-8")) as {
      cli?: { version?: string; appVersionSource?: string };
      build: {
        development?: {
          developmentClient?: boolean;
          distribution?: string;
          android?: { buildType?: string };
        };
        preview?: {
          distribution?: string;
          android?: { buildType?: string };
        };
        production?: {
          autoIncrement?: boolean;
          android?: { buildType?: string };
        };
      };
    };

    it("defines valid CLI settings and all three required profiles (development, preview, production)", () => {
      expect(easConfig.cli?.version).toBeTruthy();
      expect(["local", "remote"]).toContain(easConfig.cli?.appVersionSource);

      // development: Development Client für lokales Debuggen nativer Module
      expect(easConfig.build.development).toBeDefined();
      expect(easConfig.build.development?.developmentClient).toBe(true);
      expect(easConfig.build.development?.distribution).toBe("internal");

      // preview: Internes Android-APK zum direkten Installieren
      expect(easConfig.build.preview).toBeDefined();
      expect(easConfig.build.preview?.distribution).toBe("internal");
      expect(easConfig.build.preview?.android?.buildType).toBe("apk");

      // production: Play-Store-Release als .aab mit autoIncrement
      expect(easConfig.build.production).toBeDefined();
      expect(easConfig.build.production?.android?.buildType).toBe("app-bundle");
      expect(easConfig.build.production?.autoIncrement).toBe(true);
    });
  });

  describe("app.json Play Store Readiness & Asset Integrity", () => {
    const appJsonPath = path.join(MOBILE_ROOT, "app.json");
    const appConfig = JSON.parse(fs.readFileSync(appJsonPath, "utf-8")) as {
      expo: {
        name: string;
        slug: string;
        scheme: string;
        version: string;
        icon: string;
        ios: {
          bundleIdentifier?: string;
          infoPlist?: { UIBackgroundModes?: string[] };
        };
        android: {
          package?: string;
          versionCode?: number;
          adaptiveIcon: {
            backgroundColor: string;
            foregroundImage: string;
            backgroundImage: string;
            monochromeImage: string;
          };
          permissions: string[];
        };
        web?: { bundler?: string; output?: string; favicon?: string };
        plugins: Array<string | [string, Record<string, unknown>]>;
      };
    };

    it("avoids Expo server output on native builds and keeps wasm asset support in metro.config.js", () => {
      expect(appConfig.expo.web?.output).toBe("single");
      expect(appConfig.expo.web?.output).not.toBe("server");

      const metroConfigSource = fs.readFileSync(
        path.join(MOBILE_ROOT, "metro.config.js"),
        "utf-8"
      );
      expect(metroConfigSource).toContain("wasm");
    });

    it("configures valid Soma app name, slug, scheme, SemVer version, Android package, versionCode & permissions", () => {
      const { expo } = appConfig;

      expect(expo.name).toBe("Soma");
      expect(expo.name.length).toBeLessThanOrEqual(30);
      expect(expo.slug).toBe("soma");
      expect(expo.scheme).toBe("soma");
      expect(expo.version).toBe("1.0.0");

      // Valid Android package ID (e.g. de.soma.app)
      expect(expo.android.package).toBe("de.soma.app");
      expect(expo.android.package).toMatch(
        /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/
      );
      expect(expo.android.versionCode).toBe(1);
      expect(expo.ios.bundleIdentifier).toBe(expo.android.package);

      // Required Android foreground audio & wake lock permissions
      expect(expo.android.permissions).toEqual(
        expect.arrayContaining([
          "android.permission.FOREGROUND_SERVICE",
          "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
          "android.permission.WAKE_LOCK",
        ])
      );
      expect(expo.ios.infoPlist?.UIBackgroundModes).toContain("audio");
    });

    it("matches DESIGN_SYSTEM.md light/dark splash & adaptive icon background colors", () => {
      const { expo } = appConfig;
      expect(expo.android.adaptiveIcon.backgroundColor).toBe("#F8F7F4");

      const splashPlugin = expo.plugins.find(
        (plugin): plugin is [string, Record<string, unknown>] =>
          Array.isArray(plugin) && plugin[0] === "expo-splash-screen"
      );
      expect(splashPlugin).toBeDefined();

      const splashConfig = splashPlugin![1] as {
        image?: string;
        backgroundColor?: string;
        dark?: { image?: string; backgroundColor?: string };
      };
      expect(splashConfig.backgroundColor).toBe("#F8F7F4");
      expect(splashConfig.dark?.backgroundColor).toBe("#121715");
      expect(splashConfig.image).toBeTruthy();
      expect(splashConfig.dark?.image).toBeTruthy();
    });

    it("references only existing, valid PNG icon and splash assets with proper dimensions", () => {
      const { expo } = appConfig;
      const splashPlugin = expo.plugins.find(
        (plugin): plugin is [string, Record<string, unknown>] =>
          Array.isArray(plugin) && plugin[0] === "expo-splash-screen"
      )!;
      const splashConfig = splashPlugin[1] as {
        image: string;
        dark: { image: string };
      };

      const expectedAssets: Array<{ relPath: string; size: number }> = [
        { relPath: expo.icon, size: 1024 },
        { relPath: expo.android.adaptiveIcon.foregroundImage, size: 1024 },
        { relPath: expo.android.adaptiveIcon.backgroundImage, size: 1024 },
        { relPath: expo.android.adaptiveIcon.monochromeImage, size: 1024 },
        { relPath: splashConfig.image, size: 1024 },
        { relPath: splashConfig.dark.image, size: 1024 },
      ];

      if (expo.web?.favicon) {
        expectedAssets.push({ relPath: expo.web.favicon, size: 48 });
      }

      for (const asset of expectedAssets) {
        const absPath = path.resolve(MOBILE_ROOT, asset.relPath);
        expect(fs.existsSync(absPath)).toBe(true);
        const dims = readPngHeader(absPath);
        expect(dims).toEqual({ width: asset.size, height: asset.size });
      }
    });

    it("contains no hardcoded API keys or secret tokens in eas.json or app.json", () => {
      const rawCombined =
        fs.readFileSync(path.join(MOBILE_ROOT, "eas.json"), "utf-8") +
        fs.readFileSync(appJsonPath, "utf-8");
      const secretPattern =
        /\b(?:sk-[A-Za-z0-9]{16,}|AIza[0-9A-Za-z\-_]{20,}|LLM_API_KEY|OPENAI_API_KEY)\b/;
      expect(secretPattern.test(rawCombined)).toBe(false);
    });
  });

  describe("Google Play Store Docs & Compliance Blacklist (docs/play-store/)", () => {
    const storeListingPath = path.join(PLAY_STORE_DIR, "STORE_LISTING_DE.md");
    const privacyPolicyPath = path.join(PLAY_STORE_DIR, "PRIVACY_POLICY_DE.md");
    const checklistPath = path.join(PLAY_STORE_DIR, "RELEASE_CHECKLIST.md");

    it("contains all three required Play Store documents", () => {
      expect(fs.existsSync(storeListingPath)).toBe(true);
      expect(fs.existsSync(privacyPolicyPath)).toBe(true);
      expect(fs.existsSync(checklistPath)).toBe(true);
    });

    it("enforces Play Store length limits and mandatory disclaimer in STORE_LISTING_DE.md", () => {
      const listing = fs.readFileSync(storeListingPath, "utf-8");

      const title = extractMarkedSection(listing, "STORE_TITLE");
      const shortDescription = extractMarkedSection(
        listing,
        "SHORT_DESCRIPTION"
      );
      const fullDescription = extractMarkedSection(listing, "FULL_DESCRIPTION");

      expect(title.length).toBeGreaterThan(0);
      expect(title.length).toBeLessThanOrEqual(30);

      expect(shortDescription.length).toBeGreaterThan(0);
      expect(shortDescription.length).toBeLessThanOrEqual(80);

      expect(fullDescription.length).toBeGreaterThan(200);
      expect(fullDescription.length).toBeLessThanOrEqual(4000);

      // Pflicht-Disclaimer aus CLAUDE.md Abschnitt 4
      expect(fullDescription).toContain(
        "Trainings- und Entspannungsprogramm, ersetzt keine ärztliche oder urologische Beratung."
      );
      // Sachliche Positionierung Männergesundheit & Performance
      expect(fullDescription).toContain("Männergesundheit");
      expect(fullDescription).toContain(
        "Ausdauer, Beckenboden-Kontrolle & Regeneration"
      );
    });

    it("passes strict esoteric, medical healing-claim, and explicit-wording blacklists on STORE_LISTING_DE.md", () => {
      const listing = fs.readFileSync(storeListingPath, "utf-8");
      const publishedText = [
        extractMarkedSection(listing, "STORE_TITLE"),
        extractMarkedSection(listing, "SHORT_DESCRIPTION"),
        extractMarkedSection(listing, "FULL_DESCRIPTION"),
      ].join("\n");

      const esotericBlacklist =
        /\b(?:chakra|chakren|prana|kundalini|lotus|mandala|mantra|mantras|energiekanal|energiekanäle|aura|spirituell|erleuchtung|esoterik|om-zeichen)\b/i;
      const medicalClaimsBlacklist =
        /\b(?:heilt|heilung|kuriert|therapiert|heilversprechen|garantiert\s+erfolg|ersetzt\s+den\s+arzt|medizinische\s+behandlung|diagnose|rezeptfrei)\b/i;
      const explicitLanguageBlacklist =
        /\b(?:orgasmus|ejakulation|erektion|penis|sexuell|potenzmittel|libido)\b/i;

      expect(esotericBlacklist.test(publishedText)).toBe(false);
      expect(medicalClaimsBlacklist.test(publishedText)).toBe(false);
      expect(explicitLanguageBlacklist.test(publishedText)).toBe(false);
    });

    it("documents Offline-First SQLite, anonymous plan transfer, DSGVO rights & valid Calm-Health HTML in PRIVACY_POLICY_DE.md", () => {
      const privacy = fs.readFileSync(privacyPolicyPath, "utf-8");

      expect(privacy).toContain("Offline-First");
      expect(privacy).toContain("SQLite");
      expect(privacy).toContain("POST /api/generate-plan");
      expect(privacy).toContain("DSGVO");
      expect(privacy).toContain("Art. 15");
      expect(privacy).toContain("Art. 17");
      expect(privacy).toContain("Kein Nutzerkonto");
      expect(privacy).toContain("<!doctype html>");

      // HTML template respects DESIGN_SYSTEM.md palette (no #000000 / #FFFFFF)
      expect(/#(?:000000|ffffff)\b/i.test(privacy)).toBe(false);
      expect(privacy).toContain("#F8F7F4");
      expect(privacy).toContain("#2F5D50");
    });

    it("covers all required Google Play Console launch steps in RELEASE_CHECKLIST.md", () => {
      const checklist = fs.readFileSync(checklistPath, "utf-8");

      expect(checklist).toContain("App-Inhaltsangaben");
      expect(checklist).toContain("Gesundheits-Apps-Erklärung");
      expect(checklist).toContain("Datensicherheit");
      expect(checklist).toContain("14-tägige Closed-Testing-Phase");
      expect(checklist).toContain("eas-cli build --platform android --profile production");
    });

    it("uses the Soma brand name consistently across Play Store docs and brand-mark.svg without legacy references", () => {
      const listing = fs.readFileSync(storeListingPath, "utf-8");
      const privacy = fs.readFileSync(privacyPolicyPath, "utf-8");
      const checklist = fs.readFileSync(checklistPath, "utf-8");
      const brandMarkSvg = fs.readFileSync(
        path.join(MOBILE_ROOT, "assets", "images", "brand-mark.svg"),
        "utf-8"
      );

      expect(extractMarkedSection(listing, "STORE_TITLE")).toMatch(/^Soma\b/);
      expect(listing).toContain("de.soma.app");
      expect(privacy).toContain("Datenschutzerklärung – Soma");
      expect(checklist).toContain("de.soma.app");
      expect(brandMarkSvg).toContain('aria-label="Soma Geometrischer Atem-Kreis"');

      for (const content of [listing, privacy, checklist, brandMarkSvg]) {
        expect(/atemfokus/i.test(content)).toBe(false);
      }
    });
  });
});
