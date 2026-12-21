import fs from "node:fs";
import path from "node:path";

import { act, fireEvent, render, renderHook } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import React from "react";

import appJson from "@/app.json";
import PlayerScreen from "@/app/player";
import {
  CUE_AUDIO_MANIFEST,
  VOICE_AUDIO_MANIFEST,
} from "@/assets/audio/audioManifest";
import {
  AUDIO_MODE_LABELS,
  createAudioEngine,
  nextAudioMode,
  normalizeAudioMode,
  playbackService,
  registerPlaybackService,
  resetPlaybackServiceForTests,
  resolveExerciseVoiceAsset,
  setTrackPlayerModuleForTests,
  type AudioEngine,
  type TrackPlayerTrack,
} from "@/audio";
import { CREATE_TABLES_SQL, schema, type AppDatabase } from "@/db";
import {
  getActiveSessionState,
  getSessionLogs,
  setPendingPlayerSession,
  type SessionDefinition,
} from "@/engine";
import { useSessionPlayer } from "@/hooks/useSessionPlayer";

type RemoteListener = (payload?: Record<string, unknown>) => void;

const remoteListeners = new Map<string, Set<RemoteListener>>();
let registeredServiceFactory: (() => () => Promise<void>) | null = null;

const mockTrackPlayer = {
  setupPlayer: jest.fn(async () => undefined),
  registerPlaybackService: jest.fn(
    (factory: () => () => Promise<void>) => {
      registeredServiceFactory = factory;
    }
  ),
  updateOptions: jest.fn(async () => undefined),
  addEventListener: jest.fn((event: string, listener: RemoteListener) => {
    let bucket = remoteListeners.get(event);
    if (!bucket) {
      bucket = new Set();
      remoteListeners.set(event, bucket);
    }
    bucket.add(listener);
    return {
      remove: () => {
        bucket?.delete(listener);
      },
    };
  }),
  reset: jest.fn(async () => undefined),
  add: jest.fn(async () => undefined),
  play: jest.fn(async () => undefined),
  pause: jest.fn(async () => undefined),
  stop: jest.fn(async () => undefined),
  setRepeatMode: jest.fn(async () => 0),
  updateNowPlayingMetadata: jest.fn(async () => undefined),
};

const MockEvent = {
  RemotePlay: "remote-play",
  RemotePause: "remote-pause",
  RemoteNext: "remote-next",
  RemoteStop: "remote-stop",
  RemoteDuck: "remote-duck",
} as const;

const MockCapability = {
  Play: 0,
  Pause: 3,
  SkipToNext: 8,
  Stop: 4,
} as const;

const MockRepeatMode = {
  Off: 0,
} as const;

const MockAppKilledPlaybackBehavior = {
  StopPlaybackAndRemoveNotification: "stop-playback-and-remove-notification",
} as const;

jest.mock("react-native-track-player", () => ({
  __esModule: true,
  default: mockTrackPlayer,
  Event: MockEvent,
  Capability: MockCapability,
  RepeatMode: MockRepeatMode,
  AppKilledPlaybackBehavior: MockAppKilledPlaybackBehavior,
}));

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
  }),
  useLocalSearchParams: () => ({}),
}));

jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));

jest.mock("react-native-reanimated", () => {
  const ReactMock = require("react");
  const { View } = require("react-native");
  const AnimatedView = ReactMock.forwardRef(
    (
      props: { children?: React.ReactNode; [key: string]: unknown },
      ref: unknown
    ) => ReactMock.createElement(View, { ...props, ref }, props.children)
  );
  return {
    __esModule: true,
    default: { View: AnimatedView },
    View: AnimatedView,
    Easing: {
      inOut: (fn: unknown) => fn,
      out: (fn: unknown) => fn,
      sin: (v: number) => v,
      quad: (v: number) => v,
    },
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (factory: () => Record<string, unknown>) => factory(),
    withTiming: (toValue: number) => toValue,
    cancelAnimation: jest.fn(),
  };
});

function emitRemoteEvent(
  event: string,
  payload?: Record<string, unknown>
): void {
  const listeners = remoteListeners.get(event);
  if (!listeners) return;
  for (const listener of [...listeners]) {
    listener(payload);
  }
}

async function flushAudioQueue(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function getAddedTrackBatches(): TrackPlayerTrack[][] {
  return mockTrackPlayer.add.mock.calls.map((call) => {
    const firstArg = (call as unknown[])[0] as
      | TrackPlayerTrack
      | TrackPlayerTrack[];
    return Array.isArray(firstArg) ? firstArg : [firstArg];
  });
}

function createTestDatabase(): { sqlite: Database.Database; db: AppDatabase } {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  for (const sqlStatement of CREATE_TABLES_SQL) {
    sqlite.exec(sqlStatement);
  }
  const db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
  return { sqlite, db };
}

const MULTI_BLOCK_SESSION: SessionDefinition = {
  sessionId: "plan_audio_test_session",
  mode: "plan",
  title: "Abend-Regulation",
  transitionDurationSeconds: 2,
  blocks: [
    {
      blockId: "block_0",
      exerciseId: "pranayama_nadi_shodhana",
      nameDe: "Wechselatmung",
      nameSanskrit: "Nadi Shodhana",
      durationSeconds: 10,
      breathRatio: "2-2-2-2",
      anatomicalCues: [
        "Aufrecht sitzen, Schultern entspannt nach unten sinken lassen.",
      ],
      audioAssetKey: "pranayama_nadi_shodhana",
    },
    {
      blockId: "block_1",
      exerciseId: "relaxation_balasana",
      nameDe: "Kindeshaltung",
      nameSanskrit: "Balasana",
      durationSeconds: 6,
      breathRatio: null,
      anatomicalCues: ["Becken schwer Richtung Fersen sinken lassen."],
      audioAssetKey: "relaxation_balasana",
    },
  ],
};

describe("Hybrid Background Audio Engine & Remote Control (P3.2)", () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let engine: AudioEngine;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    remoteListeners.clear();
    registeredServiceFactory = null;
    setTrackPlayerModuleForTests(undefined);
    resetPlaybackServiceForTests();
    setPendingPlayerSession(null);

    engine = createAudioEngine("voice_and_cues");

    const created = createTestDatabase();
    sqlite = created.sqlite;
    db = created.db;
  });

  afterEach(() => {
    jest.useRealTimers();
    setTrackPlayerModuleForTests(undefined);
    resetPlaybackServiceForTests();
    sqlite.close();
  });

  describe("Native Background-Audio Configuration (app.json)", () => {
    it("configures Android foreground service / wake lock permissions and iOS audio background mode", () => {
      const androidPermissions = appJson.expo.android.permissions;
      expect(androidPermissions).toContain("android.permission.FOREGROUND_SERVICE");
      expect(androidPermissions).toContain(
        "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK"
      );
      expect(androidPermissions).toContain("android.permission.WAKE_LOCK");

      expect(appJson.expo.ios.infoPlist.UIBackgroundModes).toContain("audio");
    });
  });

  describe("AudioEngine Unit Behavior & Modes", () => {
    it("resolves helper functions for audio modes and exercise voice keys", () => {
      expect(nextAudioMode("voice_and_cues")).toBe("cues_only");
      expect(nextAudioMode("cues_only")).toBe("silent");
      expect(nextAudioMode("silent")).toBe("voice_and_cues");

      expect(normalizeAudioMode("chime_vibration")).toBe("cues_only");
      expect(normalizeAudioMode("subtle_voice")).toBe("voice_and_cues");
      expect(normalizeAudioMode("silent")).toBe("silent");
      expect(normalizeAudioMode(undefined)).toBe("voice_and_cues");

      expect(AUDIO_MODE_LABELS).toEqual({
        voice_and_cues: "Klang + Stimme",
        cues_only: "Nur Klang",
        silent: "Stumm",
      });

      const direct = resolveExerciseVoiceAsset("pranayama_nadi_shodhana");
      expect(direct).toEqual({
        key: "pranayama_nadi_shodhana",
        trackId: "voice_pranayama_nadi_shodhana",
        asset: VOICE_AUDIO_MANIFEST.pranayama_nadi_shodhana,
      });

      const prefixed = resolveExerciseVoiceAsset(
        "voice_pranayama_nadi_shodhana"
      );
      expect(prefixed).toEqual({
        key: "pranayama_nadi_shodhana",
        trackId: "voice_pranayama_nadi_shodhana",
        asset: VOICE_AUDIO_MANIFEST.pranayama_nadi_shodhana,
      });

      expect(resolveExerciseVoiceAsset("does_not_exist")).toBeNull();
      expect(resolveExerciseVoiceAsset(null)).toBeNull();
    });

    it("plays exact cue + voice tracks for inhale -> hold_in -> exhale -> hold_out in voice_and_cues mode", async () => {
      await engine.playBreathPhase("inhale", {
        blockNameDe: "Wechselatmung",
        sessionTitle: "Abend-Regulation",
      });
      await engine.playBreathPhase("hold_in", {
        blockNameDe: "Wechselatmung",
      });
      await engine.playBreathPhase("exhale", {
        blockNameDe: "Wechselatmung",
      });
      await engine.playBreathPhase("hold_out", {
        blockNameDe: "Wechselatmung",
      });

      expect(mockTrackPlayer.setupPlayer).toHaveBeenCalledTimes(1);
      expect(mockTrackPlayer.updateOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          capabilities: [
            MockCapability.Play,
            MockCapability.Pause,
            MockCapability.SkipToNext,
            MockCapability.Stop,
          ],
          android: {
            appKilledPlaybackMode:
              MockAppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification,
          },
        })
      );

      const batches = getAddedTrackBatches();
      expect(batches).toHaveLength(4);

      expect(batches[0].map((t) => [t.id, t.url])).toEqual([
        ["cue_inhale", CUE_AUDIO_MANIFEST.cue_inhale],
        ["voice_inhale", VOICE_AUDIO_MANIFEST.voice_inhale],
      ]);
      expect(batches[1].map((t) => [t.id, t.url])).toEqual([
        ["cue_hold", CUE_AUDIO_MANIFEST.cue_hold],
        ["voice_hold", VOICE_AUDIO_MANIFEST.voice_hold],
      ]);
      expect(batches[2].map((t) => [t.id, t.url])).toEqual([
        ["cue_exhale", CUE_AUDIO_MANIFEST.cue_exhale],
        ["voice_exhale", VOICE_AUDIO_MANIFEST.voice_exhale],
      ]);
      expect(batches[3].map((t) => [t.id, t.url])).toEqual([
        ["cue_hold", CUE_AUDIO_MANIFEST.cue_hold],
        ["voice_pause", VOICE_AUDIO_MANIFEST.voice_pause],
      ]);
      expect(mockTrackPlayer.play).toHaveBeenCalledTimes(4);
    });

    it("plays ONLY cue tracks (no voice tracks) in cues_only mode", async () => {
      await engine.setMode("cues_only");

      await engine.playBlockStart({
        blockNameDe: "Wechselatmung",
        audioAssetKey: "pranayama_nadi_shodhana",
        initialBreathPhase: "inhale",
      });
      await engine.playBreathPhase("hold_in");
      await engine.playBreathPhase("exhale");
      await engine.playBlockTransition();
      await engine.playSessionComplete();

      const batches = getAddedTrackBatches();
      expect(batches).toHaveLength(5);
      expect(batches[0].map((t) => t.id)).toEqual(["cue_inhale"]);
      expect(batches[1].map((t) => t.id)).toEqual(["cue_hold"]);
      expect(batches[2].map((t) => t.id)).toEqual(["cue_exhale"]);
      expect(batches[3].map((t) => t.id)).toEqual(["cue_transition"]);
      expect(batches[4].map((t) => t.id)).toEqual(["cue_complete"]);

      // Assert zero voice tracks were ever queued
      const allIds = batches.flat().map((t) => t.id ?? "");
      expect(allIds.some((id) => id.startsWith("voice_"))).toBe(false);
    });

    it("triggers ZERO audio in silent mode and stops active audio when switching to silent", async () => {
      const silentEngine = createAudioEngine("silent");

      await silentEngine.playBlockStart({
        blockNameDe: "Wechselatmung",
        audioAssetKey: "pranayama_nadi_shodhana",
        initialBreathPhase: "inhale",
      });
      await silentEngine.playBreathPhase("inhale");
      await silentEngine.playBreathPhase("hold_in");
      await silentEngine.playBreathPhase("exhale");
      await silentEngine.playBlockTransition();
      await silentEngine.playSessionComplete();
      await silentEngine.resume();

      expect(mockTrackPlayer.setupPlayer).not.toHaveBeenCalled();
      expect(mockTrackPlayer.add).not.toHaveBeenCalled();
      expect(mockTrackPlayer.play).not.toHaveBeenCalled();

      // Now verify switching an active engine to silent stops playback immediately
      await engine.playBreathPhase("inhale");
      expect(mockTrackPlayer.play).toHaveBeenCalledTimes(1);

      await engine.setMode("silent");
      expect(mockTrackPlayer.stop).toHaveBeenCalledTimes(1);

      mockTrackPlayer.add.mockClear();
      mockTrackPlayer.play.mockClear();
      await engine.playBreathPhase("exhale");
      expect(mockTrackPlayer.add).not.toHaveBeenCalled();
      expect(mockTrackPlayer.play).not.toHaveBeenCalled();
    });

    it("degrades gracefully without throwing when native TrackPlayer is unavailable (Expo Go fallback)", async () => {
      setTrackPlayerModuleForTests(null);
      resetPlaybackServiceForTests();

      expect(registerPlaybackService()).toBe(false);

      const expoGoEngine = createAudioEngine("voice_and_cues");
      await expect(expoGoEngine.initialize()).resolves.toBe(false);
      expect(expoGoEngine.isAvailable()).toBe(false);

      await expect(
        expoGoEngine.playBlockStart({
          blockNameDe: "Wechselatmung",
          audioAssetKey: "pranayama_nadi_shodhana",
          initialBreathPhase: "inhale",
        })
      ).resolves.toBeUndefined();
      await expect(
        expoGoEngine.playBreathPhase("hold_in")
      ).resolves.toBeUndefined();
      await expect(expoGoEngine.playBlockTransition()).resolves.toBeUndefined();
      await expect(expoGoEngine.playSessionComplete()).resolves.toBeUndefined();
      await expect(expoGoEngine.pause()).resolves.toBeUndefined();
      await expect(expoGoEngine.resume()).resolves.toBeUndefined();
      await expect(expoGoEngine.stop()).resolves.toBeUndefined();
    });

    it("provides a web platform bridge that returns null without importing react-native-track-player or shaka-player", () => {
      const webBridge = require("@/audio/trackPlayerBridge.web") as {
        getTrackPlayerModule: () => unknown;
        setTrackPlayerModuleForTests: (mod: unknown) => void;
      };

      webBridge.setTrackPlayerModuleForTests(undefined);
      expect(webBridge.getTrackPlayerModule()).toBeNull();

      const fakeOverride = { default: mockTrackPlayer, Event: MockEvent };
      webBridge.setTrackPlayerModuleForTests(fakeOverride);
      expect(webBridge.getTrackPlayerModule()).toBe(fakeOverride);
      webBridge.setTrackPlayerModuleForTests(undefined);
      expect(webBridge.getTrackPlayerModule()).toBeNull();

      // Static Metro safety: web bridge must never reference react-native-track-player or shaka-player in executable code
      const webBridgeSource = fs
        .readFileSync(
          path.resolve(__dirname, "..", "audio", "trackPlayerBridge.web.ts"),
          "utf-8"
        )
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      expect(webBridgeSource).not.toContain("react-native-track-player");
      expect(webBridgeSource).not.toContain("shaka-player");
    });

    it("recovers cleanly if setupPlayer reports the player was already initialized", async () => {
      mockTrackPlayer.setupPlayer.mockRejectedValueOnce(
        new Error("The player has already been initialized via setupPlayer.")
      );

      await expect(engine.initialize()).resolves.toBe(true);
      expect(engine.isInitialized()).toBe(true);
      expect(mockTrackPlayer.updateOptions).toHaveBeenCalledTimes(1);
    });
  });

  describe("useSessionPlayer Integration & Lock-Screen / Bluetooth Remote Events", () => {
    it("plays exercise voice, breath phase changes, block transition, next exercise voice, and completion cue across a full session", async () => {
      let nowMs = Date.parse("2026-12-11T12:00:00.000Z");

      const { result } = await renderHook(() =>
        useSessionPlayer({
          db,
          now: () => nowMs,
          tickIntervalMs: 100,
          audioEngine: engine,
          initialAudioMode: "voice_and_cues",
        })
      );

      // Load & start session -> Block 0 (pranayama_nadi_shodhana, 2-2-2-2, 10s)
      await act(async () => {
        result.current.loadSession(MULTI_BLOCK_SESSION);
        result.current.start();
        await flushAudioQueue();
      });

      expect(getAddedTrackBatches()).toHaveLength(1);
      expect(getAddedTrackBatches()[0].map((t) => [t.id, t.url])).toEqual([
        [
          "voice_pranayama_nadi_shodhana",
          VOICE_AUDIO_MANIFEST.pranayama_nadi_shodhana,
        ],
      ]);

      // Advance 2s -> inhale -> hold_in
      await act(async () => {
        nowMs += 2000;
        jest.advanceTimersByTime(2000);
        await flushAudioQueue();
      });
      expect(result.current.breathPhase?.phase).toBe("hold_in");
      expect(getAddedTrackBatches()[1].map((t) => t.id)).toEqual([
        "cue_hold",
        "voice_hold",
      ]);

      // Advance 2s -> hold_in -> exhale
      await act(async () => {
        nowMs += 2000;
        jest.advanceTimersByTime(2000);
        await flushAudioQueue();
      });
      expect(result.current.breathPhase?.phase).toBe("exhale");
      expect(getAddedTrackBatches()[2].map((t) => t.id)).toEqual([
        "cue_exhale",
        "voice_exhale",
      ]);

      // Advance 2s -> exhale -> hold_out
      await act(async () => {
        nowMs += 2000;
        jest.advanceTimersByTime(2000);
        await flushAudioQueue();
      });
      expect(result.current.breathPhase?.phase).toBe("hold_out");
      expect(getAddedTrackBatches()[3].map((t) => t.id)).toEqual([
        "cue_hold",
        "voice_pause",
      ]);

      // Advance 2s -> hold_out -> inhale (cycle 1)
      await act(async () => {
        nowMs += 2000;
        jest.advanceTimersByTime(2000);
        await flushAudioQueue();
      });
      expect(result.current.breathPhase?.phase).toBe("inhale");
      expect(getAddedTrackBatches()[4].map((t) => t.id)).toEqual([
        "cue_inhale",
        "voice_inhale",
      ]);

      // Advance 2s -> Block 0 finishes (10s total) -> enters transition (2s) -> cue_transition
      await act(async () => {
        nowMs += 2000;
        jest.advanceTimersByTime(2000);
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("transition");
      expect(result.current.state.currentBlockIndex).toBe(1);
      expect(getAddedTrackBatches()[5].map((t) => [t.id, t.url])).toEqual([
        ["cue_transition", CUE_AUDIO_MANIFEST.cue_transition],
      ]);

      // Advance 2s -> transition ends -> Block 1 starts (relaxation_balasana)
      await act(async () => {
        nowMs += 2000;
        jest.advanceTimersByTime(2000);
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("running");
      expect(getAddedTrackBatches()[6].map((t) => [t.id, t.url])).toEqual([
        ["voice_relaxation_balasana", VOICE_AUDIO_MANIFEST.relaxation_balasana],
      ]);

      // Advance 6s -> Block 1 finishes -> completed -> cue_complete
      await act(async () => {
        nowMs += 6000;
        jest.advanceTimersByTime(6000);
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("completed");
      expect(getAddedTrackBatches()[7].map((t) => [t.id, t.url])).toEqual([
        ["cue_complete", CUE_AUDIO_MANIFEST.cue_complete],
      ]);
      expect(getSessionLogs(db)).toHaveLength(1);
    });

    it("syncs RemotePause, RemotePlay, RemoteNext, RemoteDuck, and RemoteStop bidirectionally with sessionMachine", async () => {
      expect(registerPlaybackService()).toBe(true);
      expect(mockTrackPlayer.registerPlaybackService).toHaveBeenCalledTimes(1);
      expect(registeredServiceFactory).not.toBeNull();

      // Boot playback service listeners
      await playbackService();

      const { result } = await renderHook(() =>
        useSessionPlayer({
          db,
          audioEngine: engine,
          initialAudioMode: "voice_and_cues",
        })
      );

      await act(async () => {
        result.current.loadSession(MULTI_BLOCK_SESSION);
        result.current.start();
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("running");

      // 1. Lock-screen / Bluetooth RemotePause -> pauses sessionMachine & TrackPlayer
      await act(async () => {
        emitRemoteEvent(MockEvent.RemotePause);
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("paused");
      expect(mockTrackPlayer.pause).toHaveBeenCalledTimes(1);
      expect(getActiveSessionState(db)?.status).toBe("paused");

      // 2. Lock-screen / Bluetooth RemotePlay -> resumes sessionMachine & TrackPlayer
      mockTrackPlayer.play.mockClear();
      await act(async () => {
        emitRemoteEvent(MockEvent.RemotePlay);
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("running");
      expect(mockTrackPlayer.play).toHaveBeenCalledTimes(1);

      // 3. Phone call / Bluetooth interruption via RemoteDuck -> pauses safely
      await act(async () => {
        emitRemoteEvent(MockEvent.RemoteDuck, { paused: true });
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("paused");

      // Resume again before testing RemoteNext
      await act(async () => {
        emitRemoteEvent(MockEvent.RemotePlay);
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("running");

      // 4. RemoteNext -> skips from Block 0 directly to Block 1 with transition cue + next voice
      mockTrackPlayer.add.mockClear();
      await act(async () => {
        emitRemoteEvent(MockEvent.RemoteNext);
        await flushAudioQueue();
      });
      expect(result.current.state.currentBlockIndex).toBe(1);
      expect(result.current.state.status).toBe("running");
      expect(getAddedTrackBatches()[0].map((t) => t.id)).toEqual([
        "cue_transition",
        "voice_relaxation_balasana",
      ]);

      // 5. RemoteStop -> aborts session cleanly and stops TrackPlayer
      mockTrackPlayer.stop.mockClear();
      await act(async () => {
        emitRemoteEvent(MockEvent.RemoteStop);
        await flushAudioQueue();
      });
      expect(result.current.state.status).toBe("idle");
      expect(result.current.state.sessionId).toBeNull();
      expect(getActiveSessionState(db)).toBeNull();
      expect(mockTrackPlayer.stop).toHaveBeenCalled();
    });
  });

  describe("PlayerScreen 1-Tap Audio Toggle UI", () => {
    it("cycles through Klang + Stimme -> Nur Klang -> Stumm -> Klang + Stimme and syncs AudioEngine", async () => {
      const view = await render(
        <PlayerScreen
          initialSession={MULTI_BLOCK_SESSION}
          db={db}
          audioEngine={engine}
        />
      );
      await act(async () => {
        await flushAudioQueue();
      });

      const toggleButton = view.getByTestId("player-audio-mode-toggle");
      expect(view.getByTestId("player-audio-mode-label").props.children).toBe(
        "Klang + Stimme"
      );
      expect(engine.getMode()).toBe("voice_and_cues");

      // Tap 1 -> Nur Klang (cues_only)
      await fireEvent.press(toggleButton);
      expect(view.getByTestId("player-audio-mode-label").props.children).toBe(
        "Nur Klang"
      );
      expect(engine.getMode()).toBe("cues_only");

      // Tap 2 -> Stumm (silent) & stops playback
      mockTrackPlayer.stop.mockClear();
      await fireEvent.press(toggleButton);
      await act(async () => {
        await flushAudioQueue();
      });
      expect(view.getByTestId("player-audio-mode-label").props.children).toBe(
        "Stumm"
      );
      expect(engine.getMode()).toBe("silent");
      expect(mockTrackPlayer.stop).toHaveBeenCalledTimes(1);

      // Tap 3 -> back to Klang + Stimme (voice_and_cues)
      await fireEvent.press(toggleButton);
      expect(view.getByTestId("player-audio-mode-label").props.children).toBe(
        "Klang + Stimme"
      );
      expect(engine.getMode()).toBe("voice_and_cues");
    });

    it("maps free_timer audioMode chime_vibration to Nur Klang on launch", async () => {
      const freeTimerSession: SessionDefinition = {
        sessionId: "timer_default_vagus_reset",
        mode: "free_timer",
        title: "Vagus-Reset",
        transitionDurationSeconds: 0,
        audioMode: "chime_vibration",
        blocks: [
          {
            blockId: "timer_block_0",
            exerciseId: null,
            nameDe: "Vagus-Reset",
            durationSeconds: 60,
            breathRatio: "4-0-8",
            anatomicalCues: ["Aufrecht sitzen, Schultern entspannt."],
          },
        ],
      };

      const view = await render(
        <PlayerScreen
          initialSession={freeTimerSession}
          db={db}
          audioEngine={engine}
        />
      );
      await act(async () => {
        await flushAudioQueue();
      });

      expect(view.getByTestId("player-audio-mode-label").props.children).toBe(
        "Nur Klang"
      );
      expect(engine.getMode()).toBe("cues_only");
      expect(getAddedTrackBatches()[0].map((t) => t.id)).toEqual([
        "cue_inhale",
      ]);
    });
  });
});
