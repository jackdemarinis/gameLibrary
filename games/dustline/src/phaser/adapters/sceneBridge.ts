import {
  battleLevelOrder,
  getBattleLevelById,
  getNextBattleLevelId,
} from "../../game/content/levelCatalog";
import type { BattleLevelData } from "../../game/content/levelTypes";
import { getWeaponLabel, type WeaponKind } from "../../game/content/weaponCatalog";
import type { BattleResultSummary } from "../../game/simulation/battle/types";
import type { Difficulty, SaveData } from "../../game/simulation/state";
import {
  canPurchaseUpgrade,
  purchaseUpgrade,
  purchaseWeapon,
  purchaseWeaponUpgrade,
  type UpgradeKey,
} from "../../game/simulation/shop";
import { createInitialSave } from "../../game/simulation/state";
import type { SaveStore } from "../../game/simulation/saveStore";
import type { SaveFiles } from "../../game/simulation/saveFiles";
import type { CloudSave } from "../../shared/cloudSave";
import type {
  AppChrome,
  HudViewModel,
  LevelIntroViewModel,
  LevelSelectViewModel,
  SaveFilesViewModel,
  ShopViewModel,
  StartViewModel,
} from "../../ui/AppChrome";

export interface SceneBridgeOptions {
  chrome: AppChrome;
  saveStore: SaveStore;
  /** The JackGames account sync, when the page has one (tests don't). */
  cloud?: CloudSave;
  /** The three save files; saveStore is the active one. Absent in tests. */
  saveFiles?: SaveFiles;
}

export interface BattleFlowResult {
  nextLevel: BattleLevelData;
  currentLevel: BattleLevelData;
  shopUnlocked: boolean;
  loopedCampaign: boolean;
}

export class SceneBridge {
  readonly chrome: AppChrome;
  readonly saveStore: SaveStore;
  readonly cloud: CloudSave | null;
  readonly saveFiles: SaveFiles | null;

  constructor(options: SceneBridgeOptions) {
    this.chrome = options.chrome;
    this.saveStore = options.saveStore;
    this.cloud = options.cloud ?? null;
    this.saveFiles = options.saveFiles ?? null;
  }

  /** The signed-in JackGames username, if the campaign is synced to an account. */
  get cloudUsername(): string | null {
    return this.cloud?.username ?? null;
  }

  loadSave(): SaveData | null {
    return this.saveStore.load();
  }

  loadOrCreateSave(): SaveData {
    return this.saveStore.loadOrCreate();
  }

  startFreshCampaign(difficulty?: Difficulty): SaveData {
    const save = createInitialSave(
      difficulty
        ? {
            difficulty,
          }
        : {},
    );
    this.saveStore.write(save);
    return save;
  }

  /** Erase the campaign (credits, upgrades, cannons, levels). Synced accounts lose it too. */
  clearSave(): void {
    this.saveStore.clear();
  }

  getBattleLevel(): BattleLevelData {
    return getBattleLevelById(this.loadOrCreateSave().currentLevelId);
  }

  getLevelSequence(): readonly BattleLevelData[] {
    return battleLevelOrder;
  }

  getUnlockedLevels(save: SaveData = this.loadOrCreateSave()): BattleLevelData[] {
    const unlocked = new Set(save.unlockedLevelIds);
    return battleLevelOrder.filter((level) => unlocked.has(level.id));
  }

  getUnlockedWeaponLabels(save: SaveData = this.loadOrCreateSave()): string[] {
    return save.unlockedWeapons.map((weaponId) => getWeaponLabel(weaponId));
  }

  selectLevel(levelId: string): SaveData {
    const save = this.loadOrCreateSave();

    if (!save.unlockedLevelIds.includes(levelId)) {
      return save;
    }

    const updated = {
      ...save,
      currentLevelId: getBattleLevelById(levelId).id,
    };
    this.saveStore.write(updated);
    return updated;
  }

  updateDifficulty(difficulty: Difficulty): SaveData {
    const save = this.loadOrCreateSave();
    const updated = {
      ...save,
      difficulty,
      hasSelectedDifficulty: true,
    };
    this.saveStore.write(updated);
    return updated;
  }

  /** Saves score as it changes mid-battle. Coins wait for finalizeBattle: a failed run earns none. */
  persistRunProgress(progress: { totalScore: number }): void {
    const save = this.loadOrCreateSave();

    if (save.totalScore === progress.totalScore) {
      return;
    }

    this.saveStore.write({
      ...save,
      totalScore: progress.totalScore,
    });
  }

  finalizeBattle(summary: BattleResultSummary): BattleFlowResult {
    const save = this.loadOrCreateSave();
    const currentLevel = getBattleLevelById(save.currentLevelId);
    const baseSave = {
      ...save,
      totalScore: Math.max(save.totalScore, summary.totalScore),
    };

    if (summary.status !== "won") {
      // Lost: the coins picked up this run are forfeit.
      this.saveStore.write(baseSave);

      return {
        nextLevel: currentLevel,
        currentLevel,
        shopUnlocked: false,
        loopedCampaign: false,
      };
    }

    const nextLevelId = getNextBattleLevelId(save.currentLevelId);
    const nextLevel = getBattleLevelById(nextLevelId);
    const loopedCampaign = nextLevelId === battleLevelOrder[0].id && currentLevel.id !== nextLevelId;
    const unlockedLevelIds = mergeCampaignIds(save.unlockedLevelIds, [save.currentLevelId, nextLevelId]);
    const completedLevelIds = mergeCampaignIds(save.completedLevelIds, [save.currentLevelId]);

    this.saveStore.write({
      ...baseSave,
      credits: save.credits + summary.creditsEarned,
      currentLevelId: nextLevelId,
      unlockedLevelIds,
      completedLevelIds,
    });

    return {
      nextLevel,
      currentLevel,
      shopUnlocked: true,
      loopedCampaign,
    };
  }

  purchaseUpgrade(key: UpgradeKey): SaveData {
    const save = this.loadOrCreateSave();

    if (!canPurchaseUpgrade(save, key)) {
      return save;
    }

    const updated = purchaseUpgrade(save, key);
    this.saveStore.write(updated);
    return updated;
  }

  purchaseWeapon(kind: WeaponKind): SaveData {
    const updated = purchaseWeapon(this.loadOrCreateSave(), kind);
    this.saveStore.write(updated);
    return updated;
  }

  upgradeWeapon(kind: WeaponKind): SaveData {
    const updated = purchaseWeaponUpgrade(this.loadOrCreateSave(), kind);
    this.saveStore.write(updated);
    return updated;
  }

  showSaveFiles(model: SaveFilesViewModel): void {
    this.chrome.renderSaveFiles(model);
  }

  showStart(model: StartViewModel): void {
    this.chrome.renderStart(model);
  }

  showShop(model: ShopViewModel): void {
    this.chrome.renderShop(model);
  }

  showLevelSelect(model: LevelSelectViewModel): void {
    this.chrome.renderLevelSelect(model);
  }

  showLevelIntro(model: LevelIntroViewModel): void {
    this.chrome.renderLevelIntro(model);
  }

  showHud(model: HudViewModel): void {
    this.chrome.renderHud(model);
  }

  clearChrome(): void {
    this.chrome.clear();
  }
}

function mergeCampaignIds(existing: string[], additions: string[]): string[] {
  const merged = new Set([...existing, ...additions]);
  return battleLevelOrder.map((level) => level.id).filter((levelId) => merged.has(levelId));
}
