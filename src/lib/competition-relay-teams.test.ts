import { describe, expect, it } from "vitest";
import { formatRelaySeconds, normalizeRunnerName, readRelayLegs } from "./competition-relay-teams";

describe("formatRelaySeconds", () => {
  it("formats leg and total times", () => {
    expect(formatRelaySeconds(1421)).toBe("23:41");
    expect(formatRelaySeconds(8735)).toBe("2:25:35");
    expect(formatRelaySeconds(3617)).toBe("1:00:17");
    expect(formatRelaySeconds(null)).toBe("—");
  });
});

describe("readRelayLegs", () => {
  it("sorts legs and drops malformed items", () => {
    expect(readRelayLegs([
      { leg: 2, runner: "B", split_s: 3098, split_rank: 19, leg_s: 1677, leg_rank: 21 },
      "x",
      { runner: "no leg" },
      { leg: 1, runner: "A", split_s: 1421, split_rank: 16, leg_s: 1421, leg_rank: 16 },
    ]).map((l) => [l.leg, l.runner])).toEqual([[1, "A"], [2, "B"]]);
    expect(readRelayLegs(null)).toEqual([]);
  });
});

describe("normalizeRunnerName", () => {
  it("trims and limits the name", () => {
    expect(normalizeRunnerName("  山田　太郎 ")).toBe("山田 太郎");
    expect(normalizeRunnerName("   ")).toBeNull();
    expect(normalizeRunnerName("あ".repeat(31))).toBeNull();
  });
  it("keeps the official name when present", () => {
    expect(readRelayLegs([{ leg: 1, runner: "代走", official_runner: "記録名" }])[0].official_runner).toBe("記録名");
  });
});
