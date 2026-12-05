import { describe, expect, it } from "vitest";
import { SKY, skyPhase } from "./sky";

describe("skyPhase", () => {
  it("follows the hour of the day like the landing's sky", () => {
    const cases: [number, string][] = [
      [0, "night"], [4, "night"], [5, "morning"], [10, "morning"], [11, "day"], [16, "day"],
      [17, "evening"], [20, "evening"], [21, "night"], [23, "night"],
    ];
    for (const [hour, phase] of cases) expect(skyPhase(hour)).toBe(phase);
  });

  it("uses the landing's colours", () => {
    expect(SKY.morning).toEqual({ top: "#FFB0C8", bottom: "#FFDCA3" });
    expect(SKY.day).toEqual({ top: "#6DB2FF", bottom: "#DDF0FF" });
    expect(SKY.evening).toEqual({ top: "#FF6F9A", bottom: "#FFB877" });
    expect(SKY.night).toEqual({ top: "#0A0726", bottom: "#2A1660" });
  });
});
