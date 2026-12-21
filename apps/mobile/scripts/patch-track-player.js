#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MUSIC_MODULE_REL_PATH = path.join(
  "node_modules",
  "react-native-track-player",
  "android",
  "src",
  "main",
  "java",
  "com",
  "doublesymmetry",
  "trackplayer",
  "module",
  "MusicModule.kt"
);

const MUSIC_SERVICE_REL_PATH = path.join(
  "node_modules",
  "react-native-track-player",
  "android",
  "src",
  "main",
  "java",
  "com",
  "doublesymmetry",
  "trackplayer",
  "service",
  "MusicService.kt"
);

const MUSIC_MODULE_RULES = [
  {
    name: "getTrack nullable originalItem",
    from: "callback.resolve(Arguments.fromBundle(musicService.tracks[index].originalItem))",
    to: "callback.resolve(musicService.tracks[index].originalItem?.let { Arguments.fromBundle(it) })",
  },
  {
    name: "getActiveTrack nullable originalItem",
    from: [
      "            else Arguments.fromBundle(",
      "                musicService.tracks[musicService.getCurrentTrackIndex()].originalItem",
      "            )",
    ].join("\n"),
    to: [
      "            else musicService.tracks[musicService.getCurrentTrackIndex()].originalItem?.let {",
      "                Arguments.fromBundle(it)",
      "            }",
    ].join("\n"),
  },
];

const MUSIC_SERVICE_RULES = [
  {
    name: "New Architecture reactContext in emit/emitList",
    from: "reactNativeHost.reactInstanceManager.currentReactContext",
    to: "reactContext",
  },
  {
    name: "Android 14+ mediaPlayback foregroundServiceType in startAndStopEmptyNotificationToAvoidANR",
    from: [
      "        val notification = notificationBuilder.build()",
      "        startForeground(EMPTY_NOTIFICATION_ID, notification)",
      '        @Suppress("DEPRECATION")',
      "        stopForeground(true)",
    ].join("\n"),
    to: [
      "        val notification = notificationBuilder.build()",
      "        try {",
      "            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {",
      "                startForeground(",
      "                    EMPTY_NOTIFICATION_ID,",
      "                    notification,",
      "                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK",
      "                )",
      "            } else {",
      "                startForeground(EMPTY_NOTIFICATION_ID, notification)",
      "            }",
      '            @Suppress("DEPRECATION")',
      "            stopForeground(true)",
      "        } catch (error: Exception) {",
      '            Timber.e("Failed to start temporary foreground service", error)',
      "        }",
    ].join("\n"),
  },
];

function normalizeLineEndings(text) {
  return text.replace(/\r\n/g, "\n");
}

function applyRules(source, rules, fileLabel) {
  const usesCrLf = source.includes("\r\n");
  let updated = normalizeLineEndings(source);
  let changed = false;
  const appliedRules = [];
  const alreadyPatchedRules = [];

  for (const rule of rules) {
    const hasOriginal = updated.includes(rule.from);
    const hasPatched = updated.includes(rule.to);

    if (hasOriginal) {
      updated = updated.split(rule.from).join(rule.to);
      changed = true;
      appliedRules.push(rule.name);
    } else if (hasPatched) {
      alreadyPatchedRules.push(rule.name);
    } else {
      throw new Error(
        `[patch-track-player] Expected pattern not found in ${fileLabel} for rule "${rule.name}".`
      );
    }
  }

  const finalContent = usesCrLf ? updated.replace(/\n/g, "\r\n") : updated;
  return {
    content: finalContent,
    changed,
    appliedRules,
    alreadyPatchedRules,
  };
}

function patchMusicModuleSource(source) {
  return applyRules(source, MUSIC_MODULE_RULES, "MusicModule.kt");
}

function patchMusicServiceSource(source) {
  return applyRules(source, MUSIC_SERVICE_RULES, "MusicService.kt");
}

function applyTrackPlayerAndroidPatches(mobileRoot = path.resolve(__dirname, "..")) {
  const musicModulePath = path.join(mobileRoot, MUSIC_MODULE_REL_PATH);
  const musicServicePath = path.join(mobileRoot, MUSIC_SERVICE_REL_PATH);

  const packageDir = path.join(
    mobileRoot,
    "node_modules",
    "react-native-track-player"
  );
  if (!fs.existsSync(packageDir)) {
    return {
      skipped: true,
      files: [],
    };
  }

  const targets = [
    {
      label: "MusicModule.kt",
      filePath: musicModulePath,
      patcher: patchMusicModuleSource,
    },
    {
      label: "MusicService.kt",
      filePath: musicServicePath,
      patcher: patchMusicServiceSource,
    },
  ];

  const results = [];
  for (const target of targets) {
    if (!fs.existsSync(target.filePath)) {
      throw new Error(
        `[patch-track-player] Expected Android source file missing: ${target.filePath}`
      );
    }

    const original = fs.readFileSync(target.filePath, "utf-8");
    const result = target.patcher(original);
    if (result.changed) {
      fs.writeFileSync(target.filePath, result.content, "utf-8");
    }
    results.push({
      label: target.label,
      filePath: target.filePath,
      changed: result.changed,
      appliedRules: result.appliedRules,
      alreadyPatchedRules: result.alreadyPatchedRules,
    });
  }

  return {
    skipped: false,
    files: results,
  };
}

if (require.main === module) {
  const summary = applyTrackPlayerAndroidPatches();
  if (summary.skipped) {
    console.log(
      "[patch-track-player] react-native-track-player not installed; skipping."
    );
  } else {
    for (const file of summary.files) {
      const status = file.changed
        ? `patched (${file.appliedRules.join(", ")})`
        : "already up to date";
      console.log(`[patch-track-player] ${file.label}: ${status}`);
    }
  }
}

module.exports = {
  MUSIC_MODULE_REL_PATH,
  MUSIC_SERVICE_REL_PATH,
  patchMusicModuleSource,
  patchMusicServiceSource,
  applyTrackPlayerAndroidPatches,
};
