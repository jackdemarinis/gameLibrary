import { describe, expect, it } from "vitest";
import { emptyRecord, parseRecord, recordMatch, recordStats } from "./careerRecord";

describe("careerRecord", () => {
  it("counts a win and a loss for a single local side", () => {
    let record = recordMatch(emptyRecord(), { myTeams: [0, 0], winner: 0, scores: [13, 7], online: false });
    record = recordMatch(record, { myTeams: [1], winner: 0, scores: [13, 4], online: true });
    expect(record).toMatchObject({ matches: 2, wins: 1, losses: 1, onlineMatches: 1, pointsFor: 17, pointsAgainst: 20 });
    expect(recordStats(record).find((item) => item.label === "Win rate")?.value).toBe("50%");
  });

  it("counts a two-humans-one-PC match as played only", () => {
    const record = recordMatch(emptyRecord(), { myTeams: [0, 1], winner: 1, scores: [3, 7], online: false });
    expect(record).toMatchObject({ matches: 1, wins: 0, losses: 0, sharedMatches: 1 });
  });

  it("ignores matches nobody here played (CPU only, spectating)", () => {
    const record = emptyRecord();
    expect(recordMatch(record, { myTeams: [], winner: 0, scores: [13, 0], online: false })).toBe(record);
  });

  it("parses defensively", () => {
    expect(parseRecord(null)).toBeNull();
    expect(parseRecord("{bad")).toBeNull();
    expect(parseRecord(JSON.stringify({ version: 2 }))).toBeNull();
    expect(parseRecord(JSON.stringify({ version: 1, wins: -3, matches: "x" }))).toMatchObject({ wins: 0, matches: 0 });
  });
});
