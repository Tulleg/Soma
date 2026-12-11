import type { EmitterSubscription } from "react-native";

export interface TrackPlayerTrack {
  id?: string;
  url: string | number;
  title?: string;
  artist?: string;
  album?: string;
  artwork?: string | number;
  duration?: number;
}

export interface TrackPlayerNowPlayingMetadata {
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  elapsedTime?: number;
}

export interface TrackPlayerApi {
  setupPlayer: (options?: Record<string, unknown>) => Promise<void>;
  registerPlaybackService: (factory: () => () => Promise<void>) => void;
  updateOptions: (options?: Record<string, unknown>) => Promise<void>;
  addEventListener: (
    event: string,
    listener: (payload?: Record<string, unknown>) => void
  ) => EmitterSubscription | { remove: () => void };
  reset: () => Promise<void>;
  add: (
    tracks: TrackPlayerTrack | TrackPlayerTrack[],
    insertBeforeIndex?: number
  ) => Promise<number | void>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  stop: () => Promise<void>;
  setRepeatMode?: (mode: number) => Promise<number>;
  updateNowPlayingMetadata?: (
    metadata: TrackPlayerNowPlayingMetadata
  ) => Promise<void>;
}

export interface TrackPlayerEventConstants {
  RemotePlay: string;
  RemotePause: string;
  RemoteNext: string;
  RemoteStop: string;
  RemoteDuck?: string;
}

export interface TrackPlayerCapabilityConstants {
  Play: number;
  Pause: number;
  SkipToNext: number;
  Stop: number;
}

export interface TrackPlayerModuleExports {
  default: TrackPlayerApi;
  Event: TrackPlayerEventConstants;
  Capability?: TrackPlayerCapabilityConstants;
  RepeatMode?: {
    Off?: number;
  };
  AppKilledPlaybackBehavior?: {
    StopPlaybackAndRemoveNotification?: string;
    PausePlayback?: string;
    ContinuePlayback?: string;
  };
}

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
