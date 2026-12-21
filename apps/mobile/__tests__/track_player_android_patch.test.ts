import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  MUSIC_MODULE_REL_PATH,
  MUSIC_SERVICE_REL_PATH,
  patchMusicModuleSource,
  patchMusicServiceSource,
  applyTrackPlayerAndroidPatches,
} = require("../scripts/patch-track-player.js") as {
  MUSIC_MODULE_REL_PATH: string;
  MUSIC_SERVICE_REL_PATH: string;
  patchMusicModuleSource: (source: string) => {
    content: string;
    changed: boolean;
    appliedRules: string[];
    alreadyPatchedRules: string[];
  };
  patchMusicServiceSource: (source: string) => {
    content: string;
    changed: boolean;
    appliedRules: string[];
    alreadyPatchedRules: string[];
  };
  applyTrackPlayerAndroidPatches: (mobileRoot?: string) => {
    skipped: boolean;
    files: Array<{
      label: string;
      filePath: string;
      changed: boolean;
      appliedRules: string[];
      alreadyPatchedRules: string[];
    }>;
  };
};

const MOBILE_ROOT = path.resolve(__dirname, "..");

const SAMPLE_UNPATCHED_MUSIC_MODULE = [
  "    @ReactMethod",
  "    fun getTrack(index: Int, callback: Promise) = scope.launch {",
  "        if (verifyServiceBoundOrReject(callback)) return@launch",
  "",
  "        if (index >= 0 && index < musicService.tracks.size) {",
  "            callback.resolve(Arguments.fromBundle(musicService.tracks[index].originalItem))",
  "        } else {",
  "            callback.resolve(null)",
  "        }",
  "    }",
  "",
  "    @ReactMethod",
  "    fun getActiveTrack(callback: Promise) = scope.launch {",
  "        if (verifyServiceBoundOrReject(callback)) return@launch",
  "        callback.resolve(",
  "            if (musicService.tracks.isEmpty()) null",
  "            else Arguments.fromBundle(",
  "                musicService.tracks[musicService.getCurrentTrackIndex()].originalItem",
  "            )",
  "        )",
  "    }",
].join("\n");

const SAMPLE_UNPATCHED_MUSIC_SERVICE = [
  "    private fun startAndStopEmptyNotificationToAvoidANR() {",
  "        val notification = notificationBuilder.build()",
  "        startForeground(EMPTY_NOTIFICATION_ID, notification)",
  '        @Suppress("DEPRECATION")',
  "        stopForeground(true)",
  "    }",
  "",
  "    @MainThread",
  "    private fun emit(event: String, data: Bundle? = null) {",
  "        reactNativeHost.reactInstanceManager.currentReactContext",
  "            ?.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)",
  "            ?.emit(event, data?.let { Arguments.fromBundle(it) })",
  "    }",
  "",
  "    @MainThread",
  "    private fun emitList(event: String, data: List<Bundle> = emptyList()) {",
  "        val payload = Arguments.createArray()",
  "        data.forEach { payload.pushMap(Arguments.fromBundle(it)) }",
  "",
  "        reactNativeHost.reactInstanceManager.currentReactContext",
  "            ?.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)",
  "            ?.emit(event, payload)",
  "    }",
].join("\n");

describe("TrackPlayer Android Kotlin 2.2 / New Architecture Patch (postinstall)", () => {
  it("patches nullable Bundle? Arguments.fromBundle calls in MusicModule.kt idempotently", () => {
    const first = patchMusicModuleSource(SAMPLE_UNPATCHED_MUSIC_MODULE);
    expect(first.changed).toBe(true);
    expect(first.appliedRules).toHaveLength(2);
    expect(first.content).not.toContain(
      "Arguments.fromBundle(musicService.tracks[index].originalItem)"
    );
    expect(first.content).toContain(
      "musicService.tracks[index].originalItem?.let { Arguments.fromBundle(it) }"
    );
    expect(first.content).toContain(
      "else musicService.tracks[musicService.getCurrentTrackIndex()].originalItem?.let {"
    );

    const second = patchMusicModuleSource(first.content);
    expect(second.changed).toBe(false);
    expect(second.alreadyPatchedRules).toHaveLength(2);
    expect(second.content).toBe(first.content);
  });

  it("patches MusicService.kt for New Architecture reactContext and Android 14+ foreground service type idempotently", () => {
    const first = patchMusicServiceSource(SAMPLE_UNPATCHED_MUSIC_SERVICE);
    expect(first.changed).toBe(true);
    expect(first.appliedRules).toHaveLength(2);
    expect(first.content).not.toContain(
      "reactNativeHost.reactInstanceManager.currentReactContext"
    );
    expect(first.content.match(/\breactContext\b/g)).toHaveLength(2);
    expect(first.content).toContain(
      "ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK"
    );
    expect(first.content).toContain("catch (error: Exception)");

    const second = patchMusicServiceSource(first.content);
    expect(second.changed).toBe(false);
    expect(second.alreadyPatchedRules).toHaveLength(2);
    expect(second.content).toBe(first.content);
  });

  it("preserves CRLF line endings when patching Windows-formatted files", () => {
    const crlfSource = SAMPLE_UNPATCHED_MUSIC_MODULE.replace(/\n/g, "\r\n");
    const patched = patchMusicModuleSource(crlfSource);
    expect(patched.changed).toBe(true);
    expect(patched.content).toContain("\r\n");
    expect(patched.content.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("throws a clear error if upstream Kotlin signatures change unexpectedly", () => {
    expect(() =>
      patchMusicModuleSource("class MusicModule { fun changed() {} }")
    ).toThrow(/\[patch-track-player\] Expected pattern not found in MusicModule\.kt/);

    expect(() =>
      patchMusicServiceSource("class MusicService { fun changed() {} }")
    ).toThrow(/\[patch-track-player\] Expected pattern not found in MusicService\.kt/);
  });

  it("skips cleanly when react-native-track-player is not installed in a temp directory", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rntp-patch-empty-"));
    try {
      const result = applyTrackPlayerAndroidPatches(tempDir);
      expect(result.skipped).toBe(true);
      expect(result.files).toEqual([]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("patches files inside a temp project and stays idempotent on second run", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rntp-patch-temp-"));
    try {
      const modulePath = path.join(tempDir, MUSIC_MODULE_REL_PATH);
      const servicePath = path.join(tempDir, MUSIC_SERVICE_REL_PATH);
      fs.mkdirSync(path.dirname(modulePath), { recursive: true });
      fs.mkdirSync(path.dirname(servicePath), { recursive: true });
      fs.writeFileSync(modulePath, SAMPLE_UNPATCHED_MUSIC_MODULE, "utf-8");
      fs.writeFileSync(servicePath, SAMPLE_UNPATCHED_MUSIC_SERVICE, "utf-8");

      const firstRun = applyTrackPlayerAndroidPatches(tempDir);
      expect(firstRun.skipped).toBe(false);
      expect(firstRun.files.every((file) => file.changed)).toBe(true);

      const secondRun = applyTrackPlayerAndroidPatches(tempDir);
      expect(secondRun.skipped).toBe(false);
      expect(secondRun.files.every((file) => !file.changed)).toBe(true);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("wires postinstall in package.json and keeps local node_modules patched", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(MOBILE_ROOT, "package.json"), "utf-8")
    ) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.postinstall).toBe("node scripts/patch-track-player.js");

    const installedModule = fs.readFileSync(
      path.join(MOBILE_ROOT, MUSIC_MODULE_REL_PATH),
      "utf-8"
    );
    expect(installedModule).not.toContain(
      "Arguments.fromBundle(musicService.tracks[index].originalItem)"
    );
    expect(installedModule).toContain(
      "musicService.tracks[index].originalItem?.let { Arguments.fromBundle(it) }"
    );
    expect(installedModule).toContain(
      "else musicService.tracks[musicService.getCurrentTrackIndex()].originalItem?.let {"
    );

    const installedService = fs.readFileSync(
      path.join(MOBILE_ROOT, MUSIC_SERVICE_REL_PATH),
      "utf-8"
    );
    expect(installedService).not.toContain(
      "reactNativeHost.reactInstanceManager.currentReactContext"
    );
    expect(installedService).toContain(
      "ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK"
    );
  });
});
