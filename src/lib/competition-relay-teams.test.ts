import { describe, expect, it } from "vitest";
import { formatRelaySeconds, readRelayLegs } from "./competition-relay-teams";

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
