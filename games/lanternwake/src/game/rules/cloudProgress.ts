// Lanternwake's cloud save: every save file's checkpoint save and explored map, plus
// which file is active, synced to a JackGames account. Settings (keys, volume) stay
// per browser on purpose.

import { createCloudSave, type CloudSave, type CloudStat } from "../../shared/cloudSave";
import { areas } from "../content/areas";
import { mainQuest } from "../content/mainQuest";
import { loadExplored } from "./exploration";
import { levelForXp, statsFor } from "./progression";
import { loadSaveFile, type SaveData } from "./saveData";
import { onSaveChanged } from "./saveEvents";
import { activeFile, activeFileKey, exploreKeyFor, isSaveFileNumber, saveFileNumbers, saveKeyFor } from "./saveFiles";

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

interface FileBlob {
  save?: unknown;
  explored?: unknown;
}

interface FilesBlob {
  files: Record<string, FileBlob>;
  active: number;
}

export function collectFiles(): { data: FilesBlob; stats: CloudStat[] } | null {
  const files: Record<string, FileBlob> = {};
  for (const file of saveFileNumbers) {
    const save = loadSaveFile(file);
    if (save) files[String(file)] = { save, explored: loadExplored(file) };
  }
  const used = Object.keys(files).length;
  if (used === 0) return null;
  const active = activeFile();
  const activeSave = loadSaveFile(active);
  const stats: CloudStat[] = [
    { label: "Save file", value: `File ${active}` },
    { label: "Files in use", value: `${used} / ${saveFileNumbers.length}` },
    ...(activeSave ? progressStats(activeSave) : []),
  ];
  return { data: { files, active }, stats };
}

/** Write a cloud blob into the files. Accepts the one-save format from before save files. */
export function applyFiles(storage: Storage, data: unknown): void {
  const blob = data && typeof data === "object" ? (data as Partial<FilesBlob> & FileBlob) : null;
  const isFilesBlob = !!blob && typeof blob.files === "object" && blob.files !== null;
  for (const file of saveFileNumbers) {
    const entry: FileBlob | null = isFilesBlob ? (blob!.files![String(file)] ?? null) : file === 1 ? blob : null;
    // Written raw: loadSave() and loadExplored() check whatever they read.
    if (entry?.save && typeof entry.save === "object") storage.setItem(saveKeyFor(file), JSON.stringify(entry.save));
    else storage.removeItem(saveKeyFor(file));
    if (entry?.explored && typeof entry.explored === "object") storage.setItem(exploreKeyFor(file), JSON.stringify(entry.explored));
    else storage.removeItem(exploreKeyFor(file));
  }
  // Set directly: applying the server's copy must not count as a new local change.
  storage.setItem(activeFileKey, String(isFilesBlob && isSaveFileNumber(blob!.active) ? blob!.active : 1));
}

export function createCloudProgress(storage: Storage = window.localStorage): CloudSave {
  const cloud = createCloudSave({
    game: "lanternwake",
    storage,
    collect: collectFiles,
    apply: (data) => applyFiles(storage, data),
  });
  onSaveChanged(() => cloud.changed());
  return cloud;
}
