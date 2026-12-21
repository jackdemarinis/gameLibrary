// The player's Pétanque record on this browser: matches, wins and points. It is the
// game's "save" for a JackGames account, so it follows the player and can be reset.

export interface CareerRecord {
  version: 1;
  matches: number;
  wins: number;
  losses: number;
  /** Two humans on one PC, on opposite teams: played, but nobody here won or lost. */
  sharedMatches: number;
  onlineMatches: number;
  pointsFor: number;
  pointsAgainst: number;
}

export interface FinishedMatch {
  /** Teams with at least one player on this browser (not CPU, not a remote player). */
  myTeams: number[];
  winner: number;
  scores: [number, number];
  online: boolean;
}

export function emptyRecord(): CareerRecord {
  return { version: 1, matches: 0, wins: 0, losses: 0, sharedMatches: 0, onlineMatches: 0, pointsFor: 0, pointsAgainst: 0 };
}

/** The record after one more match, or the same record if nobody here played. */
export function recordMatch(record: CareerRecord, match: FinishedMatch): CareerRecord {
  const teams = [...new Set(match.myTeams)];
  if (teams.length === 0) return record;
  const next = { ...record, matches: record.matches + 1, onlineMatches: record.onlineMatches + (match.online ? 1 : 0) };
  if (teams.length > 1) return { ...next, sharedMatches: next.sharedMatches + 1 };
  const mine = teams[0];
  const won = match.winner === mine;
  return {
    ...next,
    wins: next.wins + (won ? 1 : 0),
    losses: next.losses + (won ? 0 : 1),
    pointsFor: next.pointsFor + match.scores[mine],
    pointsAgainst: next.pointsAgainst + match.scores[1 - mine],
  };
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function parseRecord(raw: string | null): CareerRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<CareerRecord>;
    if (!value || typeof value !== "object" || value.version !== 1) return null;
    return {
      version: 1,
      matches: count(value.matches),
      wins: count(value.wins),
      losses: count(value.losses),
      sharedMatches: count(value.sharedMatches),
      onlineMatches: count(value.onlineMatches),
      pointsFor: count(value.pointsFor),
      pointsAgainst: count(value.pointsAgainst),
    };
  } catch {
    return null;
  }
}

export function recordStats(record: CareerRecord): { label: string; value: string | number }[] {
  const decided = record.wins + record.losses;
  return [
    { label: "Matches", value: record.matches },
    { label: "Wins", value: record.wins },
    { label: "Losses", value: record.losses },
    { label: "Win rate", value: decided > 0 ? `${Math.round((record.wins / decided) * 100)}%` : "–" },
    { label: "Online matches", value: record.onlineMatches },
    { label: "Points scored", value: record.pointsFor },
  ];
}
