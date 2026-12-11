import {
  CustomTimerPresetSchema,
  type CustomTimerPresetInput,
} from "./validation";

const RAW_DEFAULT_TIMER_PRESETS: readonly CustomTimerPresetInput[] = [
  {
    preset_id: "default_vagus_reset",
    label: "Vagus-Reset",
    inhale_sec: 4,
    hold_in_sec: 0,
    exhale_sec: 8,
    hold_out_sec: 0,
    target_type: "minutes",
    target_value: 5,
    is_default: true,
  },
  {
    preset_id: "default_box_breathing",
    label: "Box-Breathing",
    inhale_sec: 4,
    hold_in_sec: 4,
    exhale_sec: 4,
    hold_out_sec: 4,
    target_type: "minutes",
    target_value: 5,
    is_default: true,
  },
  {
    preset_id: "default_wechselatmung_sanft",
    label: "Wechselatmung sanft",
    inhale_sec: 4,
    hold_in_sec: 8,
    exhale_sec: 8,
    hold_out_sec: 0,
    target_type: "rounds",
    target_value: 8,
    is_default: true,
  },
  {
    preset_id: "default_wechselatmung_intensiv",
    label: "Wechselatmung intensiv",
    inhale_sec: 4,
    hold_in_sec: 16,
    exhale_sec: 8,
    hold_out_sec: 0,
    target_type: "rounds",
    target_value: 10,
    is_default: true,
  },
];

export const DEFAULT_TIMER_PRESETS: readonly CustomTimerPresetInput[] =
  RAW_DEFAULT_TIMER_PRESETS.map((preset) =>
    CustomTimerPresetSchema.parse(preset)
  );
