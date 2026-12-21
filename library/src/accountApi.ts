// The JackGames accounts API (app/routers/accounts.py, saves.py, friends.py).

export interface AccountUser {
  id: number;
  username: string;
  createdAt: string;
}

export interface PublicPlayer {
  username: string;
  createdAt: string;
}

export interface GameStat {
  label: string;
  value: string | number;
}

export interface SaveSummary {
  game: string;
  revision: number;
  updatedAt: string | null;
  hasProgress: boolean;
  stats: GameStat[];
}

export interface FriendEntry extends PublicPlayer {
  since: string;
}

export interface FriendLists {
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
}

export interface PlayerProfile {
  player: PublicPlayer;
  friendCount: number;
  saves: SaveSummary[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** FastAPI errors are {detail: "text"} or, for bad input, {detail: [{msg}]}. */
function errorMessage(body: unknown, status: number): string {
  const detail = body && typeof body === "object" ? (body as { detail?: unknown }).detail : null;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0] && typeof detail[0].msg === "string") {
    return String(detail[0].msg).replace(/^Value error, /, "");
  }
  if (status === 0) return "Can't reach the server. Check your connection.";
  return `Something went wrong (${status}). Try again.`;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, errorMessage(null, 0));
  }
  const parsed = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, errorMessage(parsed, response.status));
  return parsed as T;
}

const named = (username: string) => encodeURIComponent(username);

export const api = {
  me: () => call<{ user: AccountUser | null }>("GET", "/account/me"),
  signup: (username: string, password: string) => call<{ user: AccountUser }>("POST", "/account/signup", { username, password }),
  login: (username: string, password: string) => call<{ user: AccountUser }>("POST", "/account/login", { username, password }),
  logout: () => call("POST", "/account/logout", {}),
  logoutEverywhere: () => call("POST", "/account/logoutEverywhere", {}),
  changePassword: (currentPassword: string, newPassword: string) =>
    call("POST", "/account/password", { currentPassword, newPassword }),
  deleteAccount: (password: string) => call("POST", "/account/delete", { password }),

  saves: () => call<{ saves: SaveSummary[] }>("GET", "/saves"),
  resetSave: (game: string) => call<SaveSummary>("DELETE", `/saves/${encodeURIComponent(game)}`),

  friends: () => call<FriendLists>("GET", "/friends"),
  requestFriend: (username: string) => call<{ status: "pending" | "accepted"; player: PublicPlayer }>("POST", "/friends/requests", { username }),
  acceptFriend: (username: string) => call("POST", `/friends/${named(username)}/accept`, {}),
  removeFriend: (username: string) => call("DELETE", `/friends/${named(username)}`),
  player: (username: string) => call<PlayerProfile>("GET", `/players/${named(username)}`),
};
