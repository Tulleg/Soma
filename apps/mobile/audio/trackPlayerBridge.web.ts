import type { TrackPlayerModuleExports } from "./trackPlayerTypes";

export type {
  TrackPlayerApi,
  TrackPlayerCapabilityConstants,
  TrackPlayerEventConstants,
  TrackPlayerModuleExports,
  TrackPlayerNowPlayingMetadata,
  TrackPlayerTrack,
} from "./trackPlayerTypes";

let testOverride: TrackPlayerModuleExports | null | undefined = undefined;

/**
 * Web-/Server-Stub für `react-native-track-player`.
 *
 * Metro löst `require("react-native-track-player")` statisch auch innerhalb
 * von `try/catch` auf. Der Web-Adapter von `react-native-track-player` importiert
 * `shaka-player/dist/shaka-player.ui` (optionale Peer-Dependency), die in dieser
 * nativen Offline-First-Mobile-App bewusst nicht installiert ist.
 *
 * Auf `web` liefert diese Plattform-Datei daher sauber `null` zurück, sodass die
 * AudioEngine deterministisch im No-Op-Fallback läuft, ohne den Bundle-Prozess
 * (EAS / Expo Router Web/Server) zu blockieren.
 */
export function getTrackPlayerModule(): TrackPlayerModuleExports | null {
  if (testOverride !== undefined) {
    return testOverride;
  }
  return null;
}

/**
 * Nur für automatisierte Tests: setzt oder löscht einen Mock-Override.
 */
export function setTrackPlayerModuleForTests(
  mockModule: TrackPlayerModuleExports | null | undefined
): void {
  testOverride = mockModule;
}
