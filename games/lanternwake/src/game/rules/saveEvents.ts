// One hook for "the save on disk changed", so the cloud sync hears about every write
// (checkpoint saves and the explored map) without the save modules knowing about it.

const listeners = new Set<() => void>();

export function onSaveChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifySaveChanged(): void {
  for (const listener of listeners) listener();
}
