import {
  getCueAudioAsset,
  getVoiceAudioAsset,
  type AudioAssetSource,
  type CueAudioKey,
  type StandardVoiceKey,
} from "@/assets/audio/audioManifest";
import type { BreathPhase } from "@/engine/breathParser";

import { registerPlaybackService } from "./playbackService";
import {
  getTrackPlayerModule,
  type TrackPlayerModuleExports,
  type TrackPlayerTrack,
} from "./trackPlayerBridge";

export const AUDIO_MODES = ["voice_and_cues", "cues_only", "silent"] as const;

export type AudioMode = (typeof AUDIO_MODES)[number];

export const AUDIO_MODE_LABELS: Readonly<Record<AudioMode, string>> = {
  voice_and_cues: "Klang + Stimme",
  cues_only: "Nur Klang",
  silent: "Stumm",
};

const DEFAULT_ARTIST = "Atem & Mobilität";

const BREATH_PHASE_CUE_MAP: Readonly<Record<BreathPhase, CueAudioKey>> = {
  inhale: "cue_inhale",
  hold_in: "cue_hold",
  exhale: "cue_exhale",
  hold_out: "cue_hold",
};

const BREATH_PHASE_VOICE_MAP: Readonly<Record<BreathPhase, StandardVoiceKey>> =
  {
    inhale: "voice_inhale",
    hold_in: "voice_hold",
    exhale: "voice_exhale",
    hold_out: "voice_pause",
  };

const BREATH_PHASE_TITLES: Readonly<Record<BreathPhase, string>> = {
  inhale: "Einatmen",
  hold_in: "Halten",
  exhale: "Ausatmen",
  hold_out: "Pause",
};

export interface AudioTrackMetadata {
  sessionTitle?: string | null;
  blockNameDe?: string | null;
  blockNumber?: number;
  totalBlocks?: number;
}

export interface BlockStartAudioOptions extends AudioTrackMetadata {
  audioAssetKey?: string | null;
  includeTransitionCue?: boolean;
  initialBreathPhase?: BreathPhase | null;
}

/**
 * Wechselt in der festen Reihenfolge durch die drei Audio-Modi:
 * Klang + Stimme -> Nur Klang -> Stumm -> Klang + Stimme.
 */
export function nextAudioMode(current: AudioMode): AudioMode {
  const index = AUDIO_MODES.indexOf(current);
  if (index < 0) {
    return "voice_and_cues";
  }
  return AUDIO_MODES[(index + 1) % AUDIO_MODES.length];
}

/**
 * Normalisiert beliebige Audio-Modus-Strings (inkl. älterer FreeTimer-Werte
 * wie "chime_vibration" / "subtle_voice") auf den verbindlichen `AudioMode`.
 */
export function normalizeAudioMode(
  raw: string | null | undefined,
  fallback: AudioMode = "voice_and_cues"
): AudioMode {
  if (!raw) {
    return fallback;
  }
  if (raw === "voice_and_cues" || raw === "subtle_voice") {
    return "voice_and_cues";
  }
  if (raw === "cues_only" || raw === "chime_vibration") {
    return "cues_only";
  }
  if (raw === "silent") {
    return "silent";
  }
  return fallback;
}

/**
 * Löst eine Übungs-Ansage aus `audioManifest.ts` auf.
 * Akzeptiert sowohl den direkten `audio_asset_key` (z. B. `pranayama_nadi_shodhana`)
 * als auch eine optional vorangestellte `voice_`-Form.
 */
export function resolveExerciseVoiceAsset(
  audioAssetKey: string | null | undefined
): { key: string; trackId: string; asset: AudioAssetSource } | null {
  if (!audioAssetKey) {
    return null;
  }

  const trimmed = audioAssetKey.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const direct = getVoiceAudioAsset(trimmed);
  if (direct !== null) {
    const trackId = trimmed.startsWith("voice_") ? trimmed : `voice_${trimmed}`;
    return { key: trimmed, trackId, asset: direct };
  }

  if (trimmed.startsWith("voice_")) {
    const stripped = trimmed.slice("voice_".length);
    const strippedAsset = getVoiceAudioAsset(stripped);
    if (strippedAsset !== null) {
      return { key: stripped, trackId: trimmed, asset: strippedAsset };
    }
  }

  return null;
}

function buildAlbumLabel(meta?: AudioTrackMetadata): string {
  if (
    meta?.blockNumber !== undefined &&
    meta?.totalBlocks !== undefined &&
    meta.totalBlocks > 0
  ) {
    return `Block ${meta.blockNumber} von ${meta.totalBlocks}`;
  }
  return DEFAULT_ARTIST;
}

function buildCueTrack(
  cueKey: CueAudioKey,
  defaultTitle: string,
  meta?: AudioTrackMetadata
): TrackPlayerTrack {
  return {
    id: cueKey,
    url: getCueAudioAsset(cueKey),
    title: meta?.blockNameDe ?? defaultTitle,
    artist: meta?.sessionTitle ?? DEFAULT_ARTIST,
    album: buildAlbumLabel(meta),
  };
}

function buildStandardVoiceTrack(
  voiceKey: StandardVoiceKey,
  defaultTitle: string,
  meta?: AudioTrackMetadata
): TrackPlayerTrack | null {
  const asset = getVoiceAudioAsset(voiceKey);
  if (asset === null) {
    return null;
  }
  return {
    id: voiceKey,
    url: asset,
    title: meta?.blockNameDe ?? defaultTitle,
    artist: meta?.sessionTitle ?? DEFAULT_ARTIST,
    album: buildAlbumLabel(meta),
  };
}

function isAlreadyInitializedError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return /already been initialized/i.test(error.message);
}

/**
 * Hybride Offline-Audio-Engine auf Basis von `react-native-track-player`.
 * - Nutzt ausschließlich die lokal eingebetteten WAV-Assets aus `audioManifest.ts`.
 * - Unterstützt die drei Modi `"voice_and_cues"`, `"cues_only"` und `"silent"`.
 * - Bietet volle Expo-Go-Resilienz: fehlt das native Modul, arbeitet die Engine
 *   still als No-Op weiter, ohne die App abstürzen zu lassen.
 */
export class AudioEngine {
  private mode: AudioMode;
  private initialized = false;
  private available = true;
  private initPromise: Promise<boolean> | null = null;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(initialMode: AudioMode = "voice_and_cues") {
    this.mode = initialMode;
  }

  public getMode(): AudioMode {
    return this.mode;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public isAvailable(): boolean {
    return this.available && getTrackPlayerModule() !== null;
  }

  public async setMode(nextMode: AudioMode): Promise<void> {
    this.mode = nextMode;
    if (nextMode === "silent") {
      await this.enqueue(async () => {
        const mod = this.getReadyModuleIfInitialized();
        if (!mod) {
          return;
        }
        try {
          await mod.default.stop();
        } catch {
          // Graceful Fallback
        }
      });
    }
  }

  public async initialize(): Promise<boolean> {
    if (this.initialized) {
      return this.available;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.performInitialize();
    const result = await this.initPromise;
    this.initPromise = null;
    return result;
  }

  private async performInitialize(): Promise<boolean> {
    const mod = getTrackPlayerModule();
    if (!mod) {
      this.available = false;
      return false;
    }

    registerPlaybackService();

    const { default: TrackPlayer, Capability, RepeatMode, AppKilledPlaybackBehavior } =
      mod;

    try {
      try {
        await TrackPlayer.setupPlayer({
          autoHandleInterruptions: true,
        });
      } catch (setupError) {
        if (!isAlreadyInitializedError(setupError)) {
          throw setupError;
        }
      }

      const capabilities = Capability
        ? [
            Capability.Play,
            Capability.Pause,
            Capability.SkipToNext,
            Capability.Stop,
          ]
        : undefined;

      const compactCapabilities = Capability
        ? [Capability.Play, Capability.Pause, Capability.SkipToNext]
        : undefined;

      await TrackPlayer.updateOptions({
        ...(capabilities
          ? {
              capabilities,
              notificationCapabilities: capabilities,
            }
          : {}),
        ...(compactCapabilities ? { compactCapabilities } : {}),
        ...(AppKilledPlaybackBehavior?.StopPlaybackAndRemoveNotification
          ? {
              android: {
                appKilledPlaybackMode:
                  AppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification,
              },
            }
          : {}),
      });

      if (
        typeof TrackPlayer.setRepeatMode === "function" &&
        RepeatMode?.Off !== undefined
      ) {
        await TrackPlayer.setRepeatMode(RepeatMode.Off);
      }

      this.initialized = true;
      this.available = true;
      return true;
    } catch {
      this.available = false;
      this.initialized = false;
      return false;
    }
  }

  private getReadyModuleIfInitialized(): TrackPlayerModuleExports | null {
    if (!this.initialized || !this.available) {
      return null;
    }
    return getTrackPlayerModule();
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const next = this.operationQueue.then(operation, operation);
    this.operationQueue = next.catch(() => {});
    return next;
  }

  private async playTrackQueue(tracks: TrackPlayerTrack[]): Promise<void> {
    if (this.mode === "silent" || tracks.length === 0) {
      return;
    }

    await this.enqueue(async () => {
      if (this.mode === "silent") {
        return;
      }

      const ready = await this.initialize();
      if (!ready) {
        return;
      }

      const mod = getTrackPlayerModule();
      if (!mod) {
        this.available = false;
        return;
      }

      try {
        await mod.default.reset();
        await mod.default.add(tracks);
        await mod.default.play();
      } catch {
        // Audio-Fehler dürfen den laufenden Session-Timer niemals abbrechen
      }
    });
  }

  /**
   * Aktualisiert die Sperrbildschirm-/Now-Playing-Metadaten (z. B. beim Blockwechsel).
   */
  public async updateNowPlaying(meta: AudioTrackMetadata): Promise<void> {
    await this.enqueue(async () => {
      const mod = this.getReadyModuleIfInitialized();
      if (!mod || typeof mod.default.updateNowPlayingMetadata !== "function") {
        return;
      }

      try {
        await mod.default.updateNowPlayingMetadata({
          title: meta.blockNameDe ?? DEFAULT_ARTIST,
          artist: meta.sessionTitle ?? DEFAULT_ARTIST,
          album: buildAlbumLabel(meta),
        });
      } catch {
        // Ignoriere, wenn aktuell kein Track im Player geladen ist
      }
    });
  }

  /**
   * Spielt den Start eines neuen Übungsblocks ab:
   * - Bei aktivem `includeTransitionCue`: vorangestelltes `cue_transition.wav`.
   * - Im Modus `"voice_and_cues"`: Übungsansage (`voice_<audio_asset_key>`), falls vorhanden;
   *   andernfalls (z. B. freier Atemtimer) direkt das Start-Atemphasen-Signal + Stimme.
   * - Im Modus `"cues_only"`: nur das Takt-Signal (kein Voice-Asset).
   * - Im Modus `"silent"`: No-Op.
   */
  public async playBlockStart(options: BlockStartAudioOptions): Promise<void> {
    if (this.mode === "silent") {
      return;
    }

    const tracks: TrackPlayerTrack[] = [];

    if (options.includeTransitionCue) {
      tracks.push(
        buildCueTrack("cue_transition", "Nächste Übung", options)
      );
    }

    const resolvedExerciseVoice =
      this.mode === "voice_and_cues"
        ? resolveExerciseVoiceAsset(options.audioAssetKey)
        : null;

    if (resolvedExerciseVoice) {
      tracks.push({
        id: resolvedExerciseVoice.trackId,
        url: resolvedExerciseVoice.asset,
        title: options.blockNameDe ?? DEFAULT_ARTIST,
        artist: options.sessionTitle ?? DEFAULT_ARTIST,
        album: buildAlbumLabel(options),
      });
    } else if (options.initialBreathPhase) {
      tracks.push(
        ...this.buildBreathPhaseTracks(options.initialBreathPhase, options)
      );
    }

    if (tracks.length === 0) {
      await this.updateNowPlaying(options);
      return;
    }

    await this.playTrackQueue(tracks);
  }

  /**
   * Spielt das weiche Blockwechsel-Signal (`cue_transition.wav`).
   */
  public async playBlockTransition(meta?: AudioTrackMetadata): Promise<void> {
    if (this.mode === "silent") {
      return;
    }
    const track = buildCueTrack("cue_transition", "Nächste Übung", meta);
    await this.playTrackQueue([track]);
  }

  /**
   * Spielt das passende Takt-Signal (und im Modus `"voice_and_cues"` zusätzlich
   * die ruhige Sprachansage) beim Wechsel der Atemphase.
   */
  public async playBreathPhase(
    phase: BreathPhase,
    meta?: AudioTrackMetadata
  ): Promise<void> {
    if (this.mode === "silent") {
      return;
    }
    const tracks = this.buildBreathPhaseTracks(phase, meta);
    await this.playTrackQueue(tracks);
  }

  /**
   * Spielt den ruhigen Abschluss-Akkord (`cue_complete.wav`).
   */
  public async playSessionComplete(meta?: AudioTrackMetadata): Promise<void> {
    if (this.mode === "silent") {
      return;
    }
    const track = buildCueTrack("cue_complete", "Einheit abgeschlossen", {
      ...meta,
      blockNameDe: "Einheit abgeschlossen",
    });
    await this.playTrackQueue([track]);
  }

  /**
   * Pausiert die aktuelle Audio-Wiedergabe (lässt die Sperrbildschirm-Steuerung aktiv).
   */
  public async pause(): Promise<void> {
    await this.enqueue(async () => {
      const mod = this.getReadyModuleIfInitialized();
      if (!mod) {
        return;
      }
      try {
        await mod.default.pause();
      } catch {
        // Graceful Fallback
      }
    });
  }

  /**
   * Setzt eine pausierte Audio-Wiedergabe fort (wenn nicht auf `"silent"` geschaltet).
   */
  public async resume(): Promise<void> {
    if (this.mode === "silent") {
      return;
    }
    await this.enqueue(async () => {
      if (this.mode === "silent") {
        return;
      }
      const ready = this.initialized ? this.available : await this.initialize();
      if (!ready) {
        return;
      }
      const mod = getTrackPlayerModule();
      if (!mod) {
        this.available = false;
        return;
      }
      try {
        await mod.default.play();
      } catch {
        // Graceful Fallback
      }
    });
  }

  /**
   * Stoppt die Wiedergabe und leert die Queue (entfernt die aktive Notification).
   */
  public async stop(): Promise<void> {
    await this.enqueue(async () => {
      const mod = this.getReadyModuleIfInitialized();
      if (!mod) {
        return;
      }
      try {
        await mod.default.stop();
        await mod.default.reset();
      } catch {
        // Graceful Fallback
      }
    });
  }

  /**
   * Setzt den internen Engine-Zustand für automatisierte Tests zurück.
   */
  public resetForTests(initialMode: AudioMode = "voice_and_cues"): void {
    this.mode = initialMode;
    this.initialized = false;
    this.available = true;
    this.initPromise = null;
    this.operationQueue = Promise.resolve();
  }

  private buildBreathPhaseTracks(
    phase: BreathPhase,
    meta?: AudioTrackMetadata
  ): TrackPlayerTrack[] {
    const cueKey = BREATH_PHASE_CUE_MAP[phase];
    const phaseTitle = BREATH_PHASE_TITLES[phase];
    const tracks: TrackPlayerTrack[] = [
      buildCueTrack(cueKey, phaseTitle, meta),
    ];

    if (this.mode === "voice_and_cues") {
      const voiceKey = BREATH_PHASE_VOICE_MAP[phase];
      const voiceTrack = buildStandardVoiceTrack(voiceKey, phaseTitle, meta);
      if (voiceTrack) {
        tracks.push(voiceTrack);
      }
    }

    return tracks;
  }
}

export function createAudioEngine(
  initialMode: AudioMode = "voice_and_cues"
): AudioEngine {
  return new AudioEngine(initialMode);
}

export const audioEngine = createAudioEngine("voice_and_cues");
