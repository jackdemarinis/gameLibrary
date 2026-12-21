// Three save files. Each holds its own checkpoint save and explored map; one is active
// and the game reads and writes only that one. File 1 keeps the original keys, so a
// save from before save files is simply file 1.

import { notifySaveChanged } from "./saveEvents";

export const saveFileNumbers = [1, 2, 3] as const;
export type SaveFileNumber = (typeof saveFileNumbers)[number];

const baseSaveKey = "lanternwake3d.save.v1";
const baseExploreKey = "lanternwake3d.map.v1";
export const activeFileKey = "lanternwake3d.activeFile";

export function isSaveFileNumber(value: unknown): value is SaveFileNumber {
  return value === 1 || value === 2 || value === 3;
}

export function saveKeyFor(file: SaveFileNumber): string {
  return file === 1 ? baseSaveKey : `${baseSaveKey}.${file}`;
}

export function exploreKeyFor(file: SaveFileNumber): string {
  return file === 1 ? baseExploreKey : `${baseExploreKey}.${file}`;
}

export function activeFile(): SaveFileNumber {
  try {
    const value = Number(window.localStorage.getItem(activeFileKey));
    return isSaveFileNumber(value) ? value : 1;
  } catch {
    return 1;
  }
}

export function setActiveFile(file: SaveFileNumber): void {
  try {
    if (activeFile() === file) return;
    window.localStorage.setItem(activeFileKey, String(file));
    // Which file is active syncs too, so another browser opens the same one.
    notifySaveChanged();
  } catch {
    // Storage refused: stays on this file for the visit only.
  }
}
