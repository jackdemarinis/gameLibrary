import "./theme.css";
import "./jackGames.css";
import "./styles.css";
import "./themeAdapter.css";
import "./dustlineMenu.css";
import "./dustlinePixelMenus.css";
import "./stage.css";
import { applyThemeVariables } from "./game/config/theme";
import { createCloudCampaign } from "./game/simulation/cloudCampaign";
import { createGame } from "./phaser/boot/createGame";
import { SceneBridge } from "./phaser/adapters/sceneBridge";
import { AppChrome } from "./ui/AppChrome";
import { registerOffline } from "./shared/offline";
import { unlockSound } from "./phaser/audio/dustlineSound";

const appRoot = document.querySelector<HTMLDivElement>("#app");

if (!appRoot) {
  throw new Error("App root not found.");
}

applyThemeVariables(document.documentElement);

appRoot.innerHTML = `
  <div class="shell-frame">
    <div class="gameStage">
      <div id="game-root" class="game-root"></div>
      <div id="chrome-root" class="chrome-root"></div>
    </div>
  </div>
`;

const gameRoot = document.querySelector<HTMLDivElement>("#game-root");
const chromeRoot = document.querySelector<HTMLDivElement>("#chrome-root");

if (!gameRoot || !chromeRoot) {
  throw new Error("Application layers failed to mount.");
}

const chrome = new AppChrome(chromeRoot);
const { saveFiles, saveStore, cloud } = createCloudCampaign(window.localStorage);

// Pull the account's campaign (if signed in) before the game reads its save.
void cloud.sync().finally(() => {
  const bridge = new SceneBridge({ chrome, saveStore, cloud, saveFiles });
  createGame(gameRoot, bridge);
});

// Browsers only start audio after a click or key press; the music waits for it.
window.addEventListener("pointerdown", unlockSound);
window.addEventListener("keydown", unlockSound);

registerOffline("../", ['16px "Pixelify Sans"', '700 16px "Pixelify Sans"']);
