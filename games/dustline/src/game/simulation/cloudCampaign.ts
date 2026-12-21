// Dustline's cloud save: all three save files (see saveFiles.ts), synced to a JackGames
// account. Settings (volume, key bindings) stay per browser on purpose.

import { createCloudSave, type CloudSave, type CloudStat } from "../../shared/cloudSave";
import { battleLevelOrder } from "../content/levelCatalog";
import { weaponOrder } from "../content/weaponCatalog";
import { applyBlob, createSaveFiles, saveFileCount, toBlob, type SaveFiles } from "./saveFiles";
import type { SaveStore } from "./saveStore";
import { difficultyDefinitions, type SaveData } from "./state";

export function campaignStats(save: SaveData): CloudStat[] {
  const difficulty = difficultyDefinitions.find((entry) => entry.key === save.difficulty);
  return [
    { label: "Levels cleared", value: `${save.completedLevelIds.length} / ${battleLevelOrder.length}` },
    { label: "Total score", value: save.totalScore },
    { label: "Credits", value: save.credits },
    { label: "Cannons", value: `${save.unlockedWeapons.length} / ${weaponOrder.length}` },
    { label: "Difficulty", value: difficulty?.label ?? save.difficulty },
  ];
}

/** The account page shows the active file's campaign, and how many files are in use. */
export function saveFilesStats(files: SaveFiles): CloudStat[] {
  const used = files.all().filter((entry) => entry.save !== null).length;
  const active = files.file(files.active).load();
  const fileStats: CloudStat[] = [
    { label: "Save file", value: `File ${files.active}` },
    { label: "Files in use", value: `${used} / ${saveFileCount}` },
  ];
  return active ? [...fileStats, ...campaignStats(active)] : fileStats;
}

/** Save files whose writes also go to the cloud, plus the cloud client itself. */
export function createCloudCampaign(storage: Storage): { saveFiles: SaveFiles; saveStore: SaveStore; cloud: CloudSave } {
  const files = createSaveFiles(storage);
  const cloud = createCloudSave({
    game: "dustline",
    storage,
    collect: () => {
      const blob = toBlob(files);
      return blob ? { data: blob, stats: saveFilesStats(files) } : null;
    },
    apply: (data) => applyBlob(storage, files, data),
  });

  const saveFiles: SaveFiles = {
    get active() {
      return files.active;
    },
    setActive(file) {
      if (file === files.active) return;
      files.setActive(file);
      cloud.changed();
    },
    file: (file) => synced(files.file(file)),
    all: () => files.all(),
    activeStore: synced(files.activeStore),
  };

  // Every write or clear of any file tells the cloud.
  function synced(store: SaveStore): SaveStore {
    return {
      get key() {
        return store.key;
      },
      load: () => store.load(),
      loadOrCreate() {
        const hadSave = storage.getItem(store.key) !== null;
        const save = store.loadOrCreate();
        if (!hadSave) cloud.changed();
        return save;
      },
      write(data) {
        store.write(data);
        cloud.changed();
      },
      clear() {
        store.clear();
        cloud.changed();
      },
    };
  }

  return { saveFiles, saveStore: saveFiles.activeStore, cloud };
}
