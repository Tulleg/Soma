import bundledKnowledgeBase from "@/assets/data/yoga_knowledge_base.json";
import {
  createBreathPattern,
  formatBreathRatio,
  getBreathPhaseAt,
  parseBreathRatio,
} from "@/engine/breathParser";

describe("breathParser (P1.3)", () => {
  it("parses 3-part breath_ratio strings (e.g. '4-8-8', '4-0-8', '4-16-8')", () => {
    expect(parseBreathRatio("4-8-8")).toEqual({
      inhaleSec: 4,
      holdInSec: 8,
      exhaleSec: 8,
      holdOutSec: 0,
      cycleDurationSec: 20,
    });

    expect(parseBreathRatio("4-0-8")).toEqual({
      inhaleSec: 4,
      holdInSec: 0,
      exhaleSec: 8,
      holdOutSec: 0,
      cycleDurationSec: 12,
    });

    expect(parseBreathRatio(" 4-16-8 ")).toEqual({
      inhaleSec: 4,
      holdInSec: 16,
      exhaleSec: 8,
      holdOutSec: 0,
      cycleDurationSec: 28,
    });
  });

  it("parses 4-part breath_ratio strings (e.g. '4-4-4-4', '4-2-6-2')", () => {
    expect(parseBreathRatio("4-4-4-4")).toEqual({
      inhaleSec: 4,
      holdInSec: 4,
      exhaleSec: 4,
      holdOutSec: 4,
      cycleDurationSec: 16,
    });

    expect(parseBreathRatio("4-2-6-2")).toEqual({
      inhaleSec: 4,
      holdInSec: 2,
      exhaleSec: 6,
      holdOutSec: 2,
      cycleDurationSec: 14,
    });
  });

  it("returns null for null or undefined breath_ratio", () => {
    expect(parseBreathRatio(null)).toBeNull();
    expect(parseBreathRatio(undefined)).toBeNull();
  });

  it("throws descriptive errors on malformed breath_ratio strings or zero inhale/exhale", () => {
    const invalidRatios = [
      "",
      "   ",
      "abc",
      "4-8",
      "4-4-4-4-4",
      "0-4-8",
      "4-4-0",
      "0-0-0",
      "-4-4-8",
    ];

    for (const invalid of invalidRatios) {
      expect(() => parseBreathRatio(invalid)).toThrow();
    }
  });

  it("computes exact phases for 3-part ratio '4-8-8' across multiple cycles", () => {
    const pattern = parseBreathRatio("4-8-8")!;

    expect(getBreathPhaseAt(pattern, 0)).toMatchObject({
      phase: "inhale",
      phaseDurationSec: 4,
      phaseElapsedSec: 0,
      phaseRemainingSec: 4,
      phaseProgress: 0,
      cycleIndex: 0,
    });
    expect(getBreathPhaseAt(pattern, 3)).toMatchObject({
      phase: "inhale",
      phaseElapsedSec: 3,
      phaseRemainingSec: 1,
      cycleIndex: 0,
    });
    expect(getBreathPhaseAt(pattern, 4)).toMatchObject({
      phase: "hold_in",
      phaseDurationSec: 8,
      phaseElapsedSec: 0,
      phaseRemainingSec: 8,
      cycleIndex: 0,
    });
    expect(getBreathPhaseAt(pattern, 12)).toMatchObject({
      phase: "exhale",
      phaseDurationSec: 8,
      phaseElapsedSec: 0,
      phaseRemainingSec: 8,
      cycleIndex: 0,
    });
    expect(getBreathPhaseAt(pattern, 19)).toMatchObject({
      phase: "exhale",
      phaseElapsedSec: 7,
      phaseRemainingSec: 1,
      cycleIndex: 0,
    });
    // Second cycle wraps cleanly to inhale
    expect(getBreathPhaseAt(pattern, 20)).toMatchObject({
      phase: "inhale",
      phaseElapsedSec: 0,
      phaseRemainingSec: 4,
      cycleIndex: 1,
    });
  });

  it("skips 0-second hold phases cleanly in '4-0-8'", () => {
    const pattern = parseBreathRatio("4-0-8")!;
    const visitedPhases = new Set<string>();

    for (let sec = 0; sec < 24; sec++) {
      visitedPhases.add(getBreathPhaseAt(pattern, sec).phase);
    }

    expect(Array.from(visitedPhases).sort()).toEqual(["exhale", "inhale"]);
    expect(getBreathPhaseAt(pattern, 3).phase).toBe("inhale");
    expect(getBreathPhaseAt(pattern, 4).phase).toBe("exhale");
    expect(getBreathPhaseAt(pattern, 11).phase).toBe("exhale");
    expect(getBreathPhaseAt(pattern, 12)).toMatchObject({
      phase: "inhale",
      cycleIndex: 1,
    });
  });

  it("cycles through all 4 phases for Box-Breathing '4-4-4-4'", () => {
    const pattern = parseBreathRatio("4-4-4-4")!;

    expect(getBreathPhaseAt(pattern, 0).phase).toBe("inhale");
    expect(getBreathPhaseAt(pattern, 4).phase).toBe("hold_in");
    expect(getBreathPhaseAt(pattern, 8).phase).toBe("exhale");
    expect(getBreathPhaseAt(pattern, 12).phase).toBe("hold_out");
    expect(getBreathPhaseAt(pattern, 15)).toMatchObject({
      phase: "hold_out",
      phaseElapsedSec: 3,
      phaseRemainingSec: 1,
      cycleIndex: 0,
    });
    expect(getBreathPhaseAt(pattern, 16)).toMatchObject({
      phase: "inhale",
      phaseElapsedSec: 0,
      cycleIndex: 1,
    });
  });

  it("handles negative, fractional, and non-finite elapsedSeconds safely", () => {
    const pattern = parseBreathRatio("4-4-4-4")!;

    expect(getBreathPhaseAt(pattern, -5)).toMatchObject({
      phase: "inhale",
      phaseElapsedSec: 0,
      cycleIndex: 0,
    });
    expect(getBreathPhaseAt(pattern, Number.NaN)).toMatchObject({
      phase: "inhale",
      phaseElapsedSec: 0,
      cycleIndex: 0,
    });
    expect(getBreathPhaseAt(pattern, 2.5)).toMatchObject({
      phase: "inhale",
      phaseElapsedSec: 2.5,
      phaseRemainingSec: 1.5,
      phaseProgress: 0.625,
    });
  });

  it("formats BreathPattern back to DATA_CONTRACT-compliant breath_ratio strings", () => {
    expect(formatBreathRatio(createBreathPattern(4, 0, 8, 0))).toBe("4-0-8");
    expect(formatBreathRatio(createBreathPattern(4, 4, 4, 4))).toBe("4-4-4-4");
  });

  it("parses every non-null breath_ratio from the bundled yoga_knowledge_base.json", () => {
    const nonNullRatios = bundledKnowledgeBase.progressions
      .map((p) => p.breath_ratio)
      .filter((ratio): ratio is string => ratio !== null);

    expect(nonNullRatios.length).toBeGreaterThan(0);
    for (const ratio of nonNullRatios) {
      const parsed = parseBreathRatio(ratio);
      expect(parsed).not.toBeNull();
      expect(parsed!.inhaleSec).toBeGreaterThan(0);
      expect(parsed!.exhaleSec).toBeGreaterThan(0);
      expect(parsed!.cycleDurationSec).toBeGreaterThan(0);
    }
  });
});
