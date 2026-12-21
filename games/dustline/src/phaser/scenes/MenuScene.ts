import Phaser from "phaser";
import { goToLibrary } from "../../shared/libraryNav";
import { gameConfig } from "../../game/config/gameConfig";
import { worldTheme } from "../../game/config/theme";
import { battleLevelOrder } from "../../game/content/levelCatalog";
import type { SaveFileNumber } from "../../game/simulation/saveFiles";
import { difficultyDefinitions, type SaveData } from "../../game/simulation/state";
import type { SaveFileCardViewModel, UiAction } from "../../ui/AppChrome";
import { SceneBridge } from "../adapters/sceneBridge";
import { startMusic } from "../audio/dustlineMusic";

type MenuView = "title" | "files";

export class MenuScene extends Phaser.Scene {
  private readonly bridge: SceneBridge;
  private view: MenuView = "title";
  /** The save file waiting for "yes, erase it". */
  private confirmingErase: SaveFileNumber | null = null;

  constructor(bridge: SceneBridge) {
    super("menu");
    this.bridge = bridge;
  }

  create(): void {
    startMusic("menu");
    this.view = "title";
    this.confirmingErase = null;
    // The DOM title screen paints the pixel camo field over this.
    this.cameras.main.setBackgroundColor(worldTheme.background);
    this.renderTitle();
    this.input.keyboard?.on("keydown-ENTER", () => {
      if (this.view === "title") this.startRun();
    });
    this.input.keyboard?.on("keydown-ESC", () => {
      if (this.view !== "files") return;
      if (this.confirmingErase !== null) {
        this.confirmingErase = null;
        this.renderFiles();
      } else {
        this.renderTitle();
      }
    });
  }

  private startRun(): void {
    this.bridge.loadOrCreateSave();
    this.scene.start("level-select");
  }

  private playFile(file: SaveFileNumber): void {
    this.bridge.saveFiles?.setActive(file);
    this.startRun();
  }

  private cloudNote(): string {
    const username = this.bridge.cloudUsername;
    return username ? ` Saved to ${username}'s JackGames account.` : "";
  }

  private renderTitle(): void {
    this.view = "title";
    const save = this.bridge.loadSave();
    const files = this.bridge.saveFiles;
    const fileNote = files ? `File ${files.active}: ` : "";

    this.bridge.showStart({
      title: gameConfig.title,
      subtitle: "Fast tank battles, chunky upgrades, and level-by-level arcade progression.",
      saveStatus:
        (save
          ? `${fileNote}continue your run with $${save.credits} and ${save.totalScore} total points.`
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
      extraActions: files ? [{ label: "Save Files", tone: "secondary", onPress: () => this.renderFiles() }] : [],
    });
  }

  private renderFiles(): void {
    const files = this.bridge.saveFiles;
    if (!files) return;
    this.view = "files";
    const active = files.active;
    const cards = files.all().map(({ file, save }) => this.fileCard(file, save, file === active));
    this.bridge.showSaveFiles({
      title: "Save Files",
      subtitle: "Pick a campaign to play, or start a fresh one in an empty file.",
      files: cards,
      backAction: { label: "‹ Back", tone: "secondary", onPress: () => this.renderTitle() },
    });
  }

  private fileCard(file: SaveFileNumber, save: SaveData | null, isActive: boolean): SaveFileCardViewModel {
    const title = `File ${file}`;
    if (!save) {
      return {
        title,
        isActive,
        lines: [],
        actions: [{ label: "New Game", tone: "primary", onPress: () => this.playFile(file) }],
      };
    }
    const difficulty = difficultyDefinitions.find((entry) => entry.key === save.difficulty)?.label ?? save.difficulty;
    const lines = [
      `Levels ${save.completedLevelIds.length} / ${battleLevelOrder.length}`,
      `$${save.credits} · ${save.totalScore} pts`,
      `${save.unlockedWeapons.length} cannon${save.unlockedWeapons.length === 1 ? "" : "s"} · ${difficulty}`,
    ];
    if (this.confirmingErase === file) {
      const erase: UiAction = { label: "Erase", tone: "danger", onPress: () => this.eraseFile(file) };
      const keep: UiAction = { label: "Keep", tone: "secondary", onPress: () => this.cancelErase() };
      return {
        title,
        isActive,
        lines,
        confirmText:
          `Erase ${title}? This campaign is wiped` + (this.bridge.cloudUsername ? " here and on your account." : ".") + " Can't be undone.",
        actions: [keep, erase],
      };
    }
    return {
      title,
      isActive,
      lines,
      actions: [
        { label: "Play", tone: "primary", onPress: () => this.playFile(file) },
        { label: "Erase", tone: "secondary", onPress: () => this.askErase(file) },
      ],
    };
  }

  private askErase(file: SaveFileNumber): void {
    this.confirmingErase = file;
    this.renderFiles();
  }

  private cancelErase(): void {
    this.confirmingErase = null;
    this.renderFiles();
  }

  private eraseFile(file: SaveFileNumber): void {
    this.confirmingErase = null;
    this.bridge.saveFiles?.file(file).clear();
    this.renderFiles();
  }
}
