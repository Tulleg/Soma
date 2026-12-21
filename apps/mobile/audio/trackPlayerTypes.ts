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
