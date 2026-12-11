import { getTrackPlayerModule } from "./trackPlayerBridge";

export interface RemoteControlHandlers {
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onStop: () => void;
}

interface RemovableSubscription {
  remove: () => void;
}

let activeRemoteHandlers: RemoteControlHandlers | null = null;
let serviceRegistered = false;
let activeSubscriptions: RemovableSubscription[] = [];

/**
 * Verbindet die aktive Session-Player-Instanz mit den Sperrbildschirm- &
 * Bluetooth-Remote-Events. Gibt eine sichere Aufräumfunktion zurück.
 */
export function setRemoteControlHandlers(
  handlers: RemoteControlHandlers | null
): () => void {
  activeRemoteHandlers = handlers;
  return () => {
    if (handlers !== null && activeRemoteHandlers === handlers) {
      activeRemoteHandlers = null;
    }
  };
}

/**
 * Liest die aktuell registrierten Remote-Control-Handler (z. B. für Diagnostik/Tests).
 */
export function getRemoteControlHandlers(): RemoteControlHandlers | null {
  return activeRemoteHandlers;
}

function clearSubscriptions(): void {
  for (const subscription of activeSubscriptions) {
    try {
      subscription.remove();
    } catch {
      // Ignoriere Bereinigungsfehler bei bereits entladenem nativen Service
    }
  }
  activeSubscriptions = [];
}

/**
 * TrackPlayer-Playback-Service für Android Foreground Service & iOS Now Playing.
 * Leitet Sperrbildschirm- und Bluetooth-Befehle (`RemotePlay`, `RemotePause`,
 * `RemoteNext`, `RemoteStop`, sowie Unterbrechungen via `RemoteDuck`) direkt
 * an die aktive Session-Player-Logik weiter.
 */
export async function playbackService(): Promise<void> {
  const mod = getTrackPlayerModule();
  if (!mod) {
    return;
  }

  const { default: TrackPlayer, Event } = mod;

  clearSubscriptions();

  const register = (
    event: string,
    listener: (payload?: Record<string, unknown>) => void
  ): void => {
    const subscription = TrackPlayer.addEventListener(event, listener);
    if (subscription && typeof subscription.remove === "function") {
      activeSubscriptions.push(subscription);
    }
  };

  register(Event.RemotePlay, () => {
    if (activeRemoteHandlers) {
      activeRemoteHandlers.onPlay();
    } else {
      void Promise.resolve(TrackPlayer.play()).catch(() => {});
    }
  });

  register(Event.RemotePause, () => {
    if (activeRemoteHandlers) {
      activeRemoteHandlers.onPause();
    } else {
      void Promise.resolve(TrackPlayer.pause()).catch(() => {});
    }
  });

  register(Event.RemoteNext, () => {
    if (activeRemoteHandlers) {
      activeRemoteHandlers.onNext();
    }
  });

  register(Event.RemoteStop, () => {
    if (activeRemoteHandlers) {
      activeRemoteHandlers.onStop();
    }
    void Promise.resolve(TrackPlayer.stop()).catch(() => {});
  });

  if (Event.RemoteDuck) {
    register(Event.RemoteDuck, (payload) => {
      const paused = Boolean(payload?.paused);
      const permanent = Boolean(payload?.permanent);
      if (paused || permanent) {
        if (activeRemoteHandlers) {
          activeRemoteHandlers.onPause();
        } else {
          void Promise.resolve(TrackPlayer.pause()).catch(() => {});
        }
      }
    });
  }
}

/**
 * Registriert den TrackPlayer-Playback-Service idempotent beim App-Start.
 * Fängt fehlende native Module (z. B. Expo Go ohne Dev-Client) ab, ohne abzustürzen.
 */
export function registerPlaybackService(): boolean {
  if (serviceRegistered) {
    return true;
  }

  const mod = getTrackPlayerModule();
  if (!mod) {
    return false;
  }

  try {
    mod.default.registerPlaybackService(() => playbackService);
    serviceRegistered = true;
    return true;
  } catch {
    return false;
  }
}

/**
 * Setzt den Service-Zustand ausschließlich für isolierte Unit-Tests zurück.
 */
export function resetPlaybackServiceForTests(): void {
  clearSubscriptions();
  activeRemoteHandlers = null;
  serviceRegistered = false;
}
