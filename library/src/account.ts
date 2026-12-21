// JackGames account page: sign in or create an account, see your stats in every game,
// reset a game's progress, manage friends and look at their stats, and account settings.
// A friend's page is the same page with ?player=<username>.

import "./theme.css";
import "./jackGames.css";
import "./home.css";
import "./account.css";
import { registerOffline } from "./shared/offline";
import { games } from "./games";
import { ApiError, api, type AccountUser, type FriendLists, type PlayerProfile, type SaveSummary } from "./accountApi";

const root = document.querySelector<HTMLElement>("#library");
if (!root) throw new Error("Account mount point missing.");
const page: HTMLElement = root;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const dateFormat = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });

function formatDate(iso: string): string {
  return dateFormat.format(new Date(iso));
}

function timeAgo(iso: string): string {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days} d ago` : formatDate(iso);
}

// This page lives at /account/; game links and cover art are relative to the site root.
const siteRoot = new URL("../", window.location.href);

const brandIcon = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect class="brandFrame" x="2" y="4" width="28" height="24"/><path class="brandPrompt" d="M8 12l5 4-5 4M16 21h8"/></svg>`;

// ---------------------------------------------------------------- state

interface State {
  user: AccountUser | null;
  saves: SaveSummary[];
  friends: FriendLists;
  /** ?player=: a friend's stats instead of your own page. */
  viewing: PlayerProfile | null;
  viewingMissing: string | null;
  authMode: "login" | "signup";
  /** Which destructive action is waiting for a second click, e.g. "reset:dustline". */
  confirming: string | null;
  notice: { text: string; tone: "ok" | "error" } | null;
  loading: boolean;
}

const state: State = {
  user: null,
  saves: [],
  friends: { friends: [], incoming: [], outgoing: [] },
  viewing: null,
  viewingMissing: null,
  authMode: "login",
  confirming: null,
  notice: null,
  loading: true,
};

const viewedName = new URLSearchParams(window.location.search).get("player");

// ---------------------------------------------------------------- markup

function shell(content: string): string {
  return `
    <header class="siteHeader">
      <a class="brand" href="../" aria-label="JackGames home">
        ${brandIcon}
        <span class="brandWord">jack<span class="brandAccent">games</span><span class="brandCursor" aria-hidden="true"></span></span>
      </a>
      <a class="accountLink" href="../">‹ all games</a>
    </header>
    <main class="page accountPage">${content}</main>
    <footer class="siteFooter">
      <span class="footerBrand">jack<span class="brandAccent">games</span></span>
      <span>Your progress follows you to any browser you sign in on.</span>
    </footer>`;
}

function noticeHtml(): string {
  if (!state.notice) return "";
  return `<p class="notice notice-${state.notice.tone}" role="status">${escapeHtml(state.notice.text)}</p>`;
}

function authView(): string {
  const signup = state.authMode === "signup";
  return `
    <section class="authCard" aria-labelledby="authHeading">
      <p class="eyebrow">&gt; account</p>
      <h1 id="authHeading" class="pageTitle">${signup ? "Create your account" : "Sign in"}</h1>
      <p class="lede">Save your progress in every game, pick it up on any browser, and add friends to compare stats.</p>
      <div class="authTabs" role="tablist">
        <button type="button" role="tab" class="authTab" data-action="authMode" data-mode="login" aria-selected="${!signup}">Sign in</button>
        <button type="button" role="tab" class="authTab" data-action="authMode" data-mode="signup" aria-selected="${signup}">Create account</button>
      </div>
      <form class="stackForm" data-form="${signup ? "signup" : "login"}" novalidate>
        <label class="field"><span class="label">Username</span>
          <input class="input" name="username" autocomplete="username" required minlength="3" maxlength="20"
            pattern="[A-Za-z0-9_\\-]+" spellcheck="false" autocapitalize="off" ${signup ? 'placeholder="3-20 letters, numbers, - or _"' : ""} />
        </label>
        <label class="field"><span class="label">Password</span>
          <input class="input" name="password" type="password" required minlength="${signup ? 8 : 1}" maxlength="200"
            autocomplete="${signup ? "new-password" : "current-password"}" ${signup ? 'placeholder="at least 8 characters"' : ""} />
        </label>
        ${
          signup
            ? `<label class="field"><span class="label">Password again</span>
                <input class="input" name="confirm" type="password" required autocomplete="new-password" />
              </label>`
            : ""
        }
        ${noticeHtml()}
        <button class="actionButton actionPrimary" type="submit">${signup ? "Create account" : "Sign in"}</button>
      </form>
      ${
        signup
          ? `<p class="fineprint">There's no email, so there's no password reset: pick one you'll remember. Progress you already have in this browser moves into the new account.</p>`
          : `<p class="fineprint">Playing without an account still works. Your progress just stays in this browser.</p>`
      }
    </section>`;
}

function statList(save: SaveSummary | undefined): string {
  if (!save || !save.hasProgress) return `<p class="emptyLine">No progress yet.</p>`;
  if (!save.stats.length) return `<p class="emptyLine">Progress saved.</p>`;
  return `<dl class="statList">${save.stats
    .map((stat) => `<div class="stat"><dt>${escapeHtml(stat.label)}</dt><dd>${escapeHtml(String(stat.value))}</dd></div>`)
    .join("")}</dl>`;
}

function gameCard(game: (typeof games)[number], save: SaveSummary | undefined, own: boolean): string {
  const confirmId = `reset:${game.id}`;
  const confirming = state.confirming === confirmId;
  const lastPlayed = save?.hasProgress && save.updatedAt ? `<span class="metaLine">Last saved ${timeAgo(save.updatedAt)}</span>` : "";
  const actions = own
    ? `<div class="cardActions">
        <a class="actionButton actionPrimary actionSmall" href="../${game.id}/">Play</a>
        ${
          save?.hasProgress
            ? confirming
              ? `<span class="confirmText">Erase all ${escapeHtml(game.title)} progress, every save file?</span>
                 <button type="button" class="actionButton actionDanger actionSmall" data-action="reset" data-game="${game.id}">Yes, erase it</button>
                 <button type="button" class="actionButton actionGhost actionSmall" data-action="cancelConfirm">Keep it</button>`
              : `<button type="button" class="actionButton actionGhost actionSmall" data-action="confirm" data-confirm="${confirmId}">Reset progress</button>`
            : ""
        }
      </div>`
    : "";
  return `
    <article class="gameCard">
      <div class="gameCardArt" style="--art: url('${new URL(game.art, siteRoot).href}'); --artFocus: ${game.artFocus}" aria-hidden="true"></div>
      <div class="gameCardBody">
        <div class="gameCardHead">
          <h3 class="gameCardTitle">${escapeHtml(game.title)}</h3>
          ${lastPlayed}
        </div>
        ${statList(save)}
        ${actions}
      </div>
    </article>`;
}

function gamesSection(saves: SaveSummary[], own: boolean): string {
  const byGame = new Map(saves.map((save) => [save.game, save]));
  const tracked = games.filter((game) => byGame.has(game.id) || own);
  return `<div class="gameCards">${tracked.map((game) => gameCard(game, byGame.get(game.id), own)).join("")}</div>`;
}

function personRow(entry: { username: string; since: string }, kind: "friend" | "incoming" | "outgoing"): string {
  const name = escapeHtml(entry.username);
  const confirmId = `unfriend:${entry.username}`;
  let actions = "";
  if (kind === "incoming") {
    actions = `<button type="button" class="actionButton actionPrimary actionSmall" data-action="accept" data-user="${name}">Accept</button>
      <button type="button" class="actionButton actionGhost actionSmall" data-action="decline" data-user="${name}">Decline</button>`;
  } else if (kind === "outgoing") {
    actions = `<button type="button" class="actionButton actionGhost actionSmall" data-action="decline" data-user="${name}">Cancel</button>`;
  } else if (state.confirming === confirmId) {
    actions = `<span class="confirmText">Remove ${name}?</span>
      <button type="button" class="actionButton actionDanger actionSmall" data-action="decline" data-user="${name}">Remove</button>
      <button type="button" class="actionButton actionGhost actionSmall" data-action="cancelConfirm">Keep</button>`;
  } else {
    actions = `<a class="actionButton actionSecondary actionSmall" href="?player=${encodeURIComponent(entry.username)}">View stats</a>
      <button type="button" class="actionButton actionGhost actionSmall" data-action="confirm" data-confirm="${escapeHtml(confirmId)}">Remove</button>`;
  }
  const when =
    kind === "friend" ? `friends since ${formatDate(entry.since)}` : kind === "incoming" ? "wants to be friends" : "request sent";
  return `<li class="personRow"><span class="personName">@${name}</span><span class="metaLine">${when}</span><span class="rowActions">${actions}</span></li>`;
}

function friendsSection(): string {
  const { friends, incoming, outgoing } = state.friends;
  const list = (title: string, entries: FriendLists["friends"], kind: "friend" | "incoming" | "outgoing") =>
    entries.length
      ? `<h3 class="subHeading">${title} <span class="count">${entries.length}</span></h3><ul class="personList">${entries
          .map((entry) => personRow(entry, kind))
          .join("")}</ul>`
      : "";
  return `
    <section class="panelBlock" aria-labelledby="friendsHeading">
      <div class="blockHead"><h2 class="blockTitle" id="friendsHeading">Friends</h2></div>
      <form class="inlineForm" data-form="addFriend" novalidate>
        <label class="search addFriend"><span class="searchPrompt" aria-hidden="true">@</span>
          <input name="username" placeholder="add a friend by username" aria-label="Friend's username" autocomplete="off" spellcheck="false" maxlength="20" />
        </label>
        <button class="actionButton actionPrimary actionSmall" type="submit">Send request</button>
      </form>
      ${list("Requests", incoming, "incoming")}
      ${list("Your friends", friends, "friend")}
      ${list("Waiting on", outgoing, "outgoing")}
      ${friends.length + incoming.length + outgoing.length === 0 ? `<p class="emptyLine">No friends yet. Ask yours for their username.</p>` : ""}
    </section>`;
}

function settingsSection(): string {
  const deleting = state.confirming === "delete";
  return `
    <section class="panelBlock" aria-labelledby="settingsHeading">
      <div class="blockHead"><h2 class="blockTitle" id="settingsHeading">Account</h2></div>
      <div class="settingsGrid">
        <form class="stackForm settingsCard" data-form="password" novalidate>
          <h3 class="subHeading">Change password</h3>
          <input class="input" name="currentPassword" type="password" placeholder="current password" autocomplete="current-password" aria-label="Current password" />
          <input class="input" name="newPassword" type="password" placeholder="new password (8+ characters)" autocomplete="new-password" aria-label="New password" />
          <button class="actionButton actionSecondary actionSmall" type="submit">Change password</button>
          <p class="fineprint">Other browsers signed in to this account get signed out.</p>
        </form>
        <div class="stackForm settingsCard">
          <h3 class="subHeading">Sign out</h3>
          <button type="button" class="actionButton actionSecondary actionSmall" data-action="logout">Sign out here</button>
          <button type="button" class="actionButton actionGhost actionSmall" data-action="logoutEverywhere">Sign out everywhere</button>
          <p class="fineprint">Your games keep working signed out; progress stays in that browser.</p>
        </div>
        <form class="stackForm settingsCard dangerCard" data-form="delete" novalidate>
          <h3 class="subHeading">Delete account</h3>
          ${
            deleting
              ? `<p class="confirmText">This deletes your account, every cloud save and your friends list. Enter your password to confirm.</p>
                 <input class="input" name="password" type="password" placeholder="password" autocomplete="current-password" aria-label="Password" />
                 <div class="rowActions">
                   <button class="actionButton actionDanger actionSmall" type="submit">Delete forever</button>
                   <button type="button" class="actionButton actionGhost actionSmall" data-action="cancelConfirm">Cancel</button>
                 </div>`
              : `<p class="fineprint">Removes the account and its cloud saves. Progress in each browser stays there.</p>
                 <button type="button" class="actionButton actionGhost actionSmall" data-action="confirm" data-confirm="delete">Delete account…</button>`
          }
        </form>
      </div>
    </section>`;
}

function profileHead(username: string, createdAt: string, extra: string): string {
  return `
    <section class="profileHead">
      <div class="avatar" aria-hidden="true">${escapeHtml(username.slice(0, 1).toUpperCase())}</div>
      <div class="profileText">
        <p class="eyebrow">&gt; player</p>
        <h1 class="pageTitle">@${escapeHtml(username)}</h1>
        <p class="metaLine">Joined ${formatDate(createdAt)}${extra}</p>
      </div>
    </section>`;
}

function ownView(user: AccountUser): string {
  const friendCount = state.friends.friends.length;
  return `
    ${profileHead(user.username, user.createdAt, ` · ${friendCount} ${friendCount === 1 ? "friend" : "friends"}`)}
    ${noticeHtml()}
    <section class="panelBlock" aria-labelledby="gamesHeading">
      <div class="blockHead"><h2 class="blockTitle" id="gamesHeading">Your games</h2></div>
      ${gamesSection(state.saves, true)}
    </section>
    ${friendsSection()}
    ${settingsSection()}`;
}

function friendView(profile: PlayerProfile): string {
  const isMe = profile.player.username.toLowerCase() === state.user?.username.toLowerCase();
  return `
    <p class="backLine"><a class="textLink" href="./">‹ back to your account</a></p>
    ${profileHead(profile.player.username, profile.player.createdAt, ` · ${profile.friendCount} ${profile.friendCount === 1 ? "friend" : "friends"}`)}
    <section class="panelBlock" aria-labelledby="theirGames">
      <div class="blockHead"><h2 class="blockTitle" id="theirGames">${isMe ? "Your games" : "Their games"}</h2></div>
      ${gamesSection(profile.saves, false)}
    </section>`;
}

function render(): void {
  let content: string;
  if (state.loading) content = `<p class="emptyLine loadingLine">loading…</p>`;
  else if (!state.user) content = authView();
  else if (viewedName && state.viewing) content = friendView(state.viewing);
  else if (viewedName)
    content = `<p class="backLine"><a class="textLink" href="./">‹ back to your account</a></p>
      <p class="emptyLine">You can only see the stats of your friends, and @${escapeHtml(state.viewingMissing ?? viewedName)} isn't one of them.</p>`;
  else content = ownView(state.user);
  page.innerHTML = shell(content);
  document.title = state.user ? `@${state.user.username} · JackGames` : "Account · JackGames";
}

// ---------------------------------------------------------------- data

async function loadSignedIn(): Promise<void> {
  const [saves, friends] = await Promise.all([api.saves(), api.friends()]);
  state.saves = saves.saves;
  state.friends = friends;
  if (viewedName) {
    try {
      state.viewing = await api.player(viewedName);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
      state.viewing = null;
      state.viewingMissing = viewedName;
    }
  }
}

async function load(): Promise<void> {
  try {
    state.user = (await api.me()).user;
    if (state.user) await loadSignedIn();
  } catch (error) {
    state.notice = { text: error instanceof Error ? error.message : String(error), tone: "error" };
  }
  state.loading = false;
  render();
}

/** Run an action with its button disabled, then show its result. */
async function perform(button: HTMLElement | null, action: () => Promise<string | void>): Promise<void> {
  const controls = button ? [button] : [];
  controls.forEach((control) => control.setAttribute("disabled", ""));
  try {
    const message = await action();
    state.notice = message ? { text: message, tone: "ok" } : null;
    state.confirming = null;
  } catch (error) {
    state.notice = { text: error instanceof Error ? error.message : String(error), tone: "error" };
    if (error instanceof ApiError && error.status === 401) state.user = null;
  }
  render();
}

function formValue(form: HTMLFormElement, name: string): string {
  return (form.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "";
}

// ---------------------------------------------------------------- events

page.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!button) return;
  const { action, user, game } = button.dataset;
  if (action === "authMode") {
    state.authMode = button.dataset.mode === "signup" ? "signup" : "login";
    state.notice = null;
    render();
    page.querySelector<HTMLInputElement>('input[name="username"]')?.focus();
  } else if (action === "confirm") {
    state.confirming = button.dataset.confirm ?? null;
    state.notice = null;
    render();
    page.querySelector<HTMLInputElement>('[data-form="delete"] input')?.focus();
  } else if (action === "cancelConfirm") {
    state.confirming = null;
    render();
  } else if (action === "reset" && game) {
    void perform(button, async () => {
      await api.resetSave(game);
      state.saves = (await api.saves()).saves;
      const title = games.find((entry) => entry.id === game)?.title ?? game;
      return `${title} progress erased, every save file. Every browser you play on starts fresh next time it opens the game.`;
    });
  } else if (action === "accept" && user) {
    void perform(button, async () => {
      await api.acceptFriend(user);
      state.friends = await api.friends();
      return `You and @${user} are friends now.`;
    });
  } else if (action === "decline" && user) {
    void perform(button, async () => {
      await api.removeFriend(user);
      state.friends = await api.friends();
    });
  } else if (action === "logout" || action === "logoutEverywhere") {
    void perform(button, async () => {
      await (action === "logout" ? api.logout() : api.logoutEverywhere());
      state.user = null;
      state.authMode = "login";
      return "Signed out.";
    });
  }
});

page.addEventListener("submit", (event) => {
  const form = event.target as HTMLFormElement;
  event.preventDefault();
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const kind = form.dataset.form;

  if (kind === "login" || kind === "signup") {
    const username = formValue(form, "username").trim();
    const password = formValue(form, "password");
    if (kind === "signup" && password !== formValue(form, "confirm")) {
      state.notice = { text: "The two passwords don't match.", tone: "error" };
      render();
      return;
    }
    void perform(submit, async () => {
      const result = kind === "signup" ? await api.signup(username, password) : await api.login(username, password);
      state.user = result.user;
      await loadSignedIn();
      return kind === "signup" ? `Welcome, @${result.user.username}! Open any game and your progress saves to this account.` : "";
    });
  } else if (kind === "addFriend") {
    const username = formValue(form, "username").trim().replace(/^@/, "");
    if (!username) return;
    void perform(submit, async () => {
      const result = await api.requestFriend(username);
      state.friends = await api.friends();
      return result.status === "accepted"
        ? `@${result.player.username} had already asked, so you're friends now.`
        : `Request sent to @${result.player.username}.`;
    });
  } else if (kind === "password") {
    void perform(submit, async () => {
      await api.changePassword(formValue(form, "currentPassword"), formValue(form, "newPassword"));
      return "Password changed. Other browsers have been signed out.";
    });
  } else if (kind === "delete") {
    void perform(submit, async () => {
      await api.deleteAccount(formValue(form, "password"));
      state.user = null;
      state.authMode = "signup";
      return "Your account is deleted.";
    });
  }
});

render();
void load();
registerOffline("../");
