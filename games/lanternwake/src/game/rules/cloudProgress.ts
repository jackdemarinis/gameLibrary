// Lanternwake's cloud save: the checkpoint save plus the explored map, synced to a
// JackGames account. Settings (keys, volume) stay per browser on purpose.

import { createCloudSave, type CloudSave, type CloudStat } from "../../shared/cloudSave";
import { areas } from "../content/areas";
import { mainQuest } from "../content/mainQuest";
import { exploreKey, loadExplored } from "./exploration";
import { levelForXp, statsFor } from "./progression";
import { loadSave, saveKey, type SaveData } from "./saveData";
import { onSaveChanged } from "./saveEvents";

export function formatPlayTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function progressStats(save: SaveData): CloudStat[] {
  const level = levelForXp(save.xp).level;
  const flags = new Set(save.flags);
  return [
    { label: "Level", value: level },
    { label: "Hearts", value: statsFor(level, save.heartContainers).maxHearts },
    { label: "Missions", value: `${mainQuest.filter((step) => flags.has(step.flag)).length} / ${mainQuest.length}` },
    { label: "Last place", value: areas[save.areaId]?.name ?? save.areaId },
    { label: "Play time", value: formatPlayTime(save.playSeconds) },
  ];
}

export function createCloudProgress(storage: Storage = window.localStorage): CloudSave {
  const cloud = createCloudSave({
    game: "lanternwake",
    storage,
    collect: () => {
      const save = loadSave();
      return save ? { data: { save, explored: loadExplored() }, stats: progressStats(save) } : null;
    },
    apply: (data) => {
      const blob = data && typeof data === "object" ? (data as { save?: unknown; explored?: unknown }) : null;
      // Written raw: loadSave() and loadExplored() check whatever they read.
      if (blob?.save) storage.setItem(saveKey, JSON.stringify(blob.save));
      else storage.removeItem(saveKey);
      if (blob?.explored && typeof blob.explored === "object") storage.setItem(exploreKey, JSON.stringify(blob.explored));
      else storage.removeItem(exploreKey);
    },
  });
  onSaveChanged(() => cloud.changed());
  return cloud;
}
