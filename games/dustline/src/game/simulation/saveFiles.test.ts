import { describe, expect, it } from "vitest";
import { createInitialSave } from "./state";
import { applyBlob, createSaveFiles, saveFileKey, toBlob } from "./saveFiles";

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

describe("saveFiles", () => {
  it("keeps an old single save as file 1", () => {
    const storage = memoryStorage();
    storage.setItem("dustline-brigade/save", JSON.stringify({ ...createInitialSave(), credits: 77 }));
    const files = createSaveFiles(storage);
    expect(files.active).toBe(1);
    expect(files.activeStore.load()?.credits).toBe(77);
  });

  it("starting over in another file leaves the first one alone", () => {
    const storage = memoryStorage();
    const files = createSaveFiles(storage);
    files.activeStore.write({ ...createInitialSave(), credits: 500 });
    files.setActive(2);
    expect(files.activeStore.load()).toBeNull();
    files.activeStore.loadOrCreate();
    files.activeStore.write({ ...createInitialSave(), credits: 5 });
    expect(files.file(1).load()?.credits).toBe(500);
    expect(files.file(2).load()?.credits).toBe(5);
    files.file(2).clear();
    expect(files.file(1).load()?.credits).toBe(500);
    expect(storage.getItem(saveFileKey(2))).toBeNull();
  });

  it("round-trips every file through the cloud blob", () => {
    const here = memoryStorage();
    const files = createSaveFiles(here);
    files.file(1).write({ ...createInitialSave(), credits: 1 });
    files.file(3).write({ ...createInitialSave(), credits: 3 });
    files.setActive(3);
    const blob = toBlob(files);

    const there = memoryStorage();
    const otherFiles = createSaveFiles(there);
    otherFiles.file(2).write({ ...createInitialSave(), credits: 2 });
    applyBlob(there, otherFiles, blob);
    expect(otherFiles.active).toBe(3);
    expect(otherFiles.all().map((entry) => entry.save?.credits ?? null)).toEqual([1, null, 3]);
  });

  it("reads a cloud save from before save files as file 1, and null as all empty", () => {
    const storage = memoryStorage();
    const files = createSaveFiles(storage);
    files.file(2).write(createInitialSave());
    applyBlob(storage, files, { ...createInitialSave(), credits: 42 });
    expect(files.all().map((entry) => entry.save?.credits ?? null)).toEqual([42, null, null]);
    applyBlob(storage, files, null);
    expect(toBlob(files)).toBeNull();
  });
});
