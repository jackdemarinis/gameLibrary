// Pétanque's cloud save: the career record (simulation/careerRecord.ts), synced to a
// JackGames account. Recorded once per finished match.

import { createCloudSave } from "./shared/cloudSave";
import { emptyRecord, parseRecord, recordMatch, recordStats, type FinishedMatch } from "./simulation/careerRecord";

const recordKey = "petanque.career.v1";

const cloud = createCloudSave({
  game: "petanque",
  collect: () => {
    const record = parseRecord(readRaw());
    return record ? { data: record, stats: recordStats(record) } : null;
  },
  apply: (data) => {
    try {
      if (data === null) window.localStorage.removeItem(recordKey);
      else window.localStorage.setItem(recordKey, JSON.stringify(data));
    } catch {
      // Storage refused: the record only lasts this visit.
    }
  },
  // The record only changes at the end of a match; a reset elsewhere needs no reload.
  onRemoteReset: () => undefined,
});

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(recordKey);
  } catch {
    return null;
  }
}

/** Start syncing in the background; the record isn't needed until a match ends. */
export function startCloudRecord(): void {
  void cloud.sync();
}

export function saveMatchToRecord(match: FinishedMatch): void {
  const before = parseRecord(readRaw()) ?? emptyRecord();
  const after = recordMatch(before, match);
  if (after === before) return;
  try {
    window.localStorage.setItem(recordKey, JSON.stringify(after));
  } catch {
    return;
  }
  cloud.changed();
}
