import { describe, expect, it } from "vitest";
import { createCloudSave, decideBoot, type SyncMeta } from "./cloudSave";

const fresh: SyncMeta = { userId: null, revision: 0, dirty: false, changedAt: null };
const none = { revision: 0, updatedAt: null, data: null };
const saved = { revision: 4, updatedAt: "2026-12-01T10:00:00Z", data: { level: 3 } };

describe("decideBoot", () => {
  it("uploads progress made before signing in when the account has none", () => {
    expect(decideBoot(fresh, 7, none, true)).toBe("push");
  });

  it("takes the account's progress over an older anonymous save", () => {
    expect(decideBoot(fresh, 7, saved, true)).toBe("useServer");
    expect(decideBoot(fresh, 7, saved, false)).toBe("useServer");
  });

  it("keeps anonymous progress that is newer than the account's", () => {
    const newer = { ...fresh, dirty: true, changedAt: "2026-12-02T10:00:00Z" };
    expect(decideBoot(newer, 7, saved, true)).toBe("push");
  });

  it("replaces another account's local save", () => {
    const other = { userId: 3, revision: 9, dirty: true, changedAt: "2026-12-09T10:00:00Z" };
    expect(decideBoot(other, 7, saved, true)).toBe("useServer");
    expect(decideBoot(other, 7, none, true)).toBe("useServer");
  });

  it("pulls when the server moved on and nothing changed here", () => {
    expect(decideBoot({ userId: 7, revision: 2, dirty: false, changedAt: null }, 7, saved, true)).toBe("useServer");
  });

  it("clears local progress after a reset elsewhere", () => {
    const reset = { revision: 5, updatedAt: "2026-12-03T10:00:00Z", data: null };
    expect(decideBoot({ userId: 7, revision: 4, dirty: false, changedAt: null }, 7, reset, true)).toBe("useServer");
  });

  it("pushes offline changes when the server hasn't moved", () => {
    const meta = { userId: 7, revision: 4, dirty: true, changedAt: "2026-11-01T00:00:00Z" };
    expect(decideBoot(meta, 7, saved, true)).toBe("push");
  });

  it("settles a two-device conflict by the newer change", () => {
    const older = { userId: 7, revision: 2, dirty: true, changedAt: "2026-11-30T10:00:00Z" };
    const newer = { userId: 7, revision: 2, dirty: true, changedAt: "2026-12-01T11:00:00Z" };
    expect(decideBoot(older, 7, saved, true)).toBe("useServer");
    expect(decideBoot(newer, 7, saved, true)).toBe("push");
  });

  it("does nothing when already in step", () => {
    expect(decideBoot({ userId: 7, revision: 4, dirty: false, changedAt: null }, 7, saved, true)).toBe("keepLocal");
  });
});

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

/** A tiny in-memory stand-in for the saves API, for one signed-in player. */
function fakeServer(signedIn = true) {
  const state = { revision: 0, data: null as unknown, updatedAt: null as string | null, puts: 0 };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    if (url.endsWith("/account/me")) return json(200, { user: signedIn ? { id: 7, username: "Jack" } : null });
    if (!signedIn) return json(401, { detail: "Sign in first." });
    const method = init.method ?? "GET";
    if (method === "GET") return json(200, state);
    if (method === "DELETE") {
      Object.assign(state, { revision: state.revision + 1, data: null, updatedAt: new Date().toISOString() });
      return json(200, state);
    }
    const body = JSON.parse(String(init.body)) as { data: unknown; baseRevision: number; force: boolean };
    if (!body.force && body.baseRevision !== state.revision) return json(409, { conflict: state });
    state.puts += 1;
    Object.assign(state, { revision: state.revision + 1, data: body.data, updatedAt: new Date().toISOString() });
    return json(200, state);
  }) as unknown as typeof fetch;
  return { state, fetchImpl };
}

function makeGame(storage: Storage, fetchImpl: typeof fetch, onRemoteReset: () => void = () => undefined) {
  return createCloudSave({
    game: "lanternwake",
    storage,
    fetchImpl,
    pushDelayMs: 0,
    onRemoteReset,
    collect: () => {
      const raw = storage.getItem("save");
      return raw ? { data: JSON.parse(raw), stats: [{ label: "Level", value: 1 }] } : null;
    },
    apply: (data) => (data === null ? storage.removeItem("save") : storage.setItem("save", JSON.stringify(data))),
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("createCloudSave", () => {
  it("adopts an existing local save on first sign-in, then uploads changes", async () => {
    const storage = memoryStorage();
    storage.setItem("save", JSON.stringify({ level: 2 }));
    const server = fakeServer();
    const cloud = makeGame(storage, server.fetchImpl);
    await cloud.sync();
    expect(server.state.data).toEqual({ level: 2 });
    expect(cloud.username).toBe("Jack");

    storage.setItem("save", JSON.stringify({ level: 3 }));
    cloud.changed();
    await settle();
    expect(server.state.data).toEqual({ level: 3 });
    expect(JSON.parse(storage.getItem("jackGames.cloud.lanternwake")!)).toMatchObject({ dirty: false, revision: 2 });
  });

  it("pulls the account's save onto a new browser", async () => {
    const server = fakeServer();
    Object.assign(server.state, { revision: 3, data: { level: 5 }, updatedAt: "2026-12-01T00:00:00Z" });
    const storage = memoryStorage();
    await makeGame(storage, server.fetchImpl).sync();
    expect(JSON.parse(storage.getItem("save")!)).toEqual({ level: 5 });
  });

  it("reset clears the server copy, and other browsers drop theirs", async () => {
    const server = fakeServer();
    const laptop = memoryStorage();
    laptop.setItem("save", JSON.stringify({ level: 4 }));
    await makeGame(laptop, server.fetchImpl).sync();
    const phone = memoryStorage();
    const phoneGame = makeGame(phone, server.fetchImpl);
    await phoneGame.sync();
    expect(phone.getItem("save")).not.toBeNull();

    phone.removeItem("save");
    await phoneGame.reset();
    expect(server.state.data).toBeNull();

    await makeGame(laptop, server.fetchImpl).sync();
    expect(laptop.getItem("save")).toBeNull();
  });

  it("an open game that hears of a reset clears itself instead of overwriting it", async () => {
    const server = fakeServer();
    const storage = memoryStorage();
    storage.setItem("save", JSON.stringify({ level: 4 }));
    let resets = 0;
    const cloud = makeGame(storage, server.fetchImpl, () => {
      resets += 1;
    });
    await cloud.sync();
    Object.assign(server.state, { revision: server.state.revision + 1, data: null }); // reset on the account page
    cloud.changed();
    await settle();
    expect(resets).toBe(1);
    expect(storage.getItem("save")).toBeNull();
    expect(server.state.data).toBeNull();
  });

  it("signed out, it leaves the local save alone and uploads nothing", async () => {
    const server = fakeServer(false);
    const storage = memoryStorage();
    storage.setItem("save", JSON.stringify({ level: 1 }));
    const cloud = makeGame(storage, server.fetchImpl);
    await cloud.sync();
    cloud.changed();
    await settle();
    expect(server.state.puts).toBe(0);
    expect(cloud.username).toBeNull();
    expect(JSON.parse(storage.getItem("save")!)).toEqual({ level: 1 });
  });

  it("offline, sync resolves and the game keeps its save", async () => {
    const storage = memoryStorage();
    storage.setItem("save", JSON.stringify({ level: 1 }));
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await makeGame(storage, offline).sync();
    expect(JSON.parse(storage.getItem("save")!)).toEqual({ level: 1 });
  });
});
