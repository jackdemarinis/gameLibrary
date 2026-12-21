import Phaser from "phaser";
import { goToLibrary } from "../../shared/libraryNav";
import { gameConfig } from "../../game/config/gameConfig";
import { worldTheme } from "../../game/config/theme";
import { SceneBridge } from "../adapters/sceneBridge";
import { startMusic } from "../audio/dustlineMusic";

export class MenuScene extends Phaser.Scene {
  private readonly bridge: SceneBridge;
  private confirmingReset = false;

  constructor(bridge: SceneBridge) {
    super("menu");
    this.bridge = bridge;
  }

  create(): void {
    startMusic("menu");
    this.confirmingReset = false;
    // The DOM title screen paints the pixel camo field over this.
    this.cameras.main.setBackgroundColor(worldTheme.background);
    this.renderChrome();
    this.input.keyboard?.on("keydown-ENTER", () => {
      if (!this.confirmingReset) this.startRun();
    });
    this.input.keyboard?.on("keydown-ESC", () => {
      if (this.confirmingReset) this.cancelReset();
    });
  }

  private startRun(): void {
    this.bridge.loadOrCreateSave();
    this.scene.start("level-select");
  }

  private cloudNote(): string {
    const username = this.bridge.cloudUsername;
    return username ? ` Saved to ${username}'s JackGames account.` : "";
  }

  private renderChrome(): void {
    const save = this.bridge.loadSave();

    this.bridge.showStart({
      title: gameConfig.title,
      subtitle: "Fast tank battles, chunky upgrades, and level-by-level arcade progression.",
      saveStatus:
        (save
          ? `Continue your run with $${save.credits} and ${save.totalScore} total points.`
          : "Start a new run and build your tank between levels.") + this.cloudNote(),
      playAction: {
        label: save ? "Continue" : "Play",
        tone: "primary",
        onPress: () => this.startRun(),
      },
      secondaryAction: {
        label: "‹ JackGames",
        tone: "secondary",
        onPress: goToLibrary,
      },
      extraActions: save
        ? [{ label: "New Game", tone: "secondary", onPress: () => this.askReset() }]
        : [],
    });
  }

  private askReset(): void {
    this.confirmingReset = true;
    this.bridge.showStart({
      title: gameConfig.title,
      subtitle: "Start the campaign over from the first level.",
      saveStatus:
        "Erase this campaign? Your credits, upgrades, cannons and cleared levels are wiped" +
        (this.bridge.cloudUsername ? " here and on your account." : ".") +
        " This can't be undone.",
      playAction: {
        label: "Erase & Restart",
        tone: "danger",
        onPress: () => this.resetCampaign(),
      },
      secondaryAction: {
        label: "Cancel",
        tone: "secondary",
        onPress: () => this.cancelReset(),
      },
    });
  }

  private cancelReset(): void {
    this.confirmingReset = false;
    this.renderChrome();
  }

  private resetCampaign(): void {
    this.confirmingReset = false;
    // Clearing the save brings back the first-visit difficulty pick.
    this.bridge.clearSave();
    this.renderChrome();
  }
}
