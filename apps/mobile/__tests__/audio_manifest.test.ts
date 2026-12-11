import fs from "node:fs";
import path from "node:path";

import {
  AUDIO_MANIFEST,
  CUE_AUDIO_KEYS,
  CUE_AUDIO_MANIFEST,
  EXERCISE_VOICE_KEYS,
  STANDARD_VOICE_KEYS,
  VOICE_AUDIO_MANIFEST,
  getCueAudioAsset,
  getVoiceAudioAsset,
} from "@/assets/audio/audioManifest";
import knowledgeBase from "@/assets/data/yoga_knowledge_base.json";

const AUDIO_DIR = path.resolve(__dirname, "..", "assets", "audio");

describe("Offline Audio Assets & audioManifest.ts (P3.1 & P3.3)", () => {
  it("exports all 5 breath/session cue assets with valid non-empty WAV files on disk", () => {
    expect(CUE_AUDIO_KEYS).toEqual([
      "cue_inhale",
      "cue_hold",
      "cue_exhale",
      "cue_transition",
      "cue_complete",
    ]);

    for (const cueKey of CUE_AUDIO_KEYS) {
      expect(CUE_AUDIO_MANIFEST[cueKey]).toBeDefined();
      expect(getCueAudioAsset(cueKey)).toBe(CUE_AUDIO_MANIFEST[cueKey]);
      expect(AUDIO_MANIFEST.cues[cueKey]).toBe(CUE_AUDIO_MANIFEST[cueKey]);

      const wavPath = path.join(AUDIO_DIR, "cues", `${cueKey}.wav`);
      expect(fs.existsSync(wavPath)).toBe(true);
      const header = fs.readFileSync(wavPath).subarray(0, 12).toString("ascii");
      expect(header.startsWith("RIFF")).toBe(true);
      expect(header.endsWith("WAVE")).toBe(true);
    }
  });

  it("covers all 4 standard voice cues and every audio_asset_key from yoga_knowledge_base.json", () => {
    expect(STANDARD_VOICE_KEYS).toEqual([
      "voice_inhale",
      "voice_hold",
      "voice_exhale",
      "voice_pause",
    ]);

    const kbKeys = knowledgeBase.exercises
      .map((exercise) => exercise.audio_asset_key)
      .sort();

    expect([...EXERCISE_VOICE_KEYS]).toEqual(kbKeys);

    const allVoiceKeys = [...STANDARD_VOICE_KEYS, ...EXERCISE_VOICE_KEYS];
    for (const voiceKey of allVoiceKeys) {
      expect(VOICE_AUDIO_MANIFEST[voiceKey]).toBeDefined();
      expect(getVoiceAudioAsset(voiceKey)).toBe(VOICE_AUDIO_MANIFEST[voiceKey]);

      const wavPath = path.join(AUDIO_DIR, "voice", `${voiceKey}.wav`);
      expect(fs.existsSync(wavPath)).toBe(true);
      const header = fs.readFileSync(wavPath).subarray(0, 12).toString("ascii");
      expect(header.startsWith("RIFF")).toBe(true);
      expect(header.endsWith("WAVE")).toBe(true);
    }
  });

  it("returns null safely for unknown or Object.prototype voice keys", () => {
    expect(getVoiceAudioAsset("nonexistent_exercise_key")).toBeNull();
    expect(getVoiceAudioAsset("")).toBeNull();
    expect(getVoiceAudioAsset("toString")).toBeNull();
    expect(getVoiceAudioAsset("constructor")).toBeNull();
  });
});
