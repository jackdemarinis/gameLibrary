import "./theme.css";
import "./jackGames.css";
import "./styles.css";
import "./themeAdapter.css";
import "./lanternwakeHud.css";
import "./stage.css";
import { sfx } from "./engine/sfx";
import { createCloudProgress } from "./game/rules/cloudProgress";
import { Game } from "./play/game";
import { registerOffline } from "./shared/offline";

const appRoot = document.querySelector<HTMLDivElement>("#app");
if (!appRoot) throw new Error("App root not found.");

appRoot.innerHTML = `
  <div class="shell-frame">
    <div class="gameStage">
      <div id="game-root" class="game-root"></div>
    </div>
  </div>
`;

const gameRoot = document.querySelector<HTMLDivElement>("#game-root");
const stage = document.querySelector<HTMLDivElement>(".gameStage");
if (!gameRoot || !stage) throw new Error("Application layers failed to mount.");

// Pull the account's save (if signed in) before the game reads it.
const cloud = createCloudProgress();
void cloud.sync().finally(() => {
  const game = new Game(gameRoot, stage, cloud.username);
  void game.start();
  // Dev-only handle for automated play-testing scripts.
  if (import.meta.env.DEV) Object.assign(window, { lanternwake: game, lanternwakeSfx: sfx });
});

registerOffline("../", ['16px "Jersey 15"', '16px "Jersey 10"']);
