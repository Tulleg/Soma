import type { TrackPlayerModuleExports } from "./trackPlayerTypes";

export type {
  TrackPlayerApi,
  TrackPlayerCapabilityConstants,
  TrackPlayerEventConstants,
  TrackPlayerModuleExports,
  TrackPlayerNowPlayingMetadata,
  TrackPlayerTrack,
} from "./trackPlayerTypes";

let hasResolvedModule = false;
let cachedModule: TrackPlayerModuleExports | null = null;
let testOverride: TrackPlayerModuleExports | null | undefined = undefined;

function isValidTrackPlayerModule(
  candidate: unknown
): candidate is TrackPlayerModuleExports {
  if (!candidate || typeof candidate !== "object") {
    return false;
  }

  const mod = candidate as Partial<TrackPlayerModuleExports>;
  const api = mod.default;
  const events = mod.Event;

  return Boolean(
    api &&
      typeof api.setupPlayer === "function" &&
      typeof api.registerPlaybackService === "function" &&
      typeof api.addEventListener === "function" &&
      typeof api.reset === "function" &&
      typeof api.add === "function" &&
      typeof api.play === "function" &&
      typeof api.pause === "function" &&
      typeof api.stop === "function" &&
      events &&
      typeof events.RemotePlay === "string" &&
      typeof events.RemotePause === "string" &&
      typeof events.RemoteNext === "string" &&
      typeof events.RemoteStop === "string"
  );
}

/**
 * Lädt `react-native-track-player` defensiv zur Laufzeit.
 * In Expo Go (ohne nativen Dev-Client) fehlt `NativeModules.TrackPlayerModule`,
 * sodass ein direkter Top-Level-Import abstürzen würde. Hier wird stattdessen
 * sauber `null` zurückgegeben (Graceful Fallback / No-Op).
 */
export function getTrackPlayerModule(): TrackPlayerModuleExports | null {
  if (testOverride !== undefined) {
    return testOverride;
  }

  if (hasResolvedModule) {
    return cachedModule;
  }

  hasResolvedModule = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const loaded = require("react-native-track-player") as unknown;
    if (isValidTrackPlayerModule(loaded)) {
      cachedModule = loaded;
      return cachedModule;
    }
    cachedModule = null;
    return null;
  } catch {
    cachedModule = null;
    return null;
  }
}

/**
 * Nur für automatisierte Tests: setzt oder löscht den zwischengespeicherten
 * TrackPlayer-Adapter (z. B. um Expo-Go-Fallback gezielt zu simulieren).
 */
export function setTrackPlayerModuleForTests(
  mockModule: TrackPlayerModuleExports | null | undefined
): void {
  testOverride = mockModule;
  hasResolvedModule = false;
  cachedModule = null;
}
