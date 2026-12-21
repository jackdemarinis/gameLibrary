import { beforeEach, describe, expect, it } from "vitest";
import { applyFiles, collectFiles } from "./cloudProgress";
import { clearExplored, loadExplored, writeExplored } from "./exploration";
import { clearSave, loadSave, loadSaveFile, newSave, writeSave } from "./saveData";
import { activeFile, setActiveFile } from "./saveFiles";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
}

let storage: Storage;

beforeEach(() => {
  storage = memoryStorage();
  Object.assign(globalThis, { window: { localStorage: storage } });
});

describe("save files", () => {
  it("an old save is file 1", () => {
    storage.setItem("lanternwake3d.save.v1", JSON.stringify({ ...newSave(), xp: 90 }));
    expect(activeFile()).toBe(1);
    expect(loadSave()?.xp).toBe(90);
  });

  it("a new journey in file 2 leaves file 1 alone", () => {
    writeSave({ ...newSave(), xp: 500 });
    writeExplored({ wickmoor: "AAAA" });
    setActiveFile(2);
    expect(loadSave()).toBeNull();
    expect(loadExplored()).toEqual({});
    writeSave({ ...newSave(), xp: 3 });
    clearSave(2);
    clearExplored(2);
    expect(loadSaveFile(1)?.xp).toBe(500);
    expect(loadExplored(1)).toEqual({ wickmoor: "AAAA" });
  });

  it("the cloud blob carries every file and the active one", () => {
    writeSave({ ...newSave(), xp: 1 });
    setActiveFile(3);
    writeSave({ ...newSave(), xp: 3 });
    const collected = collectFiles()!;
    expect(collected.stats[0]).toEqual({ label: "Save file", value: "File 3" });
    expect(collected.stats[1]).toEqual({ label: "Files in use", value: "2 / 3" });

    storage = memoryStorage();
    Object.assign(globalThis, { window: { localStorage: storage } });
    applyFiles(storage, collected.data);
    expect(activeFile()).toBe(3);
    expect([1, 2, 3].map((file) => loadSaveFile(file as 1 | 2 | 3)?.xp ?? null)).toEqual([1, null, 3]);
  });

  it("reads the cloud format from before save files as file 1", () => {
    setActiveFile(2);
    writeSave(newSave());
    applyFiles(storage, { save: { ...newSave(), xp: 42 }, explored: { wickmoor: "BB" } });
    expect(activeFile()).toBe(1);
    expect(loadSave()?.xp).toBe(42);
    expect(loadSaveFile(2)).toBeNull();
    expect(loadExplored()).toEqual({ wickmoor: "BB" });
    applyFiles(storage, null);
    expect(collectFiles()).toBeNull();
  });
});
