// Dustline's cloud save: the campaign save store, synced to a JackGames account.
// Settings (volume, key bindings) stay per browser on purpose.

import { createCloudSave, type CloudSave, type CloudStat } from "../../shared/cloudSave";
import { battleLevelOrder } from "../content/levelCatalog";
import { weaponOrder } from "../content/weaponCatalog";
import { createSaveStore, type SaveStore } from "./saveStore";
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

/** A save store whose writes also go to the cloud, plus the cloud client itself. */
export function createCloudCampaign(storage: Storage): { saveStore: SaveStore; cloud: CloudSave } {
  const local = createSaveStore(storage);
  const cloud = createCloudSave({
    game: "dustline",
    storage,
    collect: () => {
      const save = local.load();
      return save ? { data: save, stats: campaignStats(save) } : null;
    },
    apply: (data) => {
      if (data === null || typeof data !== "object") {
        local.clear();
      } else {
        // Written raw: load() normalizes it like any save from storage.
        storage.setItem(local.key, JSON.stringify(data));
      }
    },
  });

  const saveStore: SaveStore = {
    key: local.key,
    load: () => local.load(),
    loadOrCreate() {
      const hadSave = storage.getItem(local.key) !== null;
      const save = local.loadOrCreate();
      if (!hadSave) cloud.changed();
      return save;
    },
    write(data) {
      local.write(data);
      cloud.changed();
    },
    clear() {
      local.clear();
      cloud.changed();
    },
  };
  return { saveStore, cloud };
}
