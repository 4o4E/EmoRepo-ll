"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const CHANNEL = "EmoRepo.ll";

contextBridge.exposeInMainWorld(
  "emoRepoLL",
  Object.freeze({
    getConfig: () => ipcRenderer.invoke(`${CHANNEL}.getConfig`),
    updateConfig: (value) => ipcRenderer.invoke(`${CHANNEL}.updateConfig`, value),
    selectRepository: () => ipcRenderer.invoke(`${CHANNEL}.selectRepository`),
    loadRepository: () => ipcRenderer.invoke(`${CHANNEL}.loadRepository`),
    getRepositoryRevision: () => ipcRenderer.invoke(`${CHANNEL}.getRepositoryRevision`),
    recordUse: (identity) => ipcRenderer.invoke(`${CHANNEL}.recordUse`, identity),
    getGitStatus: () => ipcRenderer.invoke(`${CHANNEL}.getGitStatus`),
    syncGit: () => ipcRenderer.invoke(`${CHANNEL}.syncGit`),
    importFile: (request) => ipcRenderer.invoke(`${CHANNEL}.importFile`, request),
    probeImportSource: (request) => ipcRenderer.invoke(`${CHANNEL}.probeImportSource`, request),
    copyImage: (request) => ipcRenderer.invoke(`${CHANNEL}.copyImage`, request),
    openPath: (request) => ipcRenderer.invoke(`${CHANNEL}.openPath`, request),
    setEmoticonLabel: (request) => ipcRenderer.invoke(`${CHANNEL}.setEmoticonLabel`, request),
    setPackIcon: (request) => ipcRenderer.invoke(`${CHANNEL}.setPackIcon`, request),
    setPackCollapsed: (request) => ipcRenderer.invoke(`${CHANNEL}.setPackCollapsed`, request),
    createPackAndMove: (request) => ipcRenderer.invoke(`${CHANNEL}.createPackAndMove`, request),
    createPackAndMoveBatch: (request) => ipcRenderer.invoke(`${CHANNEL}.createPackAndMoveBatch`, request),
    deleteEmoticon: (request) => ipcRenderer.invoke(`${CHANNEL}.deleteEmoticon`, request),
    moveEmoticon: (request) => ipcRenderer.invoke(`${CHANNEL}.moveEmoticon`, request),
    reorderEmoticons: (request) => ipcRenderer.invoke(`${CHANNEL}.reorderEmoticons`, request),
    reorderPacks: (request) => ipcRenderer.invoke(`${CHANNEL}.reorderPacks`, request),
    deleteEmoticonsBatch: (request) => ipcRenderer.invoke(`${CHANNEL}.deleteEmoticonsBatch`, request),
    moveEmoticonsBatch: (request) => ipcRenderer.invoke(`${CHANNEL}.moveEmoticonsBatch`, request),
    renamePack: (request) => ipcRenderer.invoke(`${CHANNEL}.renamePack`, request),
    deletePack: (request) => ipcRenderer.invoke(`${CHANNEL}.deletePack`, request),
    onConfigChanged: (callback) => ipcRenderer.on(`${CHANNEL}.configChanged`, (_event, value) => callback(value)),
    onRepositoryChanged: (callback) => ipcRenderer.on(`${CHANNEL}.repositoryChanged`, (_event, value) => callback(value)),
    onGitStatus: (callback) => ipcRenderer.on(`${CHANNEL}.gitStatus`, (_event, value) => callback(value)),
  }),
);
