import { describe, expect, it, vi } from "vitest";
import { saveCompetitionOrder } from "./competition-order";

function client(result: unknown) {
  const rpc = vi.fn(async () => { if (result instanceof Error) throw result; return result; });
  return { client: { rpc } as unknown as Parameters<typeof saveCompetitionOrder>[0], rpc };
}

describe("saveCompetitionOrder", () => {
  it.each([
    ["competitions", "reorder_competitions", { ids_in: ["b", "a"] }],
    ["competition_events", "reorder_competition_events", { names_in: ["b", "a"] }],
  ] as const)("saves the whole %s order in one call", async (table, fn, args) => {
    const mock = client({ data: 2, error: null });
    expect(await saveCompetitionOrder(mock.client, table, ["b", "a"])).toBe(true);
    expect(mock.rpc).toHaveBeenCalledWith(fn, args);
  });

  it("fails when the database rejects or did not change every row", async () => {
    expect(await saveCompetitionOrder(client({ data: null, error: { code: "40001" } }).client, "competitions", ["a"])).toBe(false);
    expect(await saveCompetitionOrder(client({ data: 0, error: null }).client, "competitions", ["a"])).toBe(false);
  });

  it("fails without resending when the result is unknown", async () => {
    const mock = client(new Error("lost"));
    expect(await saveCompetitionOrder(mock.client, "competition_events", ["a"])).toBe(false);
    expect(mock.rpc).toHaveBeenCalledOnce();
  });

  it("rejects duplicate or empty keys before writing", async () => {
    const mock = client({ data: 1, error: null });
    expect(await saveCompetitionOrder(mock.client, "competitions", ["a", "a"])).toBe(false);
    expect(await saveCompetitionOrder(mock.client, "competitions", [])).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
