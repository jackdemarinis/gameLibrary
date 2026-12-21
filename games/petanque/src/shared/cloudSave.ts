// Cloud save for a JackGames account. The game keeps saving to localStorage as before;
// this copies that save to the server when someone is signed in, and pulls the server's
// copy at start-up so progress follows the player between browsers.
//
// Each game has its own copy of this file (games share no code); copies may diverge.
//
// How it stays correct:
// - Sync runs before the game reads its save, with a short timeout. Offline or signed
//   out, the game just plays from localStorage.
// - A small record in localStorage remembers which account and server revision the
//   local save belongs to, and whether it has changes the server hasn't seen.
// - A reset (in game or on the account page) is a server revision with no data, so
//   every device clears its copy instead of re-uploading the old progress.

export interface CloudStat {
  label: string;
  value: string | number;
}

export interface CloudSnapshot {
  data: unknown;
  stats: CloudStat[];
}

export interface CloudSaveOptions {
  game: string;
  /** The current local save and its account-page stats, or null if there is no progress. */
  collect(): CloudSnapshot | null;
  /** Replace the local save with the server's (null: clear it). Runs before the game reads it. */
  apply(data: unknown): void;
  /** Progress was reset from another device while this page was open. Default: reload. */
  onRemoteReset?(): void;
  apiRoot?: string;
  storage?: Storage;
  fetchImpl?: typeof fetch;
  bootTimeoutMs?: number;
  pushDelayMs?: number;
}

export interface SyncMeta {
  userId: number | null;
  revision: number;
  dirty: boolean;
  /** When the local save last changed (ISO), compared with the server's updatedAt. */
  changedAt: string | null;
}

export interface ServerSave {
  revision: number;
  updatedAt: string | null;
  data: unknown;
}

export type BootAction = "useServer" | "push" | "keepLocal";

/** What to do at start-up, given the local record, who is signed in and the server's save. */
export function decideBoot(meta: SyncMeta, userId: number, server: ServerSave, hasLocal: boolean): BootAction {
  const localIsNewer = meta.dirty && isLater(meta.changedAt, server.updatedAt);

  if (meta.userId !== userId) {
    if (meta.userId !== null) {
      // The local save is another account's: this account's own progress replaces it.
      return "useServer";
    }
    // Progress from before signing in (or from before accounts existed).
    if (hasLocal && (server.data === null || localIsNewer)) return "push";
    return server.data === null && server.revision === 0 ? "keepLocal" : "useServer";
  }

  if (meta.dirty) {
    if (server.revision === meta.revision) return "push";
    return localIsNewer ? "push" : "useServer";
  }
  return server.revision === meta.revision ? "keepLocal" : "useServer";
}

function isLater(first: string | null, second: string | null): boolean {
  if (!first) return false;
  if (!second) return true;
  return Date.parse(first) > Date.parse(second);
}

export interface CloudSave {
  /** Pull or push as needed. Resolves once the local save is ready to read. */
  sync(): Promise<void>;
  /** Call after every local save write (or clear). Uploads shortly after. */
  changed(): void;
  /** Wipe this game's progress here and on the server. The caller clears its own local data. */
  reset(): Promise<void>;
  /** The signed-in username, once sync() has resolved (null if signed out or offline). */
  readonly username: string | null;
}

export function createCloudSave(options: CloudSaveOptions): CloudSave {
  const storage = options.storage ?? window.localStorage;
  const fetchImpl = options.fetchImpl ?? window.fetch.bind(window);
  const apiRoot = options.apiRoot ?? "/api";
  const saveUrl = `${apiRoot}/saves/${options.game}`;
  const metaKey = `jackGames.cloud.${options.game}`;
  const onRemoteReset = options.onRemoteReset ?? (() => window.location.reload());

  let userId: number | null = null;
  let username: string | null = null;
  let localVersion = 0;
  let pushTimer: ReturnType<typeof setTimeout> | null = null;
  let pushing: Promise<void> | null = null;

  function readMeta(): SyncMeta {
    try {
      const value = JSON.parse(storage.getItem(metaKey) ?? "null") as Partial<SyncMeta> | null;
      if (value && typeof value === "object") {
        return {
          userId: typeof value.userId === "number" ? value.userId : null,
          revision: typeof value.revision === "number" ? value.revision : 0,
          dirty: value.dirty === true,
          changedAt: typeof value.changedAt === "string" ? value.changedAt : null,
        };
      }
    } catch {
      // A broken record is treated like none.
    }
    return { userId: null, revision: 0, dirty: false, changedAt: null };
  }

  function writeMeta(meta: SyncMeta): void {
    try {
      storage.setItem(metaKey, JSON.stringify(meta));
    } catch {
      // Storage refused (private window): sync still works for this visit.
    }
  }

  async function request(url: string, init: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, {
        credentials: "same-origin",
        ...init,
        headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  function useServer(server: ServerSave): void {
    options.apply(server.data ?? null);
    writeMeta({ userId, revision: server.revision, dirty: false, changedAt: null });
  }

  async function push(force: boolean): Promise<void> {
    if (userId === null) return;
    const meta = readMeta();
    const version = localVersion;
    const snapshot = options.collect();
    const body = JSON.stringify({
      data: snapshot?.data ?? null,
      stats: snapshot?.stats ?? null,
      baseRevision: meta.revision,
      force,
    });
    const response = await request(saveUrl, { method: "PUT", body });
    if (response.status === 401) {
      userId = null; // signed out elsewhere: stay dirty, sync on the next start
      return;
    }
    if (response.status === 409) {
      const { conflict } = (await response.json()) as { conflict: ServerSave };
      if (conflict.data === null) {
        // Reset from the account page or another device: that wins over this old run.
        useServer(conflict);
        onRemoteReset();
        return;
      }
      // Another device saved in between, but this one is being played right now.
      writeMeta({ ...readMeta(), revision: conflict.revision });
      await push(true);
      return;
    }
    if (!response.ok) throw new Error(`Cloud save failed (${response.status})`);
    const saved = (await response.json()) as ServerSave;
    const latest = readMeta();
    const caughtUp = version === localVersion;
    writeMeta({ userId, revision: saved.revision, dirty: caughtUp ? false : latest.dirty, changedAt: latest.changedAt });
  }

  function pushSoon(): void {
    if (userId === null) return;
    if (pushTimer !== null) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      if (pushing) {
        void pushing.then(pushSoon);
        return;
      }
      pushing = push(false)
        .catch((error: unknown) => console.warn("Cloud save will retry later.", error))
        .finally(() => {
          pushing = null;
        });
    }, options.pushDelayMs ?? 1500);
  }

  // Leaving the page: send what's pending. keepalive lets the request outlive the page.
  function flushOnExit(): void {
    if (userId === null || pushTimer === null) return;
    clearTimeout(pushTimer);
    pushTimer = null;
    const snapshot = options.collect();
    const body = JSON.stringify({ data: snapshot?.data ?? null, stats: snapshot?.stats ?? null, baseRevision: readMeta().revision });
    if (body.length > 60000) return; // over the keepalive limit; the next start syncs it
    void fetchImpl(saveUrl, {
      method: "PUT",
      body,
      keepalive: true,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    }).catch(() => undefined);
  }

  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", flushOnExit);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushOnExit();
    });
  }

  return {
    get username() {
      return username;
    },

    async sync() {
      try {
        const timeoutMs = options.bootTimeoutMs ?? 3000;
        const [meResponse, saveResponse] = await Promise.all([
          request(`${apiRoot}/account/me`, {}, timeoutMs),
          request(saveUrl, {}, timeoutMs),
        ]);
        if (!meResponse.ok) return;
        const me = ((await meResponse.json()) as { user: { id: number; username: string } | null }).user;
        if (!me || !saveResponse.ok) return; // signed out: play locally
        userId = me.id;
        username = me.username;
        const server = (await saveResponse.json()) as ServerSave;
        const meta = readMeta();
        const action = decideBoot(meta, me.id, server, options.collect() !== null);
        if (action === "useServer") {
          useServer(server);
        } else if (action === "push") {
          writeMeta({ ...meta, userId: me.id, revision: server.revision, dirty: true });
          await push(true);
        } else {
          writeMeta({ ...meta, userId: me.id, revision: server.revision });
        }
      } catch (error) {
        // Offline, slow or the server is down: the local save is still good.
        console.info("Cloud save unavailable; playing from this browser's save.", error);
      }
    },

    changed() {
      localVersion += 1;
      writeMeta({ ...readMeta(), dirty: true, changedAt: new Date().toISOString() });
      pushSoon();
    },

    async reset() {
      if (pushTimer !== null) clearTimeout(pushTimer);
      pushTimer = null;
      localVersion += 1;
      if (userId === null) {
        // Signed out: the reset is local, and uploads as "no progress" if this account syncs later.
        writeMeta({ ...readMeta(), dirty: true, changedAt: new Date().toISOString() });
        return;
      }
      try {
        const response = await request(saveUrl, { method: "DELETE" });
        if (response.ok) {
          const saved = (await response.json()) as ServerSave;
          writeMeta({ userId, revision: saved.revision, dirty: false, changedAt: null });
          return;
        }
      } catch {
        // Fall through: marked dirty, the empty save uploads later.
      }
      writeMeta({ ...readMeta(), dirty: true, changedAt: new Date().toISOString() });
    },
  };
}
