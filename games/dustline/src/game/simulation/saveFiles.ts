// Three save files. Each is a full campaign in its own localStorage key; one is active
// and the game reads and writes only that one, so starting over in another file never
// touches the others. File 1 keeps the original key, so an old save is simply file 1.

import { createSaveStore, defaultSaveKey, type SaveStore } from "./saveStore";
import type { SaveData } from "./state";

export const saveFileCount = 3;
export const saveFileNumbers = [1, 2, 3] as const;
export type SaveFileNumber = (typeof saveFileNumbers)[number];

const activeFileKey = "dustline-brigade/activeFile";

export function saveFileKey(file: SaveFileNumber): string {
  return file === 1 ? defaultSaveKey : `${defaultSaveKey}.${file}`;
}

export function isSaveFileNumber(value: unknown): value is SaveFileNumber {
  return value === 1 || value === 2 || value === 3;
}

export interface SaveFiles {
  readonly active: SaveFileNumber;
  setActive(file: SaveFileNumber): void;
  /** One file's own store. */
  file(file: SaveFileNumber): SaveStore;
  /** Every file's save (null where empty), in file order. */
  all(): { file: SaveFileNumber; save: SaveData | null }[];
  /** A store that always means "the active file". */
  readonly activeStore: SaveStore;
}

export function createSaveFiles(storage: Storage): SaveFiles {
  const stores = new Map(saveFileNumbers.map((file) => [file, createSaveStore(storage, saveFileKey(file))]));
  const storeFor = (file: SaveFileNumber): SaveStore => stores.get(file)!;

  function readActive(): SaveFileNumber {
    try {
      const value = Number(storage.getItem(activeFileKey));
      return isSaveFileNumber(value) ? value : 1;
    } catch {
      return 1;
    }
  }

  const files: SaveFiles = {
    get active() {
      return readActive();
    },
    setActive(file) {
      try {
        storage.setItem(activeFileKey, String(file));
      } catch {
        // Storage refused: stays on this file for the visit only.
      }
    },
    file: storeFor,
    all: () => saveFileNumbers.map((file) => ({ file, save: storeFor(file).load() })),
    activeStore: {
      get key() {
        return storeFor(readActive()).key;
      },
      load: () => storeFor(readActive()).load(),
      loadOrCreate: () => storeFor(readActive()).loadOrCreate(),
      write: (data) => storeFor(readActive()).write(data),
      clear: () => storeFor(readActive()).clear(),
    },
  };
  return files;
}

/** What goes to the cloud: every file plus which one is active. */
export interface SaveFilesBlob {
  files: Partial<Record<`${SaveFileNumber}`, unknown>>;
  active: SaveFileNumber;
}

export function toBlob(files: SaveFiles): SaveFilesBlob | null {
  const entries = files.all().filter((entry) => entry.save !== null);
  if (entries.length === 0) return null;
  return { files: Object.fromEntries(entries.map((entry) => [String(entry.file), entry.save])), active: files.active };
}

/** Write a cloud blob into the files. Accepts the single-save format from before save files. */
export function applyBlob(storage: Storage, files: SaveFiles, data: unknown): void {
  const blob = data && typeof data === "object" ? (data as Partial<SaveFilesBlob>) : null;
  const isFilesBlob = !!blob && typeof blob.files === "object" && blob.files !== null;
  for (const file of saveFileNumbers) {
    const value = isFilesBlob ? (blob!.files as Record<string, unknown>)[String(file)] : file === 1 ? data : null;
    // Written raw: each store normalizes what it loads.
    if (value && typeof value === "object") storage.setItem(saveFileKey(file), JSON.stringify(value));
    else files.file(file).clear();
  }
  files.setActive(isFilesBlob && isSaveFileNumber(blob!.active) ? blob!.active : 1);
}
