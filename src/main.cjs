"use strict";

const { BrowserWindow, dialog, ipcMain, shell } = require("electron");
const { randomBytes } = require("node:crypto");
const { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { performance } = require("node:perf_hooks");
const { copyFileToClipboard } = require("./clipboard.cjs");

const CHANNEL = "EmoRepo.ll";
const pluginInfo = globalThis.LiteLoader?.plugins?.emorepo_ll;
if (!pluginInfo?.path?.data) throw new Error("LiteLoader plugin data path is unavailable for emorepo_ll");

const dataPath = pluginInfo.path.data;
const configPath = join(dataPath, "config.json");
const defaultConfig = Object.freeze({
  repositoryPath: "",
  deviceId: "",
  recentLimit: 30,
  recordUsage: true,
  sortByUsage: true,
  columns: 4,
  panelHeight: 0,
  gitSyncEnabled: false,
  gitSyncIntervalMinutes: 30,
  recentSyncDelayMinutes: 30,
  commitMessage: "Update local emoticons",
});

let config = loadConfig();
let lastSnapshot = null;
let lastSnapshotRevision = "";
let lastSnapshotRoot = "";
let periodicGitTimer = null;
let activeSync = null;
let recentGitTimer = null;
let repositoryGitTimer = null;
let gitSyncState = {
  running: false,
  lastReason: "",
  lastStartedAt: 0,
  lastFinishedAt: 0,
  lastError: "",
  lastResult: null,
};

const coreReady = Promise.all([
  import("./core/path-segment.mjs"),
  import("./core/repository.mjs"),
  import("./core/git-sync.mjs"),
  import("./core/history.mjs"),
]).then(([pathSegment, repository, gitSync, history]) => ({ pathSegment, repository, gitSync, history }));

// Keep repository writes and transaction recovery outside a Git checkout/rebase.
async function repositoryReady() {
  if (activeSync) await activeSync;
  return coreReady;
}

function ensureDataPath() {
  if (!existsSync(dataPath)) mkdirSync(dataPath, { recursive: true });
}

function atomicWriteJson(path, value) {
  ensureDataPath();
  const temporaryPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temporaryPath, path);
}

function validPanelHeight(height) {
  return height === 0 || (Number.isSafeInteger(height) && height >= 160);
}

function sortByUsageEnabled() {
  return config.recordUsage && config.sortByUsage;
}

function normalizeConfig(value) {
  return {
    repositoryPath: typeof value?.repositoryPath === "string" ? value.repositoryPath.trim() : "",
    deviceId: typeof value?.deviceId === "string" ? value.deviceId.trim() : "",
    panelHeight: validPanelHeight(value?.panelHeight) ? value.panelHeight : defaultConfig.panelHeight,
    recordUsage: typeof value?.recordUsage === "boolean" ? value.recordUsage : defaultConfig.recordUsage,
    sortByUsage: typeof value?.sortByUsage === "boolean" ? value.sortByUsage : defaultConfig.sortByUsage,
    recentLimit: Number.isSafeInteger(value?.recentLimit) && value.recentLimit >= 0 && value.recentLimit <= 1000
      ? value.recentLimit
      : defaultConfig.recentLimit,
    columns: Number.isSafeInteger(value?.columns) && value.columns >= 3 && value.columns <= 8
      ? value.columns
      : defaultConfig.columns,
    gitSyncEnabled: value?.gitSyncEnabled === true,
    gitSyncIntervalMinutes:
      Number.isSafeInteger(value?.gitSyncIntervalMinutes) && value.gitSyncIntervalMinutes >= 1 && value.gitSyncIntervalMinutes <= 1440
        ? value.gitSyncIntervalMinutes
        : defaultConfig.gitSyncIntervalMinutes,
    recentSyncDelayMinutes:
      Number.isSafeInteger(value?.recentSyncDelayMinutes) && value.recentSyncDelayMinutes >= 0 && value.recentSyncDelayMinutes <= 1440
        ? value.recentSyncDelayMinutes
        : defaultConfig.recentSyncDelayMinutes,
    commitMessage: typeof value?.commitMessage === "string" && value.commitMessage.trim()
      ? value.commitMessage.trim()
      : defaultConfig.commitMessage,
  };
}

function loadConfig() {
  if (!existsSync(configPath)) return { ...defaultConfig };
  try {
    return normalizeConfig(JSON.parse(readFileSync(configPath, "utf8")));
  } catch (error) {
    console.error("[EmoRepo-ll] failed to read config", error);
    return { ...defaultConfig };
  }
}

function getOrCreateDeviceId() {
  if (config.deviceId) return config.deviceId;
  config.deviceId = `android-${randomBytes(4).toString("hex")}`;
  atomicWriteJson(configPath, config);
  return config.deviceId;
}

async function validateAndSaveConfig(nextValue) {
  if (Object.hasOwn(nextValue || {}, "panelHeight")) {
    if (!validPanelHeight(nextValue.panelHeight)) throw new Error("面板高度应为 0 或至少 160 的整数");
    // 拖动只保存窗口偏好，不重置仓库快照、Git 定时器或待同步的使用记录。
    if (Object.keys(nextValue).length === 1) {
      const next = { ...config, panelHeight: nextValue.panelHeight };
      atomicWriteJson(configPath, next);
      config = next;
      broadcast(`${CHANNEL}.configChanged`, config);
      return config;
    }
  }
  const { pathSegment, history, repository } = await repositoryReady();
  if (Object.hasOwn(nextValue || {}, "recentLimit") && (!Number.isSafeInteger(nextValue.recentLimit) || nextValue.recentLimit < 0 || nextValue.recentLimit > 1000)) {
    throw new Error("recentLimit must be an integer between 0 and 1000");
  }
  if (Object.hasOwn(nextValue || {}, "columns") && (!Number.isSafeInteger(nextValue.columns) || nextValue.columns < 3 || nextValue.columns > 8)) {
    throw new Error("columns must be an integer between 3 and 8");
  }
  if (
    Object.hasOwn(nextValue || {}, "gitSyncIntervalMinutes") &&
    (!Number.isSafeInteger(nextValue.gitSyncIntervalMinutes) || nextValue.gitSyncIntervalMinutes < 1 || nextValue.gitSyncIntervalMinutes > 1440)
  ) {
    throw new Error("gitSyncIntervalMinutes must be an integer between 1 and 1440");
  }
  if (
    Object.hasOwn(nextValue || {}, "recentSyncDelayMinutes") &&
    (!Number.isSafeInteger(nextValue.recentSyncDelayMinutes) || nextValue.recentSyncDelayMinutes < 0 || nextValue.recentSyncDelayMinutes > 1440)
  ) {
    throw new Error("recentSyncDelayMinutes must be an integer between 0 and 1440");
  }
  if (Object.hasOwn(nextValue || {}, "commitMessage") && (typeof nextValue.commitMessage !== "string" || !nextValue.commitMessage.trim())) {
    throw new Error("commitMessage must not be empty");
  }
  const next = normalizeConfig({ ...config, ...nextValue });
  pathSegment.requireSafePathSegment(next.deviceId, "设备 ID");
  const save = () => atomicWriteJson(configPath, next);
  const renamed = config.deviceId && next.deviceId !== config.deviceId && next.repositoryPath && next.repositoryPath === config.repositoryPath;
  let historyChanged = false;
  if (renamed) {
    const current = repository.loadRepositorySnapshot(next.repositoryPath, { migrate: true });
    historyChanged = history.renameDevice(next.repositoryPath, config.deviceId, next.deviceId, next.recentLimit, save) || current.migrated;
  } else save();
  if (config.repositoryPath !== next.repositoryPath || !next.gitSyncEnabled) {
    clearTimeout(recentGitTimer);
    clearTimeout(repositoryGitTimer);
    recentGitTimer = repositoryGitTimer = null;
  }
  config = next;
  if (historyChanged) scheduleRepositoryGitSync();
  invalidateSnapshotCache();
  setupGitTimers();
  broadcast(`${CHANNEL}.configChanged`, toTransport(config));
  return toTransport(config);
}

function toTransport(value, seen = new WeakSet()) {
  if (typeof value === "bigint") {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  }
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => toTransport(item, seen));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toTransport(item, seen)]));
}

function broadcast(channel, payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, payload);
  }
}

async function loadSnapshot() {
  const { repository } = await repositoryReady();
  const startedAt = performance.now();
  let revision = repository.getRepositoryRevision(config.repositoryPath);
  const revisionFinishedAt = performance.now();
  const cacheHit = Boolean(
    lastSnapshot
    && lastSnapshotRoot === config.repositoryPath
    && lastSnapshotRevision === revision,
  );
  if (cacheHit) {
    console.log("[EmoRepo-ll] repository snapshot cache hit", {
      revisionMs: Math.round((revisionFinishedAt - startedAt) * 10) / 10,
      counts: lastSnapshot.counts,
    });
    return { ...toTransport(lastSnapshot), repositoryRevision: lastSnapshotRevision };
  }
  lastSnapshot = repository.loadRepositorySnapshot(config.repositoryPath, { includeUsage: sortByUsageEnabled() });
  if (lastSnapshot.migrated) scheduleRepositoryGitSync();
  revision = repository.getRepositoryRevision(config.repositoryPath);
  lastSnapshotRoot = config.repositoryPath;
  lastSnapshotRevision = revision;
  console.log("[EmoRepo-ll] repository snapshot loaded", {
    revisionMs: Math.round((revisionFinishedAt - startedAt) * 10) / 10,
    loadMs: Math.round((performance.now() - revisionFinishedAt) * 10) / 10,
    counts: lastSnapshot.counts,
  });
  return { ...toTransport(lastSnapshot), repositoryRevision: lastSnapshotRevision };
}

function invalidateSnapshotCache() {
  lastSnapshot = null;
  lastSnapshotRevision = "";
  lastSnapshotRoot = "";
}

function getGitSyncState(extra = {}) {
  return toTransport({ ...gitSyncState, ...extra });
}

async function refreshGitStatus() {
  if (!config.repositoryPath) return getGitSyncState({ available: false });
  try {
    const { gitSync } = await coreReady;
    const status = await gitSync.getGitRepositoryStatus(config.repositoryPath);
    return getGitSyncState(status);
  } catch (error) {
    return getGitSyncState({ available: false, lastError: error?.message || String(error) });
  }
}

function runGitSync(reason, options) {
  if (activeSync) return activeSync;
  activeSync = performGitSync(reason, options).finally(() => { activeSync = null; });
  return activeSync;
}

async function performGitSync(reason, { force = false } = {}) {
  if ((!config.gitSyncEnabled && !force) || !config.repositoryPath) {
    return getGitSyncState({ skipped: true, reason: "disabled-or-unconfigured" });
  }
  gitSyncState = {
    ...gitSyncState,
    running: true,
    lastReason: reason,
    lastStartedAt: Date.now(),
    lastError: "",
  };
  broadcast(`${CHANNEL}.gitStatus`, getGitSyncState());
  try {
    const { gitSync, repository } = await coreReady;
    const result = await gitSync.syncGitRepository(config.repositoryPath, {
      commitMessage: config.commitMessage,
      deferUsage: reason === "periodic" && Boolean(recentGitTimer),
    });
    gitSyncState = {
      ...gitSyncState,
      running: false,
      lastFinishedAt: Date.now(),
      lastError: "",
      lastResult: result,
    };
    if (recentGitTimer && !result.deferred) {
      clearTimeout(recentGitTimer);
      recentGitTimer = null;
    }
    let repositoryChanged = true;
    if (lastSnapshot && lastSnapshotRoot === config.repositoryPath) {
      try {
        repositoryChanged = repository.getRepositoryRevision(config.repositoryPath) !== lastSnapshotRevision;
      } catch {
        repositoryChanged = true;
      }
    }
    if (repositoryChanged) {
      invalidateSnapshotCache();
      broadcast(`${CHANNEL}.repositoryChanged`, { reason: "git-sync" });
    }
    return getGitSyncState({ success: true, ...result.status, repositoryChanged });
  } catch (error) {
    gitSyncState = {
      ...gitSyncState,
      running: false,
      lastFinishedAt: Date.now(),
      lastError: error?.message || String(error),
      lastResult: error?.details || null,
    };
    console.error("[EmoRepo-ll] Git sync failed", error);
    return getGitSyncState({ success: false });
  } finally {
    broadcast(`${CHANNEL}.gitStatus`, getGitSyncState());
  }
}

function setupGitTimers() {
  if (periodicGitTimer) clearInterval(periodicGitTimer);
  periodicGitTimer = null;
  if (!config.gitSyncEnabled || !config.repositoryPath) return;
  periodicGitTimer = setInterval(
    () => runGitSync("periodic"),
    config.gitSyncIntervalMinutes * 60 * 1000,
  );
  periodicGitTimer.unref?.();
}

function scheduleRecentGitSync() {
  if (!config.gitSyncEnabled || !config.repositoryPath || recentGitTimer) return;
  recentGitTimer = setTimeout(() => {
    recentGitTimer = null;
    if (activeSync) activeSync.then(() => runGitSync("recent-use"));
    else runGitSync("recent-use");
  }, config.recentSyncDelayMinutes * 60 * 1000);
  recentGitTimer.unref?.();
}

function scheduleRepositoryGitSync() {
  if (!config.gitSyncEnabled || !config.repositoryPath) return;
  if (repositoryGitTimer) clearTimeout(repositoryGitTimer);
  repositoryGitTimer = setTimeout(() => {
    repositoryGitTimer = null;
    runGitSync("repository-change");
  }, 3000);
  repositoryGitTimer.unref?.();
}

function repositoryMutationCompleted(reason, result) {
  invalidateSnapshotCache();
  scheduleRepositoryGitSync();
  broadcast(`${CHANNEL}.repositoryChanged`, { reason, result: toTransport(result) });
  return toTransport(result);
}

ipcMain.handle(`${CHANNEL}.getConfig`, async () => {
  getOrCreateDeviceId();
  return toTransport(config);
});

ipcMain.handle(`${CHANNEL}.updateConfig`, async (_event, value) => validateAndSaveConfig(value));

ipcMain.handle(`${CHANNEL}.selectRepository`, async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(owner || undefined, {
    title: "选择 EmoRepo 仓库",
    properties: ["openDirectory"],
    defaultPath: config.repositoryPath || undefined,
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true, path: config.repositoryPath };
  await validateAndSaveConfig({ repositoryPath: result.filePaths[0] });
  return { canceled: false, path: config.repositoryPath };
});

ipcMain.handle(`${CHANNEL}.loadRepository`, async () => loadSnapshot());

ipcMain.handle(`${CHANNEL}.getRepositoryRevision`, async () => {
  const { repository } = await repositoryReady();
  return repository.getRepositoryRevision(config.repositoryPath);
});

ipcMain.handle(`${CHANNEL}.getGitStatus`, async () => refreshGitStatus());

ipcMain.handle(`${CHANNEL}.syncGit`, async () => runGitSync("manual", { force: true }));

ipcMain.handle(`${CHANNEL}.importFile`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const result = repository.importEmoticonFile(
    config.repositoryPath,
    request?.sourcePath,
    request?.targetPack,
    Date.now(),
  );
  return repositoryMutationCompleted("import", result);
});

ipcMain.handle(`${CHANNEL}.probeImportSource`, (_event, request) => {
  if (typeof request?.sourcePath !== "string" || !request.sourcePath) return { ready: false };
  try {
    const source = statSync(request.sourcePath);
    return { ready: source.isFile() && source.size > 0 };
  } catch {
    return { ready: false };
  }
});

ipcMain.handle(`${CHANNEL}.copyImage`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const current = repository.loadRepositorySnapshot(config.repositoryPath);
  const pack = current.packs.find((candidate) => candidate.name === request?.package);
  const path = pack?.items.find((item) => item.name === request?.name)?.path;
  if (!path) throw new Error("表情不存在");
  await copyFileToClipboard(path);
  return { success: true };
});

ipcMain.handle(`${CHANNEL}.openPath`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const current = repository.loadRepositorySnapshot(config.repositoryPath);
  const pack = current.packs.find((candidate) => candidate.name === request?.package);
  if (!pack) throw new Error("表情包不存在");
  const target = request?.name ? pack.items.find((item) => item.name === request.name)?.path : pack.path;
  if (!target) throw new Error("表情不存在");
  if (request?.name) shell.showItemInFolder(target);
  else {
    const error = await shell.openPath(target);
    if (error) throw new Error(error);
  }
  return { success: true };
});

ipcMain.handle(`${CHANNEL}.setEmoticonLabel`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted("edit-label",
    repository.setEmoticonLabel(config.repositoryPath, request?.package, request?.name, request?.label));
});

ipcMain.handle(`${CHANNEL}.setPackIcon`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "set-pack-icon",
    repository.setPackIcon(config.repositoryPath, request?.package, request?.md5 ?? null),
  );
});

ipcMain.handle(`${CHANNEL}.setPackCollapsed`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "set-pack-collapsed",
    repository.setPackCollapsed(config.repositoryPath, request?.package, request?.collapsed === true),
  );
});

ipcMain.handle(`${CHANNEL}.createPackAndMove`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  repository.createPack(config.repositoryPath, request?.targetPackage);
  let result;
  try {
    result = repository.moveEmoticon(
      config.repositoryPath,
      request?.sourcePackage,
      request?.name,
      request?.targetPackage,
      getOrCreateDeviceId(),
    );
  } catch (error) {
    try { repository.deletePack(config.repositoryPath, request?.targetPackage); } catch (rollbackError) {
      console.error("[EmoRepo-ll] failed to roll back newly created pack", rollbackError);
    }
    throw error;
  }
  return repositoryMutationCompleted("create-pack-and-move", result);
});

ipcMain.handle(`${CHANNEL}.deleteEmoticon`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "delete-emoticon",
    repository.deleteEmoticon(config.repositoryPath, request?.package, request?.name, getOrCreateDeviceId()),
  );
});

ipcMain.handle(`${CHANNEL}.moveEmoticon`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "move-emoticon",
    repository.moveEmoticon(
      config.repositoryPath,
      request?.sourcePackage,
      request?.name,
      request?.targetPackage,
      getOrCreateDeviceId(),
    ),
  );
});

ipcMain.handle(`${CHANNEL}.reorderEmoticons`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "reorder-emoticons",
    repository.reorderEmoticons(config.repositoryPath, request?.package, request?.md5Order),
  );
});

ipcMain.handle(`${CHANNEL}.reorderPacks`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "reorder-packs",
    repository.reorderPacks(config.repositoryPath, request?.packOrder),
  );
});

function normalizeBatchItems(items) {
  if (!Array.isArray(items) || items.length === 0) throw new Error("没有选择表情");
  if (items.length > 1000) throw new Error("单次批量操作最多支持 1000 个表情");
  const unique = new Map();
  items.forEach((item) => {
    const packageName = typeof item?.package === "string" ? item.package : "";
    const name = typeof item?.name === "string" ? item.name : "";
    if (!packageName || !name) throw new Error("批量操作包含无效的表情标识");
    unique.set(`${packageName}\u0000${name}`, { package: packageName, name });
  });
  return Array.from(unique.values());
}

ipcMain.handle(`${CHANNEL}.createPackAndMoveBatch`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const items = normalizeBatchItems(request?.items);
  const result = repository.createPackAndMoveEmoticons(
    config.repositoryPath, request?.targetPackage, items, getOrCreateDeviceId(),
  );
  if (!result.succeeded) return toTransport(result);
  return repositoryMutationCompleted("create-pack-and-move-batch", result);
});

ipcMain.handle(`${CHANNEL}.deleteEmoticonsBatch`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const items = normalizeBatchItems(request?.items);
  const deviceId = getOrCreateDeviceId();
  const results = [];
  for (const item of items) {
    try {
      repository.deleteEmoticon(config.repositoryPath, item.package, item.name, deviceId);
      results.push({ ...item, success: true });
    } catch (error) {
      results.push({ ...item, success: false, error: error?.message || String(error) });
    }
  }
  const result = {
    success: results.every((item) => item.success),
    succeeded: results.filter((item) => item.success).length,
    failed: results.filter((item) => !item.success).length,
    results,
  };
  return result.succeeded
    ? repositoryMutationCompleted("delete-emoticons-batch", result)
    : toTransport(result);
});

ipcMain.handle(`${CHANNEL}.moveEmoticonsBatch`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const items = normalizeBatchItems(request?.items);
  const targetPackage = request?.targetPackage;
  const deviceId = getOrCreateDeviceId();
  const results = [];
  for (const item of items) {
    if (item.package === targetPackage) {
      results.push({ ...item, success: true, skipped: true });
      continue;
    }
    try {
      repository.moveEmoticon(config.repositoryPath, item.package, item.name, targetPackage, deviceId);
      results.push({ ...item, success: true, skipped: false });
    } catch (error) {
      results.push({ ...item, success: false, skipped: false, error: error?.message || String(error) });
    }
  }
  const result = {
    success: results.every((item) => item.success),
    succeeded: results.filter((item) => item.success && !item.skipped).length,
    skipped: results.filter((item) => item.skipped).length,
    failed: results.filter((item) => !item.success).length,
    results,
  };
  return result.succeeded
    ? repositoryMutationCompleted("move-emoticons-batch", result)
    : toTransport(result);
});

ipcMain.handle(`${CHANNEL}.renamePack`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "rename-pack",
    repository.renamePack(config.repositoryPath, request?.oldName, request?.newName, getOrCreateDeviceId()),
  );
});

ipcMain.handle(`${CHANNEL}.deletePack`, async (_event, request) => {
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted("delete-pack", repository.deletePack(config.repositoryPath, request?.package, getOrCreateDeviceId()));
});

ipcMain.handle(`${CHANNEL}.recordUse`, async (_event, identity) => {
  const usedAt = Date.now();
  const { repository } = await repositoryReady();
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const root = config.repositoryPath;
  const cached = lastSnapshot && lastSnapshotRoot === root && repository.getRepositoryRevision(root) === lastSnapshotRevision;
  const result = repository.recordRecentUse(root, getOrCreateDeviceId(), config.recentLimit,
    identity?.package, identity?.name, usedAt, config.recordUsage);
  if (!result.recorded) return toTransport(result);
  scheduleRecentGitSync();
  if (cached) {
    const history = repository.loadRepositoryHistory(root, lastSnapshot, sortByUsageEnabled());
    lastSnapshot.recent = history.recent;
    lastSnapshot.usage = history.usage;
    lastSnapshot.counts.recentFiles = lastSnapshot.recent.files.length;
    lastSnapshot.counts.recentRecords = lastSnapshot.recent.records.length;
    lastSnapshotRevision = repository.getRepositoryRevision(root);
  } else invalidateSnapshotCache();
  broadcast(`${CHANNEL}.repositoryChanged`, {
    reason: "recent-use",
    recent: lastSnapshot ? toTransport(lastSnapshot.recent) : null,
    usage: sortByUsageEnabled() ? lastSnapshot?.usage : undefined,
    repositoryRevision: lastSnapshotRevision,
  });
  return toTransport(result);
});

console.log("[EmoRepo-ll] main process initialized", { dataPath, configPath });

setupGitTimers();
setTimeout(() => runGitSync("startup"), 2000).unref?.();

module.exports = {};
