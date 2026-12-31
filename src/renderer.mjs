import { selectRecentlyAddedItems } from "./core/recently-added.mjs";
import { rankUsage } from "./core/usage.mjs";

const TOOLBAR_ID = "emorepo-ll-toolbar-button";
const PANEL_ID = "emorepo-ll-panel";
const STYLE_ID = "emorepo-ll-style";
const RECENT_GROUP_ID = "__recent__";
const RECENTLY_ADDED_GROUP_ID = "__recently_added__";
const RECENTLY_ADDED_LIMIT = 20;
const toolbarSelectors = [
  "#func-bar-shortcuts-left",
  ".chat-func-bar .func-bar:first-child",
  ".chat-func-bar .func-bar-native:first-child",
];
const LOCAL_EMOTICON_ICON = `<svg viewBox="0 0 200 200" aria-hidden="true">
  <path fill="currentColor" d="M185 190H15c-8.3 0-15-6.7-15-14.9V24.9C0 16.7 6.7 10 15 10h87.7c8.3 0 15 6.7 15 14.9v13.3c0 2.8 2.2 5 5 5H185c8.3 0 15 6.7 15 14.9v116.9c0 8.2-6.7 14.9-15 14.9ZM20 24.6c-2.6 0-4.7 2.1-4.7 4.7v141.5c0 2.6 2.1 4.7 4.7 4.7h160c2.6 0 4.7-2.1 4.7-4.7V60.6c0-2.6-2.1-4.7-4.7-4.7h-59.6c-7.8 0-15.1-6.3-15.1-14.1V29.3c0-2.6-2.1-4.7-4.7-4.7H20Z"/>
  <path fill="currentColor" d="M51.3 134.5a69 69 0 0 0 97.5 0 7.35 7.35 0 0 0-10.4-10.4 54.2 54.2 0 0 1-76.6 0 7.35 7.35 0 0 0-10.5 10.4ZM65.3 95.8a11.5 11.5 0 1 0 0-23 11.5 11.5 0 0 0 0 23ZM134.6 95.8a11.5 11.5 0 1 0 0-23 11.5 11.5 0 0 0 0 23Z"/>
</svg>`;
const PANEL_ACTIONS = {
  sync: ["同步 Git", "M20 10a8 8 0 0 0-14-3L4 9m0-5v5h5M4 14a8 8 0 0 0 14 3l2-2m0 5v-5h-5"],
  edit: ["编辑", "M4 15.5 16.5 3a2.12 2.12 0 0 1 3 0L21 4.5a2.12 2.12 0 0 1 0 3L8.5 20 3 21l1-5.5ZM14 5.5l4.5 4.5"],
  move: ["移动所选表情", "M11 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v2M12 16h9m-4-4 4 4-4 4"],
  delete: ["删除所选表情", "M3 6h18M9 6V3h6v3M5 6l1 13q0 2 2 2h8q2 0 2-2l1-13M10 10v7m4-7v7"],
  complete: ["完成", "m4 12 5 5L20 6"],
  cancel: ["取消", "m5 5 14 14M19 5 5 19"],
  busy: ["处理中", "M21 12a9 9 0 1 1-9-9"],
};
const MESSAGE_MENU_LABELS = new Set(["复制", "转发", "收藏", "多选", "引用", "回复", "撤回", "删除", "+1"]);
const CONTEXT_LIFETIME_MS = 2000;
const IMAGE_RELEASE_DELAY_MS = 900;
const NAVIGATION_SETTLE_MS = 250;

let config = null;
let snapshot = null;
let renderedSnapshot = null;
let panel = null;
let toolbarButton = null;
let activePackName = "";
let usageRanking = null;
let ensureScheduled = false;
let activePackSyncTimer = null;
let pendingImageContext = null;
let pendingContextTimer = null;
const menuImageContexts = new WeakMap();
let panelResizeObserver = null;
let emoticonPreview = null;
let emoticonPreviewTimer = null;
let contextTarget = null;
let contextPoint = null;
let toastTimer = null;
let multiSelectMode = false;
const selectedItems = new Map();
const editOriginalOrders = new Map();
const editDraftOrders = new Map();
let editOriginalPackOrder = [];
let editDraftPackOrder = [];
let editPreviousActivePackName = "";
let editScrollAnchor = null;
let dragState = null;
let suppressItemClick = false;
let packDragState = null;
let suppressTabClick = false;
let editSaveInFlight = false;
const pendingReorderPackages = new Set();
let internalRepositoryMutationReason = "";
let pendingJumpPackName = "";
let pendingJumpUntil = 0;
let pendingJumpScrollTop = 0;
let transparentDragImage = null;
let importPickerEscapePending = false;
let recentUseInFlight = false;
let panelContentDirty = true;
let panelRefreshPromise = null;
let panelRevisionCheckPromise = null;
let imageVisibilityObserver = null;
let railImageVisibilityObserver = null;
let folderHydrationObserver = null;
const imageReleaseTimers = new Map();
let imagePreloadRoot = null;
let imagePreloadMargin = 0;
let railPreloadRoot = null;
let railPreloadMargin = 0;
let panelWarmupHandle = null;
let navigationSettleTimer = null;
let panelOpenedAt = 0;
let folderPositionFrame = 0;
let folderPositions = [];
let activeTabElement = null;
let dropIndicatorItem = null;
let cachedVirtualGroupsSnapshot = null;
let cachedVirtualGroups = [];
const folderElements = new Map();
const tabElements = new Map();
const folderGroups = new Map();

function log(type, payload = {}) {
  console.log(`[EmoRepo-ll][${type}]`, payload);
}

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    #${TOOLBAR_ID} { display: flex; align-items: center; flex: 0 0 auto; }
    #${TOOLBAR_ID} .er-toolbar-action { width: 32px; height: 32px; box-sizing: border-box; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; color: var(--icon_primary, currentColor); cursor: pointer; outline: none; }
    #${TOOLBAR_ID} .er-toolbar-action:hover { color: var(--brand_standard, currentColor); background: var(--overlay_hover, color-mix(in srgb, currentColor 9%, transparent)); }
    #${TOOLBAR_ID} .er-toolbar-action:active { background: var(--overlay_pressed, color-mix(in srgb, currentColor 14%, transparent)); }
    #${TOOLBAR_ID} .er-toolbar-action:focus-visible { box-shadow: 0 0 0 2px var(--brand_standard, #0099ff); }
    #${TOOLBAR_ID} .er-toolbar-icon { width: 18px; height: 18px; display: block; }
    #${TOOLBAR_ID} .er-toolbar-icon svg { width: 100%; height: 100%; display: block; }
    #${PANEL_ID} { position: absolute; z-index: 10020; display: grid; grid-template-rows: 48px minmax(0, 1fr); box-sizing: border-box; overflow: hidden; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 14px; background: color-mix(in srgb, var(--background-color-cb, var(--bg_top_standard, #fff)) 92%, transparent); color: var(--text_primary, #111); box-shadow: 0 18px 48px rgb(0 0 0 / 24%); backdrop-filter: blur(18px); opacity: 0; pointer-events: none; transform: translateY(10px) scale(.97); transform-origin: left bottom; transition: opacity 150ms ease, transform 150ms ease; }
    #${PANEL_ID}[data-open="true"] { opacity: 1; pointer-events: auto; transform: translateY(0) scale(1); }
    #${PANEL_ID}[data-warming="true"] { visibility: hidden; }
    #${PANEL_ID} .er-panel-header { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 8px 10px 8px 14px; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    #${PANEL_ID} .er-resize { position: absolute; z-index: 4; inset: 0 10px auto; height: 9px; cursor: ns-resize; touch-action: none; user-select: none; }
    #${PANEL_ID} .er-resize::after { content: ""; display: block; width: 40px; height: 3px; margin: 3px auto; border-radius: 4px; background: currentColor; opacity: .25; }
    #${PANEL_ID} .er-resize:is(:hover,:active,:focus-visible)::after { background: var(--brand_standard, #0099ff); opacity: 1; }
    #${PANEL_ID} .er-heading { min-width: 0; flex: 1 1 auto; }
    #${PANEL_ID} .er-title { overflow: hidden; font-size: 15px; font-weight: 650; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
    #${PANEL_ID} .er-pack-title { overflow: hidden; color: var(--text_secondary, color-mix(in srgb, currentColor 65%, transparent)); font-size: 11px; line-height: 14px; text-overflow: ellipsis; white-space: nowrap; }
    #${PANEL_ID} .er-panel-header button { display: grid; place-items: center; width: 30px; height: 30px; flex: none; padding: 0; border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
    #${PANEL_ID} .er-panel-header button:hover:not(:disabled) { background: var(--overlay_hover, color-mix(in srgb, currentColor 9%, transparent)); }
    #${PANEL_ID} .er-panel-header button:focus-visible { outline: 2px solid var(--brand_standard, #0099ff); }
    #${PANEL_ID} .er-panel-header button:disabled { cursor: default; opacity: .42; }
    #${PANEL_ID} .er-panel-header button[data-icon="busy"] svg { animation: emorepo-spin 1s linear infinite; }
    @keyframes emorepo-spin { to { transform: rotate(360deg); } }
    #${PANEL_ID} .er-panel-header .er-edit-complete { color: var(--brand_standard, #0099ff); }
    #${PANEL_ID} .er-panel-header .er-batch-delete { color: var(--error_standard, #ff5c5c); }
    #${PANEL_ID} .er-edit-count { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--text_secondary, currentColor); font-size: 11px; white-space: nowrap; }
    #${PANEL_ID}[data-compact="true"] .er-panel-header { gap: 3px; padding-inline: 8px; }
    #${PANEL_ID} [hidden] { display: none !important; }
    #${PANEL_ID}[data-multi-select="true"] .er-sync { display: none; }
    #${PANEL_ID}[data-multi-select="true"] :is(.er-recent-slot, .er-folder[data-virtual="true"]) { display: none; }
    #${PANEL_ID} .er-panel-body { --er-cover: 56px; display: grid; grid-template-columns: minmax(0, 1fr) calc(var(--er-cover) + 8px); min-height: 0; }
    #${PANEL_ID} .er-content { min-width: 0; min-height: 0; overflow-x: hidden; overflow-y: auto; overflow-anchor: none; scroll-behavior: smooth; }
    #${PANEL_ID} .er-sidebar { min-width: 0; min-height: 0; display: flex; flex-direction: column; border-left: 1px solid color-mix(in srgb, currentColor 12%, transparent); background: color-mix(in srgb, currentColor 4%, transparent); }
    #${PANEL_ID} .er-recent-slot:empty { display: none; }
    #${PANEL_ID} .er-recent-slot, #${PANEL_ID} .er-tabs { display: flex; flex-direction: column; gap: 1px; overflow-x: hidden; overflow-y: auto; scrollbar-width: none; }
    #${PANEL_ID} .er-recent-slot { flex: none; max-height: calc(100% - var(--er-cover) - 6px); box-sizing: border-box; border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
    #${PANEL_ID} .er-tabs { flex: 1; min-height: 0; }
    #${PANEL_ID} .er-tab { position: relative; width: 100%; height: calc(var(--er-cover) + 6px); flex: none; border: 0; border-radius: 7px; padding: 0; overflow: hidden; background: transparent; color: inherit; cursor: pointer; }
    #${PANEL_ID}[data-multi-select="true"] .er-tabs > .er-tab { touch-action: none; user-select: none; -webkit-user-select: none; }
    #${PANEL_ID} .er-tab[data-dragging="true"] { opacity: .4; outline: 2px dashed var(--brand_standard, #0099ff); outline-offset: -2px; }
    #${PANEL_ID} .er-tab:hover, #${PANEL_ID} .er-tab[data-active="true"] { background: color-mix(in srgb, currentColor 9%, transparent); }
    #${PANEL_ID} .er-tab[data-active="true"]::before { content: ""; position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 3px; height: 30px; border-radius: 9px; background: var(--brand_standard, #0099ff); }
    #${PANEL_ID} .er-tab-image, #${PANEL_ID} .er-tab-fallback, #${PANEL_ID} .er-tab[data-collapsed="true"]::after { width: var(--er-cover); height: var(--er-cover); margin: 3px auto; display: block; border-radius: 8px; background: rgb(0 0 0 / 8%); object-fit: cover; pointer-events: none; }
    #${PANEL_ID} .er-tab[data-collapsed="true"]::after { content: ""; position: absolute; inset: 0; background: rgb(128 128 128 / 50%); }
    #${PANEL_ID} img[data-src] { opacity: 0; transition: opacity 100ms ease; }
    #${PANEL_ID} img[data-src][data-loaded="true"] { opacity: 1; }
    #${PANEL_ID} .er-tab-fallback { display: grid; place-items: center; font-size: 19px; }
    #${PANEL_ID} .er-tab-label { position: absolute; z-index: 1; inset: auto 2px 5px; overflow: hidden; color: #fff; font-size: 12px; font-weight: 650; line-height: 18px; text-align: center; text-overflow: ellipsis; paint-order: stroke fill; -webkit-text-stroke: 1.6px rgb(0 0 0 / 85%); text-shadow: 0 1px 2px #000, 0 0 4px #000, 0 1px 5px #000; white-space: nowrap; pointer-events: none; }
    #${PANEL_ID} .er-status { padding: 14px; white-space: pre-wrap; overflow: auto; }
    #${PANEL_ID} .er-folder { padding: 0 6px 8px; }
    #${PANEL_ID} .er-folder-title { position: sticky; top: 0; z-index: 2; display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 6px 2px 5px; background: color-mix(in srgb, var(--background-color-cb, var(--bg_top_standard, #fff)) 86%, transparent); color: var(--text_primary, currentColor); font-size: 13px; font-weight: 650; backdrop-filter: blur(12px); }
    #${PANEL_ID} .er-folder-count { color: var(--text_secondary, color-mix(in srgb, currentColor 60%, transparent)); font-size: 11px; font-weight: 400; }
    #${PANEL_ID} .er-grid { display: grid; grid-template-columns: repeat(var(--emorepo-columns, 4), minmax(0, 1fr)); align-content: start; gap: 6px; }
    #${PANEL_ID} .er-grid-placeholder { width: 100%; min-height: 1px; border-radius: 9px; background: linear-gradient(110deg, transparent 30%, color-mix(in srgb, currentColor 4%, transparent) 45%, transparent 60%); background-size: 220% 100%; animation: emorepo-placeholder 1.8s ease-in-out infinite; }
    #${PANEL_ID} .er-item { position: relative; width: 100%; min-width: 0; aspect-ratio: 1; box-sizing: border-box; overflow: hidden; border: 0; border-radius: 9px; background: color-mix(in srgb, currentColor 4%, transparent); cursor: pointer; padding: 4px; }
    #${PANEL_ID} .er-item:hover { background: color-mix(in srgb, currentColor 9%, transparent); }
    #${PANEL_ID} .er-item[data-selected="true"] { background: color-mix(in srgb, var(--brand_standard, #0099ff) 20%, transparent); box-shadow: inset 0 0 0 2px var(--brand_standard, #0099ff); }
    #${PANEL_ID} .er-item[data-selected="true"]::after { content: "✓"; position: absolute; top: 5px; right: 5px; width: 18px; height: 18px; display: grid; place-items: center; border-radius: 50%; background: var(--brand_standard, #0099ff); color: #fff; font-size: 12px; font-weight: 700; }
    #${PANEL_ID} .er-item[data-dragging="true"] { opacity: .35; }
    #${PANEL_ID} .er-item[data-drop-position]::before { content: ""; position: absolute; z-index: 3; top: 6px; bottom: 6px; width: 3px; border-radius: 3px; background: var(--brand_standard, #0099ff); box-shadow: 0 0 0 1px color-mix(in srgb, var(--background-color-cb, #fff) 72%, transparent); }
    #${PANEL_ID} .er-item[data-drop-position="before"]::before { left: -3px; }
    #${PANEL_ID} .er-item[data-drop-position="after"]::before { right: -3px; }
    #${PANEL_ID} .er-item img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; user-select: none; -webkit-user-drag: none; }
    #${PANEL_ID}[data-compact="true"] .er-panel-body { --er-cover: 48px; }
    .emorepo-ll-emoticon-preview { position: absolute; z-index: 10030; display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 14px; background: color-mix(in srgb, var(--background-color-cb, var(--bg_top_standard, #fff)) 92%, transparent); color: var(--text_primary, #111); box-shadow: 0 12px 32px rgb(0 0 0 / 22%); backdrop-filter: blur(18px); opacity: 0; pointer-events: none; transform: scale(.96); transition: opacity 120ms ease, transform 120ms ease; }
    .emorepo-ll-emoticon-preview[data-open="true"] { opacity: 1; transform: scale(1); }
    .emorepo-ll-emoticon-preview[data-placement="above"] { transform-origin: center bottom; }
    .emorepo-ll-emoticon-preview[data-placement="below"] { transform-origin: center top; }
    .emorepo-ll-emoticon-preview img { flex: 1; width: 100%; box-sizing: border-box; padding: 8px; min-height: 0; object-fit: contain; user-select: none; -webkit-user-drag: none; }
    .emorepo-ll-emoticon-preview span:not(:empty) { flex: none; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; max-height: 50%; box-sizing: border-box; overflow: hidden; padding: 5px 10px; background: rgb(18 22 30 / 75%); color: #fff; overflow-wrap: anywhere; text-align: center; font-size: 13px; line-height: 18px; }
    .emorepo-ll-settings { --er-control-bg: var(--bg_top_light, var(--fill_light_primary, Canvas)); --er-panel-bg: var(--fill_light_primary, var(--bg_bottom_standard, Canvas)); --er-border: var(--border_dark, color-mix(in srgb, currentColor 18%, transparent)); width: 100%; box-sizing: border-box; color: var(--text_primary, CanvasText); }
    @keyframes emorepo-placeholder { from { background-position: 100% 0; } to { background-position: -100% 0; } }
    @media (prefers-reduced-motion: reduce) { #${PANEL_ID} .er-grid-placeholder { animation: none; } }
    .emorepo-ll-settings setting-section { display: block; margin-bottom: 20px; }
    .emorepo-ll-settings setting-panel { overflow: hidden; }
    .emorepo-ll-settings .er-settings-list { padding: 0 16px; background: var(--er-panel-bg); border-radius: 8px; }
    .emorepo-ll-settings .er-setting-row { min-height: 64px; display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 12px 0; box-sizing: border-box; border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
    .emorepo-ll-settings .er-setting-row:last-child { border-bottom: 0; }
    .emorepo-ll-settings .er-setting-row--path { align-items: flex-start; flex-direction: column; gap: 10px; }
    .emorepo-ll-settings .er-setting-copy { min-width: 0; display: grid; gap: 3px; }
    .emorepo-ll-settings .er-setting-title { color: var(--text_primary, CanvasText); font-size: 14px; line-height: 20px; }
    .emorepo-ll-settings .er-setting-description { color: var(--text_secondary, color-mix(in srgb, currentColor 65%, transparent)); font-size: 12px; line-height: 18px; }
    .emorepo-ll-settings .er-path-row { width: 100%; display: flex; gap: 8px; }
    .emorepo-ll-settings input[type="text"], .emorepo-ll-settings input[type="number"] { width: min(260px, 42vw); min-width: 0; height: 32px; box-sizing: border-box; padding: 5px 9px; border: 1px solid var(--er-border); border-radius: 6px; outline: none; background: var(--er-control-bg); color: var(--text_primary, CanvasText); font: inherit; }
    .emorepo-ll-settings .er-path-row input { width: auto; flex: 1; }
    .emorepo-ll-settings input:focus { border-color: var(--brand_standard, #0099ff); box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand_standard, #0099ff) 20%, transparent); }
    .emorepo-ll-settings input:disabled { opacity: .45; cursor: not-allowed; }
    .emorepo-ll-settings button { min-height: 32px; box-sizing: border-box; padding: 5px 13px; border: 1px solid var(--fill_standard_primary, var(--er-border)); border-radius: 6px; background: transparent; color: var(--text_primary, CanvasText); font: inherit; cursor: pointer; }
    .emorepo-ll-settings button:hover { background: var(--overlay_hover, color-mix(in srgb, currentColor 9%, transparent)); }
    .emorepo-ll-settings button:active { background: var(--overlay_pressed, color-mix(in srgb, currentColor 14%, transparent)); }
    .emorepo-ll-settings .er-switch { position: relative; width: 34px; height: 20px; flex: 0 0 auto; }
    .emorepo-ll-settings .er-switch input { position: absolute; opacity: 0; pointer-events: none; }
    .emorepo-ll-settings .er-switch-track { position: absolute; inset: 0; border-radius: 12px; background: var(--fill_standard_primary, #8b8f96); transition: background .18s ease; cursor: pointer; }
    .emorepo-ll-settings .er-switch-track::after { content: ""; position: absolute; width: 14px; height: 14px; left: 3px; top: 3px; border-radius: 50%; background: var(--icon_white, #fff); box-shadow: 0 1px 4px rgb(0 0 0 / 22%); transition: transform .18s ease; }
    .emorepo-ll-settings .er-switch input:disabled + .er-switch-track { cursor: not-allowed; opacity: .4; }
    .emorepo-ll-settings .er-switch input:checked + .er-switch-track { background: var(--brand_standard, #0099ff); }
    .emorepo-ll-settings .er-switch input:checked + .er-switch-track::after { transform: translateX(14px); }
    .emorepo-ll-settings .er-switch input:focus-visible + .er-switch-track { box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand_standard, #0099ff) 30%, transparent); }
    .emorepo-ll-settings .er-git-fields[data-disabled="true"] { opacity: .58; }
    .emorepo-ll-settings .er-settings-footer { display: flex; align-items: center; gap: 14px; padding: 2px 16px 8px; }
    .emorepo-ll-settings .er-message { min-height: 20px; color: var(--text_secondary, currentColor); white-space: pre-wrap; }
    .emorepo-ll-settings .er-message[data-kind="success"] { color: var(--success_standard, #2da44e); }
    .emorepo-ll-settings .er-message[data-kind="error"] { color: var(--error_standard, #d1242f); }
    body.q-theme-tokens-dark .emorepo-ll-settings { --er-control-bg: var(--bg_top_light, #292b2f); --er-panel-bg: var(--fill_light_primary, #232529); --er-border: var(--border_dark, rgb(255 255 255 / 15%)); color-scheme: dark; }
    .emorepo-ll-picker-backdrop { position: fixed; inset: 0; z-index: 10040; display: grid; place-items: center; background: rgb(0 0 0 / 35%); }
    .emorepo-ll-picker { width: min(440px, calc(100vw - 32px)); max-height: min(580px, calc(100vh - 48px)); display: flex; flex-direction: column; overflow: hidden; border-radius: 14px; background: var(--bg_bottom_standard, var(--bg_top_standard, #fff)); color: var(--text_primary, #111); box-shadow: 0 18px 54px rgb(0 0 0 / 35%); color-scheme: light dark; }
    .emorepo-ll-picker [hidden] { display: none !important; }
    .emorepo-ll-picker header { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; padding: 14px 16px; font-weight: 600; }
    .emorepo-ll-picker header button { margin-left: auto; border: 0; background: transparent; color: inherit; font-size: 20px; cursor: pointer; }
    .emorepo-ll-picker .er-picker-source { flex: 0 0 auto; min-height: 0; display: grid; justify-items: center; padding: 0 16px 12px; }
    .emorepo-ll-picker .er-picker-source-image { width: 100%; height: clamp(56px, 22vh, 132px); min-width: 0; min-height: 0; display: block; object-fit: contain; }
    .emorepo-ll-picker .er-picker-source-fallback { width: 100%; height: clamp(56px, 22vh, 132px); display: grid; place-items: center; color: var(--text_secondary, currentColor); font-size: 12px; }
    .emorepo-ll-picker .er-picker-list { flex: 1 1 auto; min-height: 0; display: grid; gap: 4px; overflow: auto; padding: 4px 10px 12px; }
    .emorepo-ll-picker .er-picker-item { min-height: 52px; display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; align-items: center; gap: 10px; border: 0; border-radius: 8px; padding: 5px 8px; text-align: left; background: transparent; color: inherit; cursor: pointer; }
    .emorepo-ll-picker .er-picker-item:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    .emorepo-ll-picker .er-picker-item:disabled { cursor: default; opacity: .55; }
    .emorepo-ll-picker .er-picker-cover, .emorepo-ll-picker .er-picker-cover-fallback { width: 42px; height: 42px; display: block; border-radius: 7px; background: color-mix(in srgb, currentColor 8%, transparent); object-fit: cover; pointer-events: none; }
    .emorepo-ll-picker .er-picker-cover-fallback { display: grid; place-items: center; color: var(--text_secondary, currentColor); font-size: 18px; }
    .emorepo-ll-picker .er-picker-copy { min-width: 0; display: grid; gap: 2px; }
    .emorepo-ll-picker .er-picker-name { overflow: hidden; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
    .emorepo-ll-picker .er-picker-count { color: var(--text_secondary, currentColor); font-size: 11px; }
    .emorepo-ll-picker .er-picker-collapsed { border-radius: 999px; padding: 2px 7px; background: color-mix(in srgb, currentColor 9%, transparent); color: var(--text_secondary, currentColor); font-size: 11px; white-space: nowrap; }
    .emorepo-ll-picker .er-picker-status { flex: 0 0 auto; padding: 8px 16px 14px; white-space: pre-wrap; }
    #${PANEL_ID} .er-context-menu { position: absolute; z-index: 8; display: none; min-width: 132px; max-width: 240px; max-height: calc(100% - 16px); overflow: auto; box-sizing: border-box; padding: 5px; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 9px; background: color-mix(in srgb, var(--background-color-cb, var(--bg_top_standard, #fff)) 94%, transparent); box-shadow: 0 12px 32px rgb(0 0 0 / 24%); backdrop-filter: blur(18px); }
    #${PANEL_ID} .er-context-menu[data-open="true"] { display: grid; gap: 2px; }
    #${PANEL_ID} .er-context-title { overflow: hidden; padding: 5px 8px 3px; color: var(--text_secondary, currentColor); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
    #${PANEL_ID} .er-context-separator { height: 1px; margin: 4px 3px; background: color-mix(in srgb, currentColor 14%, transparent); }
    #${PANEL_ID} .er-context-menu button { min-height: 30px; border: 0; border-radius: 6px; padding: 5px 9px; background: transparent; color: inherit; font: inherit; text-align: left; white-space: nowrap; cursor: pointer; }
    #${PANEL_ID} .er-context-menu button:hover { background: var(--overlay_hover, color-mix(in srgb, currentColor 10%, transparent)); }
    #${PANEL_ID} .er-context-menu button[data-danger="true"] { color: var(--error_standard, #ff5c5c); }
    #${PANEL_ID} .er-dialog-layer { position: absolute; inset: 0; z-index: 9; display: none; place-items: center; padding: 16px; box-sizing: border-box; background: rgb(0 0 0 / 32%); }
    #${PANEL_ID} .er-dialog-layer[data-open="true"] { display: grid; }
    #${PANEL_ID} .er-dialog { width: min(340px, 100%); box-sizing: border-box; padding: 15px; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 11px; background: var(--background-color-cb, var(--bg_top_standard, #fff)); box-shadow: 0 16px 42px rgb(0 0 0 / 30%); }
    #${PANEL_ID} .er-dialog-title { font-size: 15px; font-weight: 650; }
    #${PANEL_ID} .er-dialog-message { margin-top: 9px; color: var(--text_secondary, currentColor); font-size: 12px; line-height: 18px; white-space: pre-wrap; }
    #${PANEL_ID} .er-dialog input { width: 100%; height: 32px; box-sizing: border-box; margin-top: 12px; padding: 5px 8px; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 6px; outline: none; background: var(--background-color-cb, var(--bg_top_standard, #fff)); color: inherit; font: inherit; }
    #${PANEL_ID} .er-choice-select { position: relative; margin-top: 12px; }
    #${PANEL_ID} .er-choice-trigger { width: 100%; min-height: 42px; display: grid; grid-template-columns: 32px minmax(0, 1fr) 14px; align-items: center; gap: 8px; box-sizing: border-box; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 7px; padding: 4px 8px 4px 5px; background: var(--background-color-cb, var(--bg_top_standard, #fff)); color: inherit; cursor: pointer; text-align: left; }
    #${PANEL_ID} .er-choice-trigger::after { content: "⌄"; color: var(--text_secondary, currentColor); text-align: center; }
    #${PANEL_ID} .er-choice-select[data-open="true"] .er-choice-trigger::after { content: "⌃"; }
    #${PANEL_ID} .er-choice-menu { position: absolute; z-index: 4; top: calc(100% + 4px); right: 0; left: 0; max-height: 190px; display: none; gap: 2px; overflow-x: hidden; overflow-y: auto; box-sizing: border-box; padding: 4px; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 8px; background: var(--background-color-cb, var(--bg_top_standard, #fff)); box-shadow: 0 10px 28px rgb(0 0 0 / 24%); }
    #${PANEL_ID} .er-choice-select[data-open="true"] .er-choice-menu { display: grid; }
    #${PANEL_ID} .er-choice-option { min-height: 42px; display: grid; grid-template-columns: 32px minmax(0, 1fr); align-items: center; gap: 8px; border: 0; border-radius: 6px; padding: 4px; background: transparent; color: inherit; cursor: pointer; text-align: left; }
    #${PANEL_ID} .er-choice-option:hover, #${PANEL_ID} .er-choice-option[data-selected="true"] { background: var(--overlay_hover, color-mix(in srgb, currentColor 10%, transparent)); }
    #${PANEL_ID} .er-choice-preview, #${PANEL_ID} .er-choice-fallback { width: 32px; height: 32px; display: block; border-radius: 6px; background: rgb(0 0 0 / 8%); object-fit: cover; pointer-events: none; }
    #${PANEL_ID} .er-choice-fallback { display: grid; place-items: center; font-size: 16px; }
    #${PANEL_ID} .er-choice-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #${PANEL_ID} .er-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
    #${PANEL_ID} .er-dialog-actions button { min-width: 64px; height: 30px; border: 0; border-radius: 6px; background: color-mix(in srgb, currentColor 9%, transparent); color: inherit; cursor: pointer; }
    #${PANEL_ID} .er-dialog-actions .er-dialog-confirm { background: var(--brand_standard, #0099ff); color: var(--on_brand_primary, #fff); }
    #${PANEL_ID} .er-dialog-actions .er-dialog-confirm[data-danger="true"] { background: var(--error_standard, #d1242f); color: #fff; }
    #${PANEL_ID} .er-toast { position: absolute; z-index: 10; right: 14px; bottom: 14px; max-width: calc(100% - 28px); padding: 7px 10px; border-radius: 7px; background: color-mix(in srgb, var(--background-color-cb, #fff) 94%, transparent); box-shadow: 0 8px 24px rgb(0 0 0 / 24%); font-size: 12px; opacity: 0; pointer-events: none; transform: translateY(5px); transition: opacity 120ms, transform 120ms; }
    #${PANEL_ID} .er-toast[data-open="true"] { opacity: 1; transform: translateY(0); }
    #${PANEL_ID} .er-toast[data-kind="error"] { color: var(--error_standard, #ff5c5c); }
  `;
  document.head.appendChild(style);
}

function isVisible(element) {
  if (!element?.getClientRects?.().length) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getToolbarPlacement() {
  const inputAreas = Array.from(document.querySelectorAll(".chat-input-area"));
  const areas = inputAreas.filter(isVisible);
  for (const area of areas.length ? areas : inputAreas) {
    const liteToolsEntry = area.querySelector(".lite-tools-bar");
    if (liteToolsEntry?.parentElement) return { target: liteToolsEntry.parentElement, after: liteToolsEntry };
    for (const selector of toolbarSelectors) {
      const target = area.querySelector(selector);
      if (target) return { target, after: null };
    }
  }
  return null;
}

function scheduleEnsureToolbar() {
  if (ensureScheduled) return;
  ensureScheduled = true;
  queueMicrotask(() => {
    ensureScheduled = false;
    ensureToolbar();
  });
}

function schedulePanelWarmup() {
  if (panelWarmupHandle !== null || snapshot || panelRefreshPromise) return;
  const run = () => {
    panelWarmupHandle = null;
    if (snapshot || panelRefreshPromise || panel?.dataset.open === "true") return;
    void refreshPanel({ openedAt: performance.now(), source: "startup-warmup" });
  };
  if (typeof requestIdleCallback === "function") {
    panelWarmupHandle = requestIdleCallback(run, { timeout: 800 });
  } else {
    panelWarmupHandle = setTimeout(run, 250);
  }
}

function restoreOpenPanelAfterToolbarChange(shouldRestore) {
  if (!shouldRestore) return;
  requestAnimationFrame(() => {
    if (panel?.dataset.open === "true" && panel.isConnected && getPanelInputArea()) {
      void openPanel({ openedAt: panelOpenedAt || performance.now(), source: "toolbar-relocated" });
      return;
    }
    void openPanel({ openedAt: panelOpenedAt || performance.now(), source: "toolbar-remounted" });
  });
}

function ensureToolbar() {
  injectStyle();
  const placement = getToolbarPlacement();
  if (!placement) return false;
  const { target, after } = placement;
  const shouldRestorePanel = panel?.dataset.open === "true";
  const existing = document.getElementById(TOOLBAR_ID);
  if (existing) {
    let moved = false;
    toolbarButton = existing;
    if (after && existing.previousElementSibling !== after) {
      after.insertAdjacentElement("afterend", existing);
      moved = true;
    } else if (!after && existing.parentElement !== target) {
      target.insertAdjacentElement("afterbegin", existing);
      moved = true;
    }
    if (moved) restoreOpenPanelAfterToolbarChange(shouldRestorePanel);
    schedulePanelWarmup();
    return true;
  }
  toolbarButton = document.createElement("div");
  toolbarButton.id = TOOLBAR_ID;
  toolbarButton.className = "bar-icon emorepo-ll-toolbar-entry";
  toolbarButton.innerHTML = `<div class="er-toolbar-action" role="button" tabindex="0" bf-toolbar-item="" bf-label-inner="true" aria-label="EmoRepo 本地表情" title="EmoRepo 本地表情"><i class="er-toolbar-icon q-svg-icon q-icon">${LOCAL_EMOTICON_ICON}</i></div>`;
  const action = toolbarButton.querySelector(".er-toolbar-action");
  action.addEventListener("click", togglePanel);
  action.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      togglePanel();
    }
  });
  if (after) after.insertAdjacentElement("afterend", toolbarButton);
  else target.insertAdjacentElement("afterbegin", toolbarButton);
  log("toolbar.inserted", { target: target.className, afterLiteTools: Boolean(after) });
  restoreOpenPanelAfterToolbarChange(shouldRestorePanel);
  schedulePanelWarmup();
  return true;
}

function setActionIcon(button, icon) {
  if (button.dataset.icon === icon) return;
  const [label, path] = PANEL_ACTIONS[icon];
  button.dataset.icon = icon;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

function createPanel() {
  if (panel?.isConnected) return panel;
  const host = getPanelInputArea();
  if (!host) return null;
  panel = document.createElement("section");
  renderedSnapshot = null;
  panelContentDirty = true;
  panel.id = PANEL_ID;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "EmoRepo 本地表情");
  panel.setAttribute("aria-hidden", "true");
  panel.innerHTML = `
    <div class="er-resize" role="separator" tabindex="0" aria-label="面板高度" aria-valuemin="160" title="拖动调整高度，双击恢复自动"></div>
    <header class="er-panel-header">
      <div class="er-heading"><div class="er-title">EmoRepo</div><div class="er-pack-title">本地表情</div></div>
      <button class="er-sync" type="button"></button>
      <span class="er-edit-count" hidden>已选 0</span>
      <button class="er-batch-move" type="button" hidden disabled></button>
      <button class="er-batch-delete" type="button" hidden disabled></button>
      <button class="er-edit-complete" type="button" hidden></button>
      <button class="er-edit" type="button"></button>
    </header>
    <div class="er-panel-body">
      <main class="er-content"><div class="er-status">正在读取仓库…</div></main>
      <aside class="er-sidebar" aria-label="表情分组"><div class="er-recent-slot"></div><div class="er-tabs"></div></aside>
    </div>
    <div class="er-context-menu" data-open="false" role="menu"></div>
    <div class="er-dialog-layer" data-open="false"></div>
    <div class="er-toast" data-open="false" role="status" aria-live="polite"></div>
  `;
  for (const [selector, icon, handler] of [
    [".er-sync", "sync", runManualGitSync],
    [".er-edit", "edit", toggleEditMode],
    [".er-batch-move", "move", showBatchMoveDialog],
    [".er-batch-delete", "delete", confirmBatchDelete],
    [".er-edit-complete", "complete", completeEditSession],
  ]) {
    const button = panel.querySelector(selector);
    setActionIcon(button, icon);
    button.addEventListener("click", handler);
  }
  bindPanelResize(panel.querySelector(".er-resize"));
  panel.addEventListener("click", handlePanelClick);
  panel.addEventListener("contextmenu", handlePanelContextMenu);
  panel.addEventListener("mouseover", handleEmoticonMouseOver);
  panel.addEventListener("mouseout", handleEmoticonMouseOut);
  panel.addEventListener("dragstart", handleItemDragStart);
  panel.addEventListener("dragover", handleItemDragOver);
  panel.addEventListener("drop", handleItemDrop);
  panel.addEventListener("dragend", handleItemDragEnd);
  panel.addEventListener("pointerdown", handlePackPointerDown);
  panel.addEventListener("pointermove", handlePackPointerMove);
  panel.addEventListener("pointerup", handlePackPointerEnd);
  panel.addEventListener("pointercancel", handlePackPointerEnd);
  panel.querySelector(".er-context-menu").addEventListener("click", handleContextMenuClick);
  const content = panel.querySelector(".er-content");
  content.addEventListener("scroll", handlePanelScroll, { passive: true });
  content.addEventListener("wheel", clearPendingPackJump, { passive: true });
  content.addEventListener("pointerdown", clearPendingPackJump, { passive: true });
  host.appendChild(panel);
  return panel;
}

function getPanelInputArea() {
  const ownArea = toolbarButton?.closest?.(".chat-input-area");
  if (ownArea && isVisible(ownArea)) return ownArea;
  return Array.from(document.querySelectorAll(".chat-input-area")).find(isVisible) || null;
}

function getChatContentTop(inputArea) {
  const chat = inputArea?.closest?.(".group-chat") || inputArea?.parentElement;
  const candidates = [
    chat?.querySelector?.(".chat-msg-area"),
    chat,
  ].filter((element) => element && isVisible(element));
  const top = candidates[0]?.getBoundingClientRect?.().top;
  return Number.isFinite(top) ? top : 8;
}

function bindPanelResize(handle) {
  let drag = null;
  const save = async (panelHeight) => {
    if (config?.panelHeight === panelHeight) return;
    try {
      await window.emoRepoLL.updateConfig({ panelHeight });
    } catch (error) {
      updatePanelGeometry();
      showToast(`面板高度保存失败：${error.message}`, "error");
    }
  };
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    hideEmoticonPreview();
    closeContextMenu();
    drag = { id: event.pointerId, y: event.clientY, height: panel.offsetHeight };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    updatePanelGeometry(drag.height + drag.y - event.clientY);
  });
  handle.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    const previous = drag.height;
    drag = null;
    if (panel.dataset.open === "true" && panel.offsetHeight !== previous) void save(panel.offsetHeight);
  });
  handle.addEventListener("lostpointercapture", () => {
    if (!drag) return;
    drag = null;
    updatePanelGeometry();
  });
  handle.addEventListener("dblclick", () => void save(0));
  handle.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void save(0);
    else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      updatePanelGeometry(panel.offsetHeight + (event.key === "ArrowUp" ? 16 : -16));
      void save(panel.offsetHeight);
    }
  });
}

function updatePanelGeometry(preferredHeight = config?.panelHeight || undefined) {
  if (!panel?.isConnected) return false;
  const inputArea = getPanelInputArea();
  if (!inputArea) return false;
  if (panel.parentElement !== inputArea) inputArea.appendChild(panel);
  const areaRect = inputArea.getBoundingClientRect();
  const buttonRect = toolbarButton?.getBoundingClientRect?.() || areaRect;
  const edge = 8;
  const gap = 8;
  const contentTop = getChatContentTop(inputArea);
  const availableWidth = areaRect.width - edge * 2;
  const availableHeight = areaRect.top - gap - contentTop - edge;
  if (availableWidth < 240 || availableHeight < 160) return false;
  const width = Math.min(560, availableWidth);
  const viewportHeight = Math.max(document.documentElement?.clientHeight || 0, window.innerHeight || 0);
  const responsiveHeight = Math.min(900, Math.max(450, Math.round(viewportHeight * 0.72)));
  const height = Math.min(Math.max(160, Math.round(preferredHeight ?? responsiveHeight)), Math.floor(availableHeight));
  const handle = panel.querySelector(".er-resize");
  handle.setAttribute("aria-valuenow", String(height));
  handle.setAttribute("aria-valuemax", String(Math.floor(availableHeight)));
  const minLeft = areaRect.left + edge;
  const maxLeft = Math.max(minLeft, areaRect.right - edge - width);
  const preferredLeft = buttonRect.left;
  const left = Math.min(maxLeft, Math.max(minLeft, preferredLeft));
  const top = Math.max(contentTop + edge, areaRect.top - gap - height);
  panel.style.left = `${Math.round(left - areaRect.left)}px`;
  panel.style.top = `${Math.round(top - areaRect.top)}px`;
  panel.style.width = `${Math.round(width)}px`;
  panel.style.height = `${Math.round(height)}px`;
  panel.dataset.compact = String(width < 420);
  return true;
}

function observePanelBounds() {
  panelResizeObserver?.disconnect();
  panelResizeObserver = null;
  const inputArea = getPanelInputArea();
  if (!inputArea || typeof ResizeObserver !== "function") return;
  panelResizeObserver = new ResizeObserver(() => {
    if (panel?.dataset.open === "true") {
      hideEmoticonPreview();
      updatePanelGeometry();
      updateFolderPlaceholderHeights();
      scheduleFolderPositionRefresh();
      startPanelObservers();
    }
  });
  panelResizeObserver.observe(inputArea);
}

async function runManualGitSync(event) {
  event.stopPropagation();
  const button = panel.querySelector(".er-sync");
  button.disabled = true;
  setActionIcon(button, "busy");
  try {
    const result = await window.emoRepoLL.syncGit();
    if (!result.success) throw new Error(result.lastError || "Git 同步失败");
    if (result.repositoryChanged !== false) await refreshPanel();
  } catch (error) {
    log("git.syncFailed", { message: error?.message || String(error) });
  } finally {
    button.disabled = false;
    setActionIcon(button, "sync");
  }
}

async function togglePanel() {
  const openedAt = performance.now();
  const element = createPanel();
  if (!element) return;
  if (element.dataset.open === "true") {
    closePanel("toolbar-toggle");
    return;
  }
  await openPanel({ openedAt, source: "toolbar" });
}

async function openPanel({ openedAt = performance.now(), source = "unknown" } = {}) {
  const element = createPanel();
  if (!element) return false;
  if (!updatePanelGeometry()) return;
  const reuseStats = getManagedImageStats();
  delete element.dataset.warming;
  element.dataset.open = "true";
  element.setAttribute("aria-hidden", "false");
  panelOpenedAt = openedAt;
  updateFolderPlaceholderHeights();
  observePanelBounds();
  log("panel.opening", { source, hasSnapshot: Boolean(snapshot), panelContentDirty, reuseStats });
  if (snapshot) {
    const renderRequired = panelContentDirty || rankingChanged();
    if (renderRequired) {
      chooseValidActivePack();
      renderPanel({ scrollAnchor: captureContentScroll() });
    } else startPanelObservers();
    log("panel.opened", {
      mode: renderRequired ? "memory-rerender" : "hot",
      source,
      reuseStats,
      elapsedMs: Math.round((performance.now() - openedAt) * 10) / 10,
    });
    panelContentDirty = false;
    void verifyCachedRepository();
    return true;
  }
  await refreshPanel({ openedAt, source });
  return true;
}

function closePanel(reason = "unknown") {
  const wasOpen = panel?.dataset.open === "true";
  const openedDurationMs = panelOpenedAt ? Math.round((performance.now() - panelOpenedAt) * 10) / 10 : 0;
  const needsNormalRender = multiSelectMode;
  hideEmoticonPreview();
  closeContextMenu();
  const dialogLayer = panel?.querySelector?.(".er-dialog-layer");
  if (dialogLayer) {
    dialogLayer.dataset.open = "false";
    dialogLayer.textContent = "";
  }
  clearTimeout(toastTimer);
  toastTimer = null;
  clearTimeout(activePackSyncTimer);
  activePackSyncTimer = null;
  panelResizeObserver?.disconnect();
  panelResizeObserver = null;
  const retainedImages = wasOpen ? retainPanelImagesForReuse() : 0;
  stopPanelObservers();
  const retainedStats = getManagedImageStats();
  if (panel) {
    delete panel.dataset.warming;
    panel.dataset.open = "false";
    panel.setAttribute("aria-hidden", "true");
  }
  cancelAnimationFrame(folderPositionFrame);
  folderPositionFrame = 0;
  folderPositions = [];
  if (needsNormalRender) {
    panelContentDirty = true;
    clearEditSessionState();
    editPreviousActivePackName = "";
    editScrollAnchor = null;
    updateMultiSelectUi();
  }
  panelOpenedAt = 0;
  if (wasOpen) log("panel.closed", { reason, openedDurationMs, retainedImages, retainedStats });
}

function isInsidePanelOrEntry(target) {
  return target instanceof Node && (panel?.contains(target) || toolbarButton?.contains(target));
}

function closePanelFromOutside(event) {
  if (panel?.dataset.open === "true" && !isInsidePanelOrEntry(event.target)) closePanel(`${event.type}-outside`);
}

function handleNavigationSuccess() {
  scheduleEnsureToolbar();
  clearTimeout(navigationSettleTimer);
  navigationSettleTimer = setTimeout(() => {
    navigationSettleTimer = null;
    scheduleEnsureToolbar();
    queueMicrotask(() => {
      if (panel?.dataset.open !== "true") return;
      if (!getPanelInputArea()) {
        closePanel("navigation-left-chat");
        return;
      }
      void openPanel({ openedAt: panelOpenedAt || performance.now(), source: "navigation-stabilized" });
    });
  }, NAVIGATION_SETTLE_MS);
}

async function refreshPanel(options = {}) {
  if (panelRefreshPromise) return panelRefreshPromise;
  const operation = refreshPanelNow(options);
  panelRefreshPromise = operation;
  try {
    return await operation;
  } finally {
    if (panelRefreshPromise === operation) panelRefreshPromise = null;
  }
}

async function refreshPanelNow({ openedAt = performance.now(), source = "refresh" } = {}) {
  const element = createPanel();
  if (!element) return;
  const backgroundWarmup = source === "startup-warmup" && element.dataset.open !== "true";
  if (backgroundWarmup) {
    element.dataset.warming = "true";
    updatePanelGeometry();
  }
  hideEmoticonPreview();
  stopPanelObservers({ pauseImages: true });
  const scrollAnchor = element.dataset.open === "true" ? captureContentScroll() : null;
  const content = element.querySelector(".er-content");
  content.innerHTML = '<div class="er-status">正在读取仓库…</div>';
  panelContentDirty = true;
  try {
    const configStartedAt = performance.now();
    if (!config) {
      config = await window.emoRepoLL.getConfig();
      updatePanelGeometry();
    }
    const repositoryStartedAt = performance.now();
    if (!config.repositoryPath) throw new Error("尚未选择 EmoRepo 仓库，请先进入 LiteLoader 设置完成配置。");
    snapshot = await window.emoRepoLL.loadRepository();
    const renderStartedAt = performance.now();
    chooseValidActivePack();
    renderPanel({ scrollAnchor });
    panelContentDirty = false;
    if (element.dataset.open !== "true") warmClosedPanelImages();
    const renderedAt = performance.now();
    const counts = snapshot.counts;
    requestAnimationFrame(() => log("panel.ready", {
      configMs: Math.round((repositoryStartedAt - configStartedAt) * 10) / 10,
      repositoryMs: Math.round((renderStartedAt - repositoryStartedAt) * 10) / 10,
      initialRenderMs: Math.round((renderedAt - renderStartedAt) * 10) / 10,
      clickToFrameMs: Math.round((performance.now() - openedAt) * 10) / 10,
      source,
      counts,
    }));
  } catch (error) {
    snapshot = null;
    panelContentDirty = true;
    content.innerHTML = "";
    const status = document.createElement("div");
    status.className = "er-status";
    status.textContent = error?.message || String(error);
    content.appendChild(status);
    element.querySelector(".er-tabs").textContent = "";
    element.querySelector(".er-recent-slot").textContent = "";
    log("repository.error", { message: error?.message || String(error), stack: error?.stack || "" });
  } finally {
    if (element.dataset.open !== "true") delete element.dataset.warming;
  }
}

function verifyCachedRepository() {
  if (!snapshot || panelRevisionCheckPromise || typeof window.emoRepoLL?.getRepositoryRevision !== "function") {
    return panelRevisionCheckPromise;
  }
  const checkedSnapshot = snapshot;
  const checkedRevision = snapshot.repositoryRevision;
  const startedAt = performance.now();
  const operation = window.emoRepoLL.getRepositoryRevision()
    .then(async (currentRevision) => {
      if (snapshot !== checkedSnapshot || snapshot?.repositoryRevision !== checkedRevision) return;
      if (currentRevision === checkedRevision) {
        log("repository.revisionUnchanged", { elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10 });
        return;
      }
      snapshot = null;
      invalidateVirtualGroups();
      panelContentDirty = true;
      if (panel?.dataset.open === "true") await refreshPanel({ openedAt: startedAt });
    })
    .catch(async (error) => {
      log("repository.revisionCheckFailed", { message: error?.message || String(error) });
      if (snapshot !== checkedSnapshot) return;
      snapshot = null;
      invalidateVirtualGroups();
      if (panel?.dataset.open === "true") await refreshPanel();
    })
    .finally(() => {
      if (panelRevisionCheckPromise === operation) panelRevisionCheckPromise = null;
    });
  panelRevisionCheckPromise = operation;
  return operation;
}

function chooseValidActivePack() {
  const virtualGroups = multiSelectMode ? [] : getVirtualGroups();
  if (snapshot.packs.some((pack) => pack.name === activePackName)
    || virtualGroups.some((group) => group.id === activePackName)) return;
  const firstNormal = snapshot.packs.find((pack) => !pack.collapsed);
  activePackName = virtualGroups[0]?.id || firstNormal?.name || snapshot.packs[0]?.name || "";
}

function rankingChanged() {
  if (!usageRanking || !snapshot.usage.length) return false;
  const next = rankUsage(snapshot.packs, snapshot.usage, config.recentLimit);
  const sameOrder = (a, b) => a.length === b.length && a.every((item, i) => item.path === b[i].path);
  let changed = !sameOrder(next.frequent, usageRanking.frequent) || next.ordered.size !== usageRanking.ordered.size;
  if (!changed) {
    for (const [name, items] of next.ordered) {
      if (sameOrder(items, usageRanking.ordered.get(name) ?? [])) continue;
      changed = true;
      break;
    }
  }
  if (!changed) return false;
  usageRanking = next;
  cachedVirtualGroupsSnapshot = null;
  return true;
}

function getVirtualGroups() {
  if (cachedVirtualGroupsSnapshot === snapshot) return cachedVirtualGroups;
  if (cachedVirtualGroupsSnapshot) usageRanking = null;
  cachedVirtualGroupsSnapshot = snapshot;
  const frequent = config.recordUsage && config.sortByUsage;
  if (frequent) usageRanking ??= rankUsage(snapshot.packs, snapshot.usage, config.recentLimit);
  const items = frequent ? usageRanking.frequent : snapshot.recent.items;
  // Android 只有一个顶部入口，最近添加排除的也是当前入口实际展示的图。
  const added = selectRecentlyAddedItems({ packs: snapshot.packs, recent: { items } }, RECENTLY_ADDED_LIMIT);
  cachedVirtualGroups = [];
  if (items.length) cachedVirtualGroups.push({
    id: RECENT_GROUP_ID, name: frequent ? "常用表情" : "最近使用", railName: frequent ? "常用" : "最近",
    icon: items[0].path, items, virtual: true,
  });
  if (added.length) cachedVirtualGroups.push({
    id: RECENTLY_ADDED_GROUP_ID, name: "最近添加", railName: "新增", icon: added[0].path, items: added, virtual: true,
  });
  return cachedVirtualGroups;
}

function invalidateVirtualGroups() {
  usageRanking = null;
  cachedVirtualGroupsSnapshot = null;
  cachedVirtualGroups = [];
}

function applyRecentSnapshot(recent, repositoryRevision = "", usage) {
  if (!snapshot || !Array.isArray(recent?.items) || !Array.isArray(recent?.records) || !Array.isArray(recent?.files)) return false;
  snapshot.recent = recent;
  if (usage) snapshot.usage = usage;
  if (repositoryRevision) snapshot.repositoryRevision = repositoryRevision;
  snapshot.counts.recentFiles = recent.files.length;
  snapshot.counts.recentRecords = recent.records.length;
  invalidateVirtualGroups();
  panelContentDirty = true;
  return true;
}

function isVirtualGroupId(packName) {
  return packName === RECENT_GROUP_ID || packName === RECENTLY_ADDED_GROUP_ID;
}

function packToGroup(pack) {
  const draftOrder = editDraftOrders.get(pack.name);
  const itemsByMd5 = draftOrder ? new Map(pack.items.map((item) => [item.md5, item])) : null;
  return {
    id: pack.name,
    name: pack.name,
    railName: pack.name,
    icon: pack.icon,
    items: draftOrder ? draftOrder.map((md5) => itemsByMd5.get(md5)).filter(Boolean)
      : multiSelectMode ? pack.items : usageRanking?.ordered.get(pack.name) ?? pack.items,
    virtual: false,
    collapsed: pack.collapsed === true,
  };
}

function getOrderedSnapshotPacks() {
  if (!multiSelectMode || !editDraftPackOrder.length) return snapshot.packs;
  const byName = new Map(snapshot.packs.map((pack) => [pack.name, pack]));
  return editDraftPackOrder.map((name) => byName.get(name)).filter(Boolean);
}

function getPanelGroups() {
  const packs = getOrderedSnapshotPacks();
  const virtual = getVirtualGroups();
  if (multiSelectMode) return [...virtual, ...packs.map(packToGroup)];
  const normal = packs.filter((pack) => !pack.collapsed).map(packToGroup);
  const collapsed = packs.filter((pack) => pack.collapsed).map(packToGroup);
  return [...virtual, ...normal, ...collapsed];
}

function captureContentScroll() {
  const content = panel?.querySelector?.(".er-content");
  if (!content) return null;
  const folders = content.querySelectorAll(":scope > .er-folder");
  if (!folders.length) return null;
  const top = content.getBoundingClientRect().top;
  const folder = Array.from(folders).find((candidate) => candidate.getBoundingClientRect().bottom > top + 8);
  return {
    packageName: folder?.dataset.pack,
    offset: folder ? folder.getBoundingClientRect().top - top : 0,
    scrollTop: content.scrollTop,
  };
}

function placeChild(parent, node, index) {
  const current = parent.children[index];
  if (current !== node) parent.insertBefore(node, current || null);
}

// 同一快照内切换手工顺序和常用顺序，只移动顺序变化的节点，保留已解码的图片和 GIF。
function reconcileGrid(folder, group) {
  const grid = folder.querySelector(".er-grid");
  if (!grid) return;
  delete grid.dataset.reordered;
  let byPath;
  for (const [index, item] of group.items.entries()) {
    if (grid.children[index]?.dataset.path === item.path) continue;
    byPath ??= new Map(Array.from(grid.children, (button) => [button.dataset.path, button]));
    const button = byPath.get(item.path) || createItem(item, group.virtual ? item.package : group.id, group.virtual);
    placeChild(grid, button, index);
  }
  while (grid.childElementCount > group.items.length) grid.lastElementChild.remove();
}

function renderPanel({ scrollAnchor = null } = {}) {
  const tabs = panel.querySelector(".er-tabs");
  const recentSlot = panel.querySelector(".er-recent-slot");
  const content = panel.querySelector(".er-content");
  const groups = getPanelGroups();
  hideEmoticonPreview();
  stopPanelObservers();
  panel.dataset.multiSelect = String(multiSelectMode);
  folderPositions = [];
  if (renderedSnapshot !== snapshot) {
    renderedSnapshot = snapshot;
    folderElements.clear();
    tabElements.clear();
    folderGroups.clear();
    activeTabElement = null;
    tabs.replaceChildren();
    recentSlot.replaceChildren();
    content.replaceChildren();
  } else {
    // 增量更新使用记录时，两个虚拟分组可能从有变无，真实包集合不变。
    for (const id of [RECENT_GROUP_ID, RECENTLY_ADDED_GROUP_ID]) {
      if (!folderGroups.has(id) || groups.some((group) => group.id === id)) continue;
      folderElements.get(id).remove();
      tabElements.get(id).remove();
      folderElements.delete(id);
      tabElements.delete(id);
      folderGroups.delete(id);
    }
  }
  let fixedIndex = 0;
  let packIndex = 0;
  for (const [index, group] of groups.entries()) {
    const previous = folderGroups.get(group.id);
    if (previous && previous.icon !== group.icon) {
      tabElements.get(group.id).remove();
      tabElements.delete(group.id);
    }
    const tab = tabElements.get(group.id) || createTab(group.id, group.railName, group.icon, group.collapsed);
    placeChild(group.virtual ? recentSlot : tabs, tab, group.virtual ? fixedIndex++ : packIndex++);
    const folder = folderElements.get(group.id) || createFolder(group);
    if (previous) {
      folderGroups.set(group.id, group);
      if (previous.items.length !== group.items.length) {
        folder.querySelector(".er-folder-count").textContent = String(group.items.length);
      }
      if (previous.items !== group.items || folder.querySelector(".er-grid[data-reordered]")) reconcileGrid(folder, group);
    }
    placeChild(content, folder, index);
  }
  updateFolderPlaceholderHeights();
  hydrateFolder(folderElements.get(activePackName));
  if (!groups.length && !content.childElementCount) {
    const empty = document.createElement("div");
    empty.className = "er-status";
    empty.textContent = "仓库中没有可显示的表情包。";
    content.appendChild(empty);
  }
  setActivePack(activePackName);
  if (scrollAnchor) {
    const folder = folderElements.get(scrollAnchor.packageName);
    const top = folder
      ? folder.getBoundingClientRect().top - content.getBoundingClientRect().top + content.scrollTop - scrollAnchor.offset
      : scrollAnchor.scrollTop;
    clearPendingPackJump();
    scrollContentInstantly(content, top);
  } else jumpToPack(activePackName, false);
  updateMultiSelectUi();
  startPanelObservers();
}

function createTab(name, label, iconPath = "", collapsed = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "er-tab";
  button.dataset.pack = name;
  button.dataset.virtual = String(isVirtualGroupId(name));
  button.dataset.collapsed = String(collapsed);
  button.dataset.active = String(name === activePackName);
  button.title = collapsed ? `${label}（已折叠）` : label;
  button.setAttribute("aria-label", button.title);
  let icon;
  if (iconPath) {
    icon = document.createElement("img");
    icon.className = "er-tab-image";
    initializeManagedImage(icon);
    icon.dataset.src = toLocalUrl(iconPath);
    icon.alt = "";
  } else {
    icon = document.createElement("span");
    icon.className = "er-tab-fallback";
    icon.textContent = "☺";
  }
  const text = document.createElement("span");
  text.className = "er-tab-label";
  text.textContent = label;
  button.append(icon, text);
  tabElements.set(name, button);
  return button;
}

function createFolder(group) {
  const section = document.createElement("section");
  section.className = "er-folder";
  section.dataset.pack = group.id;
  section.dataset.virtual = String(group.virtual);
  section.dataset.hydrated = "false";
  const title = document.createElement("div");
  title.className = "er-folder-title";
  const name = document.createElement("span");
  name.textContent = group.name;
  const count = document.createElement("span");
  count.className = "er-folder-count";
  count.textContent = `${group.items.length}`;
  title.append(name, count);
  folderElements.set(group.id, section);
  folderGroups.set(group.id, group);
  if (!group.items.length) {
    const empty = document.createElement("div");
    empty.className = "er-status";
    empty.textContent = "这个表情包目前没有可显示的文件。";
    section.append(title, empty);
    section.dataset.hydrated = "true";
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "er-grid-placeholder";
    placeholder.style.height = `${estimateGridHeight(group.items.length)}px`;
    section.append(title, placeholder);
  }
  return section;
}

function estimateGridHeight(itemCount) {
  const columns = config?.columns || 4;
  const rows = Math.ceil(itemCount / columns);
  const contentWidth = panel?.querySelector?.(".er-content")?.clientWidth || 480;
  const gridWidth = Math.max(contentWidth - 12, columns * 36);
  const cellSize = Math.max((gridWidth - (columns - 1) * 6) / columns, 1);
  return Math.max(Math.ceil(rows * cellSize + Math.max(rows - 1, 0) * 6), 1);
}

function hydrateFolder(section) {
  if (!section || section.dataset.hydrated === "true") return false;
  const group = folderGroups.get(section.dataset.pack);
  const placeholder = section.querySelector(".er-grid-placeholder");
  if (!group || !placeholder) return false;
  const grid = document.createElement("div");
  grid.className = "er-grid";
  grid.style.setProperty("--emorepo-columns", String(config?.columns || 4));
  group.items.forEach((item) => grid.appendChild(createItem(item, group.virtual ? item.package : group.id, group.virtual)));
  placeholder.replaceWith(grid);
  section.dataset.hydrated = "true";
  folderHydrationObserver?.unobserve(section);
  grid.querySelectorAll("img[data-src]").forEach(observeManagedImage);
  scheduleFolderPositionRefresh();
  log("folder.hydrated", { package: group.id, items: group.items.length });
  return true;
}

function createItem(item, packageName, virtual = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "er-item";
  button.setAttribute("aria-label", item.label || "表情");
  if (item.label) button.dataset.label = item.label;
  button.dataset.path = item.path;
  button.dataset.package = packageName;
  button.dataset.name = item.name;
  button.dataset.md5 = item.md5;
  button.dataset.virtual = String(virtual);
  button.dataset.selected = String(!virtual && selectedItems.has(getSelectionKey(packageName, item.name)));
  button.draggable = multiSelectMode && !virtual;
  const image = document.createElement("img");
  initializeManagedImage(image);
  image.dataset.src = toLocalUrl(item.path);
  button.appendChild(image);
  return button;
}

function initializeManagedImage(image) {
  image.decoding = "async";
  image.dataset.loaded = "false";
  image.addEventListener("load", () => { image.dataset.loaded = "true"; });
  image.addEventListener("error", () => { image.dataset.loaded = "false"; });
}

function getManagedImageStats() {
  const images = Array.from(panel?.querySelectorAll?.(".er-item img[data-src], .er-tab-image[data-src]") || []);
  const withSource = images.filter((image) => image.hasAttribute("src"));
  return {
    total: images.length,
    withSrc: withSource.length,
    loaded: withSource.filter((image) => image.dataset.loaded === "true").length,
    complete: withSource.filter((image) => image.complete && image.naturalWidth > 0).length,
  };
}

function isWithinPreloadRange(element, root, margin) {
  if (!element?.isConnected || !root?.isConnected) return false;
  const elementRect = element.getBoundingClientRect();
  const rootRect = root.getBoundingClientRect();
  return elementRect.bottom >= rootRect.top - margin && elementRect.top <= rootRect.bottom + margin;
}

function activateManagedImage(image) {
  const releaseTimer = imageReleaseTimers.get(image);
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    imageReleaseTimers.delete(image);
  }
  const source = image?.dataset?.src;
  if (source && image.getAttribute("src") !== source) {
    image.dataset.loaded = "false";
    image.setAttribute("src", source);
  }
}

function pauseManagedImage(image) {
  const releaseTimer = imageReleaseTimers.get(image);
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    imageReleaseTimers.delete(image);
  }
  if (image?.hasAttribute?.("src")) image.removeAttribute("src");
  if (image?.dataset) image.dataset.loaded = "false";
}

function scheduleManagedImagePause(image) {
  const previousTimer = imageReleaseTimers.get(image);
  if (previousTimer) clearTimeout(previousTimer);
  const releaseTimer = setTimeout(() => {
    imageReleaseTimers.delete(image);
    pauseManagedImage(image);
  }, IMAGE_RELEASE_DELAY_MS);
  imageReleaseTimers.set(image, releaseTimer);
}

function clearManagedImagePauseTimers() {
  imageReleaseTimers.forEach((timer) => clearTimeout(timer));
  imageReleaseTimers.clear();
}

function observeManagedImage(image) {
  if (!image?.isConnected) return;
  if (imageVisibilityObserver) imageVisibilityObserver.observe(image);
  if (typeof IntersectionObserver !== "function" || isWithinPreloadRange(image, imagePreloadRoot, imagePreloadMargin)) {
    activateManagedImage(image);
  }
}

function observeRailManagedImage(image) {
  if (!image?.isConnected) return;
  railImageVisibilityObserver?.observe(image);
  if (typeof IntersectionObserver !== "function" || isWithinPreloadRange(image, railPreloadRoot, railPreloadMargin)) {
    activateManagedImage(image);
  }
}

function stopPanelObservers({ pauseImages = false } = {}) {
  clearManagedImagePauseTimers();
  imageVisibilityObserver?.disconnect();
  imageVisibilityObserver = null;
  railImageVisibilityObserver?.disconnect();
  railImageVisibilityObserver = null;
  folderHydrationObserver?.disconnect();
  folderHydrationObserver = null;
  imagePreloadRoot = null;
  imagePreloadMargin = 0;
  railPreloadRoot = null;
  railPreloadMargin = 0;
  if (pauseImages) panel?.querySelectorAll?.(".er-item img[data-src], .er-tab-image[data-src]")?.forEach?.(pauseManagedImage);
}

function startPanelObservers() {
  if (!panel?.isConnected || panel.dataset.open !== "true") return;
  stopPanelObservers();
  const content = panel.querySelector(".er-content");
  if (!content) return;
  if (typeof IntersectionObserver !== "function") {
    folderElements.forEach(hydrateFolder);
    panel.querySelectorAll(".er-item img[data-src], .er-tab-image[data-src]").forEach(activateManagedImage);
    scheduleFolderPositionRefresh();
    return;
  }
  const contentPreloadMargin = Math.max(900, Math.round(content.clientHeight * 2));
  const hydrationMargin = contentPreloadMargin + Math.max(content.clientHeight, 450);
  imagePreloadRoot = content;
  imagePreloadMargin = contentPreloadMargin;
  imageVisibilityObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) activateManagedImage(entry.target);
      else scheduleManagedImagePause(entry.target);
    });
  }, { root: content, rootMargin: `${contentPreloadMargin}px 0px`, threshold: 0.01 });
  const tabs = panel.querySelector(".er-tabs");
  const railMargin = Math.max(108, tabs?.clientHeight || 0);
  railPreloadRoot = tabs;
  railPreloadMargin = railMargin;
  railImageVisibilityObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) activateManagedImage(entry.target);
      else scheduleManagedImagePause(entry.target);
    });
  }, { root: tabs, rootMargin: `${railMargin}px 0px`, threshold: 0.01 });
  folderHydrationObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      if (hydrateFolder(entry.target)) folderHydrationObserver?.unobserve(entry.target);
    });
  }, { root: content, rootMargin: `${hydrationMargin}px 0px`, threshold: 0.01 });
  folderElements.forEach((folder) => {
    if (multiSelectMode && folder.dataset.virtual === "true") return;
    if (folder.dataset.hydrated !== "true") folderHydrationObserver.observe(folder);
    else folder.querySelectorAll(".er-item img[data-src]").forEach(observeManagedImage);
  });
  panel.querySelectorAll(".er-tabs .er-tab-image[data-src]").forEach(observeRailManagedImage);
  panel.querySelectorAll(".er-recent-slot .er-tab-image[data-src]").forEach(activateManagedImage);
  scheduleFolderPositionRefresh();
}

function getFolderViewportImageCount(content, folder) {
  const columns = config?.columns || 4;
  const grid = folder?.querySelector?.(".er-grid");
  const gridWidth = grid?.clientWidth || Math.max((content?.clientWidth || 480) - 12, columns * 36);
  const cellSize = Math.max((gridWidth - (columns - 1) * 6) / columns, 1);
  const rows = Math.ceil((content?.clientHeight || 450) / (cellSize + 6)) + 2;
  return Math.max(rows * columns, columns);
}

function preloadFolderViewport(folder, content) {
  if (!folder || !content) return 0;
  hydrateFolder(folder);
  const limit = getFolderViewportImageCount(content, folder);
  const images = Array.from(folder.querySelectorAll(".er-item img[data-src]")).slice(0, limit);
  images.forEach(activateManagedImage);
  return images.length;
}

function warmClosedPanelImages() {
  if (!panel?.isConnected || panel.dataset.open === "true" || !snapshot) return 0;
  panel.dataset.warming = "true";
  if (!updatePanelGeometry()) {
    delete panel.dataset.warming;
    return 0;
  }
  updateFolderPlaceholderHeights();
  const content = panel.querySelector(".er-content");
  const folder = folderElements.get(activePackName);
  const itemCount = preloadFolderViewport(folder, content);
  const railImages = Array.from(panel.querySelectorAll(".er-recent-slot .er-tab-image[data-src], .er-tabs .er-tab-image[data-src]"));
  const rowHeight = panel.dataset.compact === "true" ? 54 : 62;
  railImages.slice(0, Math.max(Math.ceil((panel.querySelector(".er-sidebar")?.clientHeight || 450) / rowHeight) + 2, 4))
    .forEach(activateManagedImage);
  requestAnimationFrame(() => {
    if (panel?.dataset.open !== "true") delete panel?.dataset?.warming;
  });
  log("panel.warmed", {
    package: activePackName,
    itemImages: itemCount,
    railImages: railImages.length,
    imageStats: getManagedImageStats(),
  });
  return itemCount;
}

function retainPanelImagesForReuse() {
  const content = panel?.querySelector?.(".er-content");
  const tabs = panel?.querySelector?.(".er-tabs");
  if (!content) return 0;
  let retained = 0;
  panel.querySelectorAll(".er-item img[src]").forEach((image) => {
    if (multiSelectMode && image.closest(".er-folder").dataset.virtual === "true") return;
    if (isWithinPreloadRange(image, content, imagePreloadMargin)) retained += 1;
    else pauseManagedImage(image);
  });
  panel.querySelectorAll(".er-tabs .er-tab-image[src]").forEach((image) => {
    if (isWithinPreloadRange(image, tabs, railPreloadMargin)) retained += 1;
    else pauseManagedImage(image);
  });
  panel.querySelectorAll(".er-recent-slot .er-tab-image[data-src]").forEach((image) => {
    activateManagedImage(image);
    retained += 1;
  });
  return retained;
}

function updateFolderPlaceholderHeights() {
  folderElements.forEach((folder, packageName) => {
    if (folder.dataset.hydrated === "true") return;
    const placeholder = folder.querySelector(".er-grid-placeholder");
    const group = folderGroups.get(packageName);
    if (placeholder && group) placeholder.style.height = `${estimateGridHeight(group.items.length)}px`;
  });
}

function scheduleFolderPositionRefresh() {
  cancelAnimationFrame(folderPositionFrame);
  folderPositionFrame = requestAnimationFrame(() => {
    folderPositionFrame = 0;
    const content = panel?.querySelector?.(".er-content");
    if (!content) return;
    const contentRect = content.getBoundingClientRect();
    folderPositions = [];
    for (const folder of content.children) {
      if (!folder.dataset.pack || (multiSelectMode && folder.dataset.virtual === "true")) continue;
      folderPositions.push({
        packageName: folder.dataset.pack,
        top: folder.getBoundingClientRect().top - contentRect.top + content.scrollTop,
      });
    }
  });
}

function contextButton(label, action, { danger = false, value = "" } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.action = action;
  if (value) button.dataset.value = value;
  if (danger) button.dataset.danger = "true";
  button.textContent = label;
  return button;
}

function closeContextMenu() {
  contextTarget = null;
  contextPoint = null;
  const menu = panel?.querySelector?.(".er-context-menu");
  if (!menu) return;
  menu.dataset.open = "false";
  menu.textContent = "";
}

function positionContextMenu(menu) {
  const panelRect = panel.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const point = contextPoint || { x: panelRect.left + 8, y: panelRect.top + 8 };
  const left = Math.max(8, Math.min(point.x - panelRect.left, panelRect.width - menuRect.width - 8));
  const top = Math.max(8, Math.min(point.y - panelRect.top, panelRect.height - menuRect.height - 8));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function renderDefaultContextMenu() {
  const menu = panel.querySelector(".er-context-menu");
  menu.textContent = "";
  if (contextTarget?.type === "item") {
    menu.append(
      contextButton("复制", "copy"),
      contextButton("打开文件夹", "open-item-folder"),
    );
    if (!contextTarget.virtual) {
      const separator = document.createElement("div");
      separator.className = "er-context-separator";
      menu.append(
        separator,
        contextButton("编辑名称", "edit-label"),
        contextButton("移动到…", "move"),
        contextButton("设为封面", "set-icon"),
        contextButton("删除", "delete-item", { danger: true }),
      );
    }
  } else if (contextTarget?.type === "pack") {
    const pack = snapshot?.packs?.find((candidate) => candidate.name === contextTarget.package);
    if (!pack) return closeContextMenu();
    menu.append(
      contextButton("重命名", "rename-pack"),
      contextButton(pack.collapsed ? "取消折叠" : "折叠", "toggle-collapsed"),
      contextButton("清空封面", "clear-icon"),
      contextButton("打开文件夹", "open-pack-folder"),
    );
    const separator = document.createElement("div");
    separator.className = "er-context-separator";
    menu.append(separator, contextButton("删除表情包", "delete-pack", { danger: true }));
  }
  menu.dataset.open = "true";
  positionContextMenu(menu);
}

function renderMoveContextMenu() {
  const menu = panel.querySelector(".er-context-menu");
  menu.textContent = "";
  const title = document.createElement("div");
  title.className = "er-context-title";
  title.textContent = "移动到";
  menu.appendChild(title);
  snapshot.packs.filter((pack) => pack.name !== contextTarget.package).forEach((pack) => {
    menu.appendChild(contextButton(`${pack.collapsed ? "[折叠] " : ""}${pack.name}`, "move-target", { value: pack.name }));
  });
  const separator = document.createElement("div");
  separator.className = "er-context-separator";
  menu.append(separator, contextButton("新建表情包…", "new-pack"), contextButton("返回", "back"));
  menu.dataset.open = "true";
  positionContextMenu(menu);
}

function handlePanelContextMenu(event) {
  const item = event.target.closest?.(".er-item");
  const packElement = event.target.closest?.(".er-tab, .er-folder-title");
  const packageName = packElement?.closest?.("[data-pack]")?.dataset?.pack || packElement?.dataset?.pack;
  if (!item && (!packageName || isVirtualGroupId(packageName))) return;
  if (item && multiSelectMode) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  hideEmoticonPreview();
  contextPoint = { x: event.clientX, y: event.clientY };
  contextTarget = item ? {
    type: "item",
    path: item.dataset.path,
    package: item.dataset.package,
    name: item.dataset.name,
    label: item.dataset.label || "",
    md5: item.dataset.md5,
    virtual: item.dataset.virtual === "true",
  } : { type: "pack", package: packageName };
  renderDefaultContextMenu();
}

function showToast(message, kind = "success") {
  const toast = panel?.querySelector?.(".er-toast");
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.dataset.kind = kind;
  toast.dataset.open = "true";
  toastTimer = setTimeout(() => { toast.dataset.open = "false"; }, 1800);
}

function createChoicePreview(choice) {
  if (choice.icon) {
    const image = document.createElement("img");
    image.className = "er-choice-preview";
    image.loading = "lazy";
    image.src = toLocalUrl(choice.icon);
    image.alt = "";
    return image;
  }
  const fallback = document.createElement("span");
  fallback.className = "er-choice-fallback";
  fallback.textContent = "☺";
  return fallback;
}

function renderChoiceContent(element, choice) {
  element.textContent = "";
  const label = document.createElement("span");
  label.className = "er-choice-label";
  label.textContent = choice.label;
  element.append(createChoicePreview(choice), label);
}

function showPanelDialog({ title, message = "", inputValue = null, choices = null, confirmLabel = "确定", danger = false, extraAction = null, onConfirm }) {
  const layer = panel.querySelector(".er-dialog-layer");
  layer.textContent = "";
  const dialog = document.createElement("div");
  dialog.className = "er-dialog";
  const titleElement = document.createElement("div");
  titleElement.className = "er-dialog-title";
  titleElement.textContent = title;
  dialog.appendChild(titleElement);
  if (message) {
    const messageElement = document.createElement("div");
    messageElement.className = "er-dialog-message";
    messageElement.textContent = message;
    dialog.appendChild(messageElement);
  }
  let input = null;
  if (inputValue !== null) {
    input = document.createElement("input");
    input.type = "text";
    input.value = inputValue;
    input.spellcheck = false;
    dialog.appendChild(input);
  }
  let choiceControl = null;
  let choiceValue = "";
  if (Array.isArray(choices)) {
    const selectedChoice = choices[0] || null;
    choiceValue = selectedChoice?.value || "";
    choiceControl = document.createElement("div");
    choiceControl.className = "er-choice-select";
    choiceControl.dataset.open = "false";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "er-choice-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    if (selectedChoice) renderChoiceContent(trigger, selectedChoice);
    const menu = document.createElement("div");
    menu.className = "er-choice-menu";
    menu.setAttribute("role", "listbox");
    choices.forEach((choice) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "er-choice-option";
      option.dataset.value = choice.value;
      option.dataset.selected = String(choice.value === choiceValue);
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(choice.value === choiceValue));
      renderChoiceContent(option, choice);
      option.addEventListener("click", (event) => {
        event.stopPropagation();
        choiceValue = choice.value;
        renderChoiceContent(trigger, choice);
        menu.querySelectorAll(".er-choice-option").forEach((candidate) => {
          const selected = candidate.dataset.value === choiceValue;
          candidate.dataset.selected = String(selected);
          candidate.setAttribute("aria-selected", String(selected));
        });
        choiceControl.dataset.open = "false";
        trigger.setAttribute("aria-expanded", "false");
        trigger.focus();
      });
      menu.appendChild(option);
    });
    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      const open = choiceControl.dataset.open !== "true";
      choiceControl.dataset.open = String(open);
      trigger.setAttribute("aria-expanded", String(open));
    });
    trigger.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        choiceControl.dataset.open = "false";
        trigger.setAttribute("aria-expanded", "false");
      }
    });
    choiceControl.append(trigger, menu);
    dialog.appendChild(choiceControl);
  }
  const status = document.createElement("div");
  status.className = "er-dialog-message";
  const actions = document.createElement("div");
  actions.className = "er-dialog-actions";
  const cancel = contextButton("取消", "dialog-cancel");
  const confirm = contextButton(confirmLabel, "dialog-confirm", { danger });
  confirm.className = "er-dialog-confirm";
  const close = () => { layer.dataset.open = "false"; layer.textContent = ""; };
  if (extraAction) {
    const extra = contextButton(extraAction.label, "dialog-extra");
    extra.addEventListener("click", () => {
      close();
      extraAction.onClick();
    });
    actions.appendChild(extra);
  }
  cancel.addEventListener("click", close);
  confirm.addEventListener("click", async () => {
    confirm.disabled = true;
    cancel.disabled = true;
    status.textContent = "正在处理…";
    try {
      await onConfirm(choiceControl ? choiceValue : (input?.value?.trim?.() ?? ""));
      close();
    } catch (error) {
      status.textContent = error?.message || String(error);
      confirm.disabled = false;
      cancel.disabled = false;
    }
  });
  input?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") confirm.click();
    if (event.key === "Escape") close();
  });
  dialog.addEventListener("click", (event) => {
    if (choiceControl && !choiceControl.contains(event.target)) {
      choiceControl.dataset.open = "false";
      choiceControl.querySelector(".er-choice-trigger")?.setAttribute("aria-expanded", "false");
    }
  });
  actions.append(cancel, confirm);
  dialog.append(status, actions);
  layer.appendChild(dialog);
  layer.dataset.open = "true";
  setTimeout(() => {
    (input || choiceControl?.querySelector(".er-choice-trigger"))?.focus();
    input?.select();
  });
}

function getSelectionKey(packageName, name) {
  return `${packageName}\u0000${name}`;
}

function clearDropIndicators() {
  if (dropIndicatorItem) delete dropIndicatorItem.dataset.dropPosition;
  dropIndicatorItem = null;
}

function clearItemDragState() {
  clearDropIndicators();
  if (dragState?.item) delete dragState.item.dataset.dragging;
  transparentDragImage?.remove?.();
  transparentDragImage = null;
  dragState = null;
  suppressItemClick = false;
}

function getTransparentDragImage() {
  if (transparentDragImage?.isConnected) return transparentDragImage;
  transparentDragImage = document.createElement("canvas");
  transparentDragImage.width = 1;
  transparentDragImage.height = 1;
  transparentDragImage.setAttribute("aria-hidden", "true");
  Object.assign(transparentDragImage.style, {
    position: "fixed",
    top: "-2px",
    left: "-2px",
    width: "1px",
    height: "1px",
    opacity: "0",
    pointerEvents: "none",
  });
  document.body.appendChild(transparentDragImage);
  return transparentDragImage;
}

function updateActivePackTitle() {
  if (!panel?.isConnected) return;
  const folder = folderElements.get(activePackName);
  const name = folder?.querySelector(".er-folder-title > span")?.textContent || "本地表情";
  panel.querySelector(".er-pack-title").textContent = multiSelectMode && !isVirtualGroupId(activePackName)
    ? `表情与表情包可拖动排序 · ${name}`
    : name;
}

function ordersEqual(left, right) {
  return left?.length === right?.length && left.every((md5, index) => md5 === right[index]);
}

function hasEditDraft() {
  return editDraftOrders.size > 0 || !ordersEqual(editDraftPackOrder, editOriginalPackOrder);
}

function updateMultiSelectUi({ reconcileItems = true } = {}) {
  if (!panel?.isConnected) return;
  if (reconcileItems && selectedItems.size) {
    const validKeys = new Set((snapshot?.packs || []).flatMap((pack) =>
      pack.items.map((item) => getSelectionKey(pack.name, item.name))));
    selectedItems.forEach((_item, key) => {
      if (!validKeys.has(key)) selectedItems.delete(key);
    });
  }
  const count = selectedItems.size;
  panel.dataset.multiSelect = String(multiSelectMode);
  const countElement = panel.querySelector(".er-edit-count");
  const moveButton = panel.querySelector(".er-batch-move");
  const deleteButton = panel.querySelector(".er-batch-delete");
  const completeButton = panel.querySelector(".er-edit-complete");
  const toggleButton = panel.querySelector(".er-edit");
  const draftChanged = hasEditDraft();
  const changedPackCount = editDraftOrders.size + (ordersEqual(editDraftPackOrder, editOriginalPackOrder) ? 0 : 1);
  if (countElement) {
    countElement.hidden = !multiSelectMode;
    countElement.textContent = `已选 ${count}${draftChanged ? ` · ${changedPackCount} 项待保存` : ""}`;
  }
  if (moveButton) {
    moveButton.hidden = !multiSelectMode;
    moveButton.disabled = count === 0 || draftChanged || editSaveInFlight;
    moveButton.title = draftChanged ? "请先完成或取消排序" : "移动所选表情";
  }
  if (deleteButton) {
    deleteButton.hidden = !multiSelectMode;
    deleteButton.disabled = count === 0 || editSaveInFlight;
    deleteButton.title = draftChanged ? "删除前会自动保存当前排序" : "删除所选表情";
  }
  if (completeButton) {
    completeButton.hidden = !multiSelectMode;
    completeButton.disabled = editSaveInFlight;
    setActionIcon(completeButton, editSaveInFlight ? "busy" : "complete");
  }
  if (toggleButton) {
    setActionIcon(toggleButton, multiSelectMode ? "cancel" : "edit");
    toggleButton.disabled = editSaveInFlight;
  }
  if (reconcileItems) {
    panel.querySelectorAll(".er-item").forEach((item) => {
      const selectable = item.dataset.virtual !== "true";
      item.dataset.selected = String(selectable && selectedItems.has(getSelectionKey(item.dataset.package, item.dataset.name)));
      item.draggable = multiSelectMode && selectable && !editSaveInFlight;
      if (multiSelectMode && selectable) item.title = "拖动调整同一表情包内顺序；点击选择";
      else item.removeAttribute("title");
    });
  }
  updateActivePackTitle();
}

function clearEditSessionState() {
  multiSelectMode = false;
  selectedItems.clear();
  editOriginalOrders.clear();
  editDraftOrders.clear();
  editOriginalPackOrder = [];
  editDraftPackOrder = [];
  editSaveInFlight = false;
  pendingReorderPackages.clear();
  clearItemDragState();
  clearPackDragState();
}

function exitMultiSelectMode() {
  const scrollAnchor = editScrollAnchor ?? captureContentScroll();
  activePackName = editPreviousActivePackName || activePackName;
  clearEditSessionState();
  editPreviousActivePackName = "";
  editScrollAnchor = null;
  if (!snapshot || !panel?.isConnected) return updateMultiSelectUi();
  chooseValidActivePack();
  renderPanel({ scrollAnchor });
}

function resetEditBaselinesFromSnapshot() {
  editOriginalOrders.clear();
  editDraftOrders.clear();
  for (const pack of snapshot?.packs || []) editOriginalOrders.set(pack.name, pack.items.map((item) => item.md5));
  const snapshotNames = new Set((snapshot?.packs || []).map((pack) => pack.name));
  const protocolOrder = Array.isArray(snapshot?.packOrder)
    && snapshot.packOrder.length === snapshotNames.size
    && new Set(snapshot.packOrder).size === snapshotNames.size
    && snapshot.packOrder.every((name) => snapshotNames.has(name))
    ? snapshot.packOrder
    : (snapshot?.packs || []).map((pack) => pack.name);
  editOriginalPackOrder = [...protocolOrder];
  editDraftPackOrder = [...editOriginalPackOrder];
}

function enterEditSession() {
  editPreviousActivePackName = activePackName;
  editScrollAnchor = captureContentScroll();
  multiSelectMode = true;
  selectedItems.clear();
  resetEditBaselinesFromSnapshot();
  const fromVirtual = isVirtualGroupId(activePackName);
  if (fromVirtual) activePackName = editDraftPackOrder[0] || "";
  chooseValidActivePack();
  renderPanel({ scrollAnchor: fromVirtual ? null : editScrollAnchor });
}

function toggleEditMode(event) {
  event?.stopPropagation?.();
  hideEmoticonPreview();
  closeContextMenu();
  if (!snapshot || editSaveInFlight) return;
  if (multiSelectMode) {
    const hadDraft = hasEditDraft();
    exitMultiSelectMode();
    if (hadDraft) showToast("已取消排序修改");
  } else enterEditSession();
}

function toggleSelectedItem(item) {
  if (item.dataset.virtual === "true") return;
  const identity = { package: item.dataset.package, name: item.dataset.name };
  const key = getSelectionKey(identity.package, identity.name);
  if (selectedItems.has(key)) selectedItems.delete(key);
  else selectedItems.set(key, identity);
  item.dataset.selected = String(selectedItems.has(key));
  updateMultiSelectUi({ reconcileItems: false });
}

function handleItemDragStart(event) {
  const item = event.target.closest?.(".er-item");
  if (!item || !multiSelectMode || item.dataset.virtual === "true" || editSaveInFlight) {
    event.preventDefault();
    return;
  }
  hideEmoticonPreview();
  closeContextMenu();
  clearDropIndicators();
  suppressItemClick = true;
  dragState = {
    item,
    package: item.dataset.package,
  };
  item.dataset.dragging = "true";
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", item.dataset.md5);
    const image = item.querySelector("img");
    const imageRect = image?.getBoundingClientRect?.();
    if (image?.complete && image.naturalWidth > 0 && imageRect?.width > 0 && imageRect?.height > 0) {
      event.dataTransfer.setDragImage(image, Math.round(imageRect.width / 2), Math.round(imageRect.height / 2));
    } else {
      event.dataTransfer.setDragImage(getTransparentDragImage(), 0, 0);
    }
  }
}

function autoScrollDuringDrag(event) {
  const content = panel?.querySelector?.(".er-content");
  if (!content) return;
  const rect = content.getBoundingClientRect();
  const edge = Math.min(44, rect.height / 4);
  if (event.clientY < rect.top + edge) content.scrollTop -= 20;
  else if (event.clientY > rect.bottom - edge) content.scrollTop += 20;
}

function handleItemDragOver(event) {
  if (!dragState || editSaveInFlight) return;
  autoScrollDuringDrag(event);
  const target = event.target.closest?.(".er-item");
  if (!target || target === dragState.item || target.dataset.virtual === "true" || target.dataset.package !== dragState.package) {
    clearDropIndicators();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    return;
  }
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  const rect = target.getBoundingClientRect();
  if (dropIndicatorItem !== target) clearDropIndicators();
  dropIndicatorItem = target;
  target.dataset.dropPosition = event.clientX < rect.left + rect.width / 2 ? "before" : "after";
}

function updateSnapshotItemOrder(packageName, md5Order) {
  const pack = snapshot?.packs?.find?.((candidate) => candidate.name === packageName);
  if (!pack) return;
  const byMd5 = new Map(pack.items.map((item) => [item.md5, item]));
  pack.items = md5Order.map((md5) => byMd5.get(md5)).filter(Boolean);
  pack.icon = pack.items.find((item) => item.icon)?.path || pack.items[0]?.path || "";
}

function handleItemDrop(event) {
  if (!dragState || editSaveInFlight) return;
  const target = event.target.closest?.(".er-item");
  const position = target?.dataset?.dropPosition;
  if (!target || target === dragState.item || target.dataset.package !== dragState.package || !position) return;
  event.preventDefault();
  const source = dragState.item;
  const grid = source.closest(".er-grid");
  if (!grid || target.closest(".er-grid") !== grid) return;
  const previousOrder = Array.from(grid.querySelectorAll(".er-item")).map((item) => item.dataset.md5);
  if (position === "after") target.after(source);
  else target.before(source);
  const md5Order = Array.from(grid.querySelectorAll(".er-item")).map((item) => item.dataset.md5);
  clearDropIndicators();
  if (ordersEqual(md5Order, previousOrder)) return;
  const packageName = dragState.package;
  const originalOrder = editOriginalOrders.get(packageName);
  if (ordersEqual(md5Order, originalOrder)) editDraftOrders.delete(packageName);
  else editDraftOrders.set(packageName, md5Order);
  // 取消草稿时，即使没有常用度排序，也要按原顺序复原已移动的图片。
  grid.dataset.reordered = "true";
  updateMultiSelectUi({ reconcileItems: false });
  showToast(editDraftOrders.has(packageName) ? "顺序已调整，点击完成保存" : "已恢复这个表情包的原顺序");
}

function handleItemDragEnd() {
  clearDropIndicators();
  if (dragState?.item) delete dragState.item.dataset.dragging;
  transparentDragImage?.remove?.();
  transparentDragImage = null;
  dragState = null;
  setTimeout(() => { suppressItemClick = false; });
}

function clearPackDragState() {
  if (packDragState?.tab) {
    delete packDragState.tab.dataset.dragging;
    if (packDragState.tab.hasPointerCapture?.(packDragState.pointerId)) {
      packDragState.tab.releasePointerCapture(packDragState.pointerId);
    }
  }
  packDragState = null;
}

function updatePackDraftOrderFromRail() {
  const tabs = panel?.querySelector?.(".er-tabs");
  if (!tabs || !editDraftPackOrder.length) return;
  const visibleOrder = Array.from(tabs.querySelectorAll(":scope > .er-tab"), (tab) => tab.dataset.pack);
  const visibleNames = new Set(visibleOrder);
  let visibleIndex = 0;
  editDraftPackOrder = editDraftPackOrder.map((name) =>
    visibleNames.has(name) ? visibleOrder[visibleIndex++] : name);

  const content = panel.querySelector(".er-content");
  const folders = new Map(Array.from(content.querySelectorAll(":scope > .er-folder"), (folder) => [folder.dataset.pack, folder]));
  editDraftPackOrder.forEach((name) => {
    const folder = folders.get(name);
    if (folder) content.appendChild(folder);
  });
  scheduleFolderPositionRefresh();
  updateMultiSelectUi({ reconcileItems: false });
}

function handlePackPointerDown(event) {
  const tab = event.target.closest?.(".er-tabs > .er-tab");
  if (!tab || !multiSelectMode || editSaveInFlight || event.button !== 0) return;
  packDragState = {
    pointerId: event.pointerId,
    tab,
    startX: event.clientX,
    startY: event.clientY,
    moved: false,
  };
  tab.setPointerCapture?.(event.pointerId);
  log("pack.dragStart", { package: tab.dataset.pack });
}

function handlePackPointerMove(event) {
  const state = packDragState;
  if (!state || state.pointerId !== event.pointerId || !multiSelectMode || editSaveInFlight) return;
  if (!state.moved && Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 5) return;
  state.moved = true;
  state.tab.dataset.dragging = "true";
  event.preventDefault();

  const tabs = panel.querySelector(".er-tabs");
  const tabsRect = tabs.getBoundingClientRect();
  if (event.clientY < tabsRect.top + 24) tabs.scrollTop -= 12;
  else if (event.clientY > tabsRect.bottom - 24) tabs.scrollTop += 12;

  const candidates = Array.from(tabs.querySelectorAll(":scope > .er-tab")).filter((tab) => tab !== state.tab);
  const insertBefore = candidates.find((tab) => {
    const rect = tab.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2;
  });
  if (state.tab.nextElementSibling === insertBefore || (!insertBefore && state.tab === tabs.lastElementChild)) return;
  tabs.insertBefore(state.tab, insertBefore || null);
  updatePackDraftOrderFromRail();
}

function handlePackPointerEnd(event) {
  const state = packDragState;
  if (!state || state.pointerId !== event.pointerId) return;
  const moved = state.moved;
  const packageName = state.tab.dataset.pack;
  clearPackDragState();
  if (!moved) return;
  suppressTabClick = true;
  setTimeout(() => { suppressTabClick = false; });
  setActivePack(packageName);
  log("pack.dragEnd", { package: packageName, packOrder: editDraftPackOrder });
  showToast(ordersEqual(editDraftPackOrder, editOriginalPackOrder) ? "已恢复表情包原顺序" : "表情包顺序已调整，点击完成保存");
}

async function saveEditDraft() {
  const changes = Array.from(editDraftOrders, ([packageName, md5Order]) => ({ package: packageName, md5Order: [...md5Order] }));
  const packOrderChanged = !ordersEqual(editDraftPackOrder, editOriginalPackOrder);
  if (!changes.length && !packOrderChanged) return { success: true, savedPackages: [], packOrderSaved: false };
  editSaveInFlight = true;
  pendingReorderPackages.clear();
  changes.forEach((change) => pendingReorderPackages.add(change.package));
  updateMultiSelectUi();
  const savedPackages = [];
  let packOrderSaved = false;
  try {
    for (const change of changes) {
      await window.emoRepoLL.reorderEmoticons(change);
      updateSnapshotItemOrder(change.package, change.md5Order);
      invalidateVirtualGroups();
      editOriginalOrders.set(change.package, [...change.md5Order]);
      editDraftOrders.delete(change.package);
      savedPackages.push(change.package);
    }
    if (packOrderChanged) {
      await window.emoRepoLL.reorderPacks({ packOrder: [...editDraftPackOrder] });
      const byName = new Map(snapshot.packs.map((pack) => [pack.name, pack]));
      snapshot.packs = editDraftPackOrder.map((name) => byName.get(name)).filter(Boolean);
      snapshot.packOrder = [...editDraftPackOrder];
      editOriginalPackOrder = [...editDraftPackOrder];
      packOrderSaved = true;
    }
    return { success: true, savedPackages, packOrderSaved };
  } catch (error) {
    return { success: false, savedPackages, packOrderSaved, error };
  } finally {
    editSaveInFlight = false;
    pendingReorderPackages.clear();
    updateMultiSelectUi();
  }
}

async function completeEditSession(event) {
  event?.stopPropagation?.();
  if (!multiSelectMode || editSaveInFlight) return;
  if (!hasEditDraft()) {
    exitMultiSelectMode();
    return;
  }
  const result = await saveEditDraft();
  if (result.success) {
    const scrollAnchor = captureContentScroll();
    clearEditSessionState();
    editPreviousActivePackName = "";
    editScrollAnchor = null;
    chooseValidActivePack();
    renderPanel({ scrollAnchor });
    const savedCount = result.savedPackages.length + (result.packOrderSaved ? 1 : 0);
    showToast(`已保存 ${savedCount} 项排序`);
  } else {
    const message = result.error?.message || String(result.error);
    const savedCount = result.savedPackages.length + (result.packOrderSaved ? 1 : 0);
    const savedPrefix = savedCount ? `已保存 ${savedCount} 项；` : "";
    showToast(`${savedPrefix}剩余排序未保存，可重试：${message}`, "error");
    log("edit.reorderFailed", { savedPackages: result.savedPackages, packOrderSaved: result.packOrderSaved, message });
  }
}

function showBatchMoveDialog(event) {
  event?.stopPropagation?.();
  if (hasEditDraft()) {
    showToast("请先完成或取消排序", "error");
    return;
  }
  const items = Array.from(selectedItems.values());
  if (!items.length) return;
  showPanelDialog({
    title: `移动 ${items.length} 个表情`,
    message: "可以跨表情包选择；已经位于目标表情包中的项目会跳过。",
    choices: snapshot.packs.map((pack) => ({
      value: pack.name,
      label: `${pack.collapsed ? "[折叠] " : ""}${pack.name}`,
      icon: pack.icon,
    })),
    confirmLabel: "移动",
    extraAction: { label: "新建表情包", onClick: showBatchNewPackDialog },
    onConfirm: async (targetPackage) => {
      const result = await window.emoRepoLL.moveEmoticonsBatch({ items, targetPackage });
      exitMultiSelectMode();
      await refreshPanel();
      const suffix = result.failed ? `，${result.failed} 个失败` : (result.skipped ? `，${result.skipped} 个已在目标包` : "");
      showToast(`已移动 ${result.succeeded} 个${suffix}`, result.failed && !result.succeeded ? "error" : "success");
    },
  });
}

function showBatchNewPackDialog(event) {
  event?.stopPropagation?.();
  if (hasEditDraft()) {
    showToast("请先完成或取消排序", "error");
    return;
  }
  const items = Array.from(selectedItems.values());
  if (!items.length) return;
  showPanelDialog({
    title: `新建表情包并移动 ${items.length} 个表情`,
    message: "新表情包会追加到仓库末尾；部分移动失败时会保留已移入的表情。",
    inputValue: "",
    confirmLabel: "创建并移动",
    onConfirm: async (targetPackage) => {
      if (!targetPackage) throw new Error("表情包名称不能为空");
      const result = await window.emoRepoLL.createPackAndMoveBatch({ items, targetPackage });
      if (!result.succeeded) throw new Error(result.results?.[0]?.error || "所选表情均未能移动，新表情包已撤销");
      exitMultiSelectMode();
      await refreshPanel();
      showToast(`已移动 ${result.succeeded} 个到 ${targetPackage}${result.failed ? `，${result.failed} 个失败` : ""}`,
        result.failed ? "error" : "success");
    },
  });
}

function confirmBatchDelete(event) {
  event?.stopPropagation?.();
  const items = Array.from(selectedItems.values());
  if (!items.length) return;
  showPanelDialog({
    title: "删除所选表情？",
    message: `将从仓库删除所选的 ${items.length} 个表情；操作完成后会按现有规则同步到 Git。`,
    confirmLabel: "删除",
    danger: true,
    onConfirm: async () => {
      const saveResult = await saveEditDraft();
      if (!saveResult.success) {
        const message = saveResult.error?.message || String(saveResult.error);
        throw new Error(`删除前保存排序失败：${message}`);
      }
      internalRepositoryMutationReason = "delete-emoticons-batch";
      let result;
      try {
        result = await window.emoRepoLL.deleteEmoticonsBatch({ items });
      } finally {
        internalRepositoryMutationReason = "";
      }
      await refreshPanel();
      resetEditBaselinesFromSnapshot();
      updateMultiSelectUi();
      const suffix = result.failed ? `，${result.failed} 个失败` : "";
      showToast(`已删除 ${result.succeeded} 个${suffix}`, result.failed && !result.succeeded ? "error" : "success");
    },
  });
}

async function runContextMutation(label, operation) {
  try {
    await operation();
    showToast(label);
    await refreshPanel();
  } catch (error) {
    showToast(error?.message || String(error), "error");
    log("repository.mutationFailed", { label, message: error?.message || String(error) });
  }
}

async function handleContextMenuClick(event) {
  event.stopPropagation();
  const button = event.target.closest("button[data-action]");
  const action = button?.dataset.action;
  if (!action || !contextTarget) return;
  const target = { ...contextTarget };
  if (action === "move") return renderMoveContextMenu();
  if (action === "back") return renderDefaultContextMenu();
  closeContextMenu();
  try {
    if (action === "copy") {
      await window.emoRepoLL.copyImage({ package: target.package, name: target.name });
      showToast("已复制表情");
    } else if (action === "open-item-folder") {
      await window.emoRepoLL.openPath({ package: target.package, name: target.name });
    } else if (action === "open-pack-folder") {
      await window.emoRepoLL.openPath({ package: target.package });
    } else if (action === "edit-label") {
      showPanelDialog({
        title: "编辑名称",
        message: "最多 64 个字符，留空清除名称。",
        inputValue: target.label,
        confirmLabel: "保存",
        onConfirm: async (label) => {
          await window.emoRepoLL.setEmoticonLabel({ package: target.package, name: target.name, label });
          await refreshPanel();
          showToast(label ? "名称已保存" : "名称已清除");
        },
      });
    } else if (action === "set-icon") {
      await runContextMutation("已设为封面", () => window.emoRepoLL.setPackIcon({ package: target.package, md5: target.md5 }));
    } else if (action === "clear-icon") {
      await runContextMutation("已清空封面", () => window.emoRepoLL.setPackIcon({ package: target.package, md5: null }));
    } else if (action === "delete-item") {
      await runContextMutation("已删除表情", () => window.emoRepoLL.deleteEmoticon({ package: target.package, name: target.name }));
    } else if (action === "move-target") {
      const destination = button.dataset.value;
      await runContextMutation(`已移动到 ${destination}`, () => window.emoRepoLL.moveEmoticon({ sourcePackage: target.package, name: target.name, targetPackage: destination }));
    } else if (action === "new-pack") {
      showPanelDialog({
        title: "新建表情包并移动",
        message: "新表情包会追加到仓库末尾。",
        inputValue: "",
        confirmLabel: "创建并移动",
        onConfirm: async (newName) => {
          if (!newName) throw new Error("表情包名称不能为空");
          await window.emoRepoLL.createPackAndMove({ sourcePackage: target.package, name: target.name, targetPackage: newName });
          showToast(`已移动到 ${newName}`);
          await refreshPanel();
        },
      });
    } else if (action === "toggle-collapsed") {
      const pack = snapshot.packs.find((candidate) => candidate.name === target.package);
      await runContextMutation(pack?.collapsed ? "已取消折叠" : "已折叠", () => window.emoRepoLL.setPackCollapsed({ package: target.package, collapsed: !pack?.collapsed }));
    } else if (action === "rename-pack") {
      showPanelDialog({
      title: "重命名表情包",
      inputValue: target.package,
      confirmLabel: "重命名",
      onConfirm: async (newName) => {
        if (!newName) throw new Error("表情包名称不能为空");
        await window.emoRepoLL.renamePack({ oldName: target.package, newName });
        activePackName = newName;
        showToast("表情包已重命名");
        await refreshPanel();
      },
      });
    } else if (action === "delete-pack") {
      const pack = snapshot.packs.find((candidate) => candidate.name === target.package);
      showPanelDialog({
      title: "删除表情包？",
      message: `将删除“${target.package}”及其中 ${pack?.items?.length || 0} 张表情，此操作会同步到 Git 仓库。`,
      confirmLabel: "删除",
      danger: true,
      onConfirm: async () => {
        await window.emoRepoLL.deletePack({ package: target.package });
        activePackName = "";
        showToast("表情包已删除");
        await refreshPanel();
      },
      });
    }
  } catch (error) {
    showToast(error?.message || String(error), "error");
    log("contextMenu.actionFailed", { action, message: error?.message || String(error) });
  }
}

async function handlePanelClick(event) {
  closeContextMenu();
  const tab = event.target.closest(".er-tab");
  if (tab) {
    if (suppressTabClick) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    hideEmoticonPreview();
    jumpToPack(tab.dataset.pack, true);
    return;
  }
  const item = event.target.closest(".er-item");
  if (!item) return;
  if (suppressItemClick) return;
  hideEmoticonPreview();
  if (multiSelectMode) {
    toggleSelectedItem(item);
    return;
  }
  const success = await insertImage(item.dataset.path, 1);
  if (!success) {
    log("editor.missing", collectEditorDiagnostics());
    return;
  }
  try {
    recentUseInFlight = true;
    await window.emoRepoLL.recordUse({ package: item.dataset.package, name: item.dataset.name });
  } catch (error) {
    log("recent.writeFailed", { message: error?.message || String(error) });
    showToast(`已插入，使用记录保存失败：${error?.message || error}`, "error");
    return;
  } finally {
    recentUseInFlight = false;
  }
  closePanel("item-inserted");
}

function setActivePack(packName, { scrollRail = true } = {}) {
  const folder = folderElements.get(packName);
  if (!folder) return;
  activePackName = packName;
  if (activeTabElement && activeTabElement !== tabElements.get(packName)) activeTabElement.dataset.active = "false";
  activeTabElement = tabElements.get(packName) || null;
  if (activeTabElement) activeTabElement.dataset.active = "true";
  updateActivePackTitle();
  if (scrollRail && activeTabElement?.parentElement?.classList?.contains("er-tabs")) {
    activeTabElement.scrollIntoView?.({ block: "nearest" });
  }
}

function getScrollTopForFolder(content, folder, offset = 0) {
  const contentRect = content.getBoundingClientRect();
  const folderRect = folder.getBoundingClientRect();
  return Math.max(folderRect.top - contentRect.top + content.scrollTop - offset, 0);
}

function scrollContentInstantly(content, top) {
  if (typeof content?.scrollTo === "function") {
    try {
      content.scrollTo({ top, behavior: "instant" });
      return;
    } catch {
      // Older Chromium versions do not accept the instant keyword.
    }
  }
  const previousScrollBehavior = content.style.scrollBehavior;
  content.style.scrollBehavior = "auto";
  content.scrollTop = top;
  content.style.scrollBehavior = previousScrollBehavior;
}

function jumpToPack(packName, smooth = true) {
  const content = panel?.querySelector?.(".er-content");
  const folder = folderElements.get(packName);
  if (!content || !folder) return;
  hydrateFolder(folder);
  preloadFolderViewport(folder, content);
  setActivePack(packName);
  const top = Math.min(getScrollTopForFolder(content, folder, 8), Math.max(content.scrollHeight - content.clientHeight, 0));
  pendingJumpPackName = packName;
  pendingJumpUntil = performance.now() + (smooth ? 800 : 80);
  pendingJumpScrollTop = top;
  if (smooth && typeof content.scrollTo === "function") content.scrollTo({ top, behavior: "smooth" });
  else {
    scrollContentInstantly(content, top);
    requestAnimationFrame(() => {
      if (pendingJumpPackName !== packName || !folder.isConnected || !content.isConnected) return;
      const correctedTop = Math.min(getScrollTopForFolder(content, folder, 8), Math.max(content.scrollHeight - content.clientHeight, 0));
      if (Math.abs(content.scrollTop - correctedTop) <= 1) return;
      scrollContentInstantly(content, correctedTop);
      pendingJumpScrollTop = correctedTop;
    });
  }
  log("pack.jump", { package: packName, top, smooth });
}

function clearPendingPackJump() {
  pendingJumpPackName = "";
  pendingJumpUntil = 0;
  pendingJumpScrollTop = 0;
}

function syncActivePackFromScroll() {
  activePackSyncTimer = null;
  const content = panel?.querySelector?.(".er-content");
  if (!content || !folderPositions.length) {
    scheduleFolderPositionRefresh();
    return;
  }
  if (pendingJumpPackName && performance.now() < pendingJumpUntil) {
    const pendingName = pendingJumpPackName;
    const pendingFolder = folderElements.get(pendingName);
    if (pendingFolder && Math.abs(content.scrollTop - pendingJumpScrollTop) > 2) {
      setActivePack(pendingJumpPackName);
      return;
    }
    clearPendingPackJump();
    if (pendingFolder) {
      setActivePack(pendingName);
      return;
    }
  }
  clearPendingPackJump();
  const threshold = content.scrollTop + Math.min(48, content.clientHeight * 0.15);
  let active = folderPositions[0];
  let low = 0;
  let high = folderPositions.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (folderPositions[middle].top <= threshold) {
      active = folderPositions[middle];
      low = middle + 1;
    } else high = middle - 1;
  }
  if (content.scrollTop + content.clientHeight >= content.scrollHeight - 2) active = folderPositions.at(-1);
  if (active) setActivePack(active.packageName);
}

function handlePanelScroll() {
  hideEmoticonPreview();
  closeContextMenu();
  clearTimeout(activePackSyncTimer);
  activePackSyncTimer = setTimeout(syncActivePackFromScroll, 20);
}

function ensureEmoticonPreview() {
  const host = getPanelInputArea();
  if (!host) return null;
  if (!emoticonPreview?.isConnected) {
    emoticonPreview = document.createElement("div");
    emoticonPreview.className = "emorepo-ll-emoticon-preview";
    emoticonPreview.dataset.open = "false";
    emoticonPreview.setAttribute("aria-hidden", "true");
    emoticonPreview.innerHTML = '<img alt=""><span></span>';
  }
  if (emoticonPreview.parentElement !== host) host.appendChild(emoticonPreview);
  return emoticonPreview;
}

function positionEmoticonPreview(target) {
  const preview = emoticonPreview;
  const inputArea = getPanelInputArea();
  if (!preview || !inputArea || !target?.isConnected) return false;
  const areaRect = inputArea.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const gap = 8;
  const edge = 8;
  const topBoundary = getChatContentTop(inputArea) + edge;
  const bottomBoundary = areaRect.top - gap;
  const size = Math.min(220, areaRect.width - edge * 2, bottomBoundary - topBoundary);
  if (size < 120) return false;
  const minLeft = areaRect.left + edge;
  const maxLeft = areaRect.right - edge - size;
  const maxTop = bottomBoundary - size;
  let left = targetRect.left + targetRect.width / 2 - size / 2;
  const aboveTop = targetRect.top - size - gap;
  const belowTop = targetRect.bottom + gap;
  let top;
  let placement;
  if (aboveTop >= topBoundary) {
    top = aboveTop;
    placement = "above";
  } else if (belowTop <= maxTop) {
    top = belowTop;
    placement = "below";
  } else {
    top = Math.max(topBoundary, Math.min(maxTop, belowTop));
    placement = top >= targetRect.bottom ? "below" : "above";
  }
  left = Math.min(maxLeft, Math.max(minLeft, left));
  top = Math.min(maxTop, Math.max(topBoundary, top));
  preview.style.left = `${Math.round(left - areaRect.left)}px`;
  preview.style.top = `${Math.round(top - areaRect.top)}px`;
  preview.style.width = `${Math.round(size)}px`;
  preview.style.height = `${Math.round(size)}px`;
  preview.dataset.placement = placement;
  return true;
}

function showEmoticonPreview(item) {
  if (panel?.dataset.open !== "true" || !item?.isConnected) return;
  const sourceImage = item.querySelector("img");
  const src = sourceImage?.currentSrc || sourceImage?.src;
  if (!src) return;
  const preview = ensureEmoticonPreview();
  if (!preview) return;
  const image = preview.querySelector("img");
  image.src = src;
  image.alt = item.dataset.label || "表情预览";
  preview.querySelector("span").textContent = item.dataset.label || "";
  if (!positionEmoticonPreview(item)) return;
  preview.dataset.open = "true";
  preview.setAttribute("aria-hidden", "false");
}

function hideEmoticonPreview() {
  clearTimeout(emoticonPreviewTimer);
  emoticonPreviewTimer = null;
  if (!emoticonPreview) return;
  emoticonPreview.dataset.open = "false";
  emoticonPreview.setAttribute("aria-hidden", "true");
}

function handleEmoticonMouseOver(event) {
  const item = event.target.closest?.(".er-item");
  if (!item || item.contains(event.relatedTarget)) return;
  hideEmoticonPreview();
  emoticonPreviewTimer = setTimeout(() => showEmoticonPreview(item), 350);
}

function handleEmoticonMouseOut(event) {
  const item = event.target.closest?.(".er-item");
  if (item && !item.contains(event.relatedTarget)) hideEmoticonPreview();
}

function toLocalUrl(path) {
  const encoded = String(path || "")
    .replaceAll("\\", "/")
    .split("/")
    .map((part) => encodeURIComponent(encodeURIComponent(part)))
    .join("/");
  return `local:///${encoded}`;
}

async function insertImage(path, picSubType) {
  const ckEditor = findVisible([".ck.ck-content.ck-editor__editable", ".ck-editor__editable"])
    .find((element) => element.ckeditorInstance?.model);
  if (ckEditor) {
    const model = ckEditor.ckeditorInstance.model;
    model.change((writer) => {
      const position = model.document.selection.getFirstPosition();
      const node = writer.createElement("msg-img", { data: JSON.stringify({ type: "pic", src: path, picSubType }) });
      writer.insert(node, position);
      writer.setSelection(writer.createPositionAt(node, "after"));
    });
    log("editor.inserted", { type: "ckeditor", path });
    return true;
  }
  const editor = findVisible([".ProseMirror.ExEditor-qq-msg-editor", ".ExEditor-qq-msg-editor", ".ProseMirror"])[0];
  const view = findProseMirrorView(editor);
  const nodeType = view?.state?.schema?.nodes?.msgPic;
  if (!view || !nodeType) return false;
  const item = { type: "pic", src: path, path, sourcePath: path, localPath: path, picSubType, thumbUrl: "" };
  const source = {
    item,
    data: JSON.stringify({ type: "pic", src: path, picSubType }),
    type: "pic",
    src: path,
    path,
    sourcePath: path,
    localPath: path,
    picSubType,
  };
  const attrs = Object.keys(nodeType.attrs || {}).length
    ? Object.fromEntries(Object.keys(nodeType.attrs).map((name) => [name, source[name] ?? null]))
    : { item };
  let node = null;
  try {
    node = nodeType.createAndFill(attrs) || nodeType.create(attrs);
  } catch (error) {
    log("editor.nodeFailed", { message: error?.message || String(error), attrs: Object.keys(attrs) });
  }
  if (!node) return false;
  try {
    view.focus();
    view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
    log("editor.inserted", { type: "prosemirror", path, attrs: Object.keys(attrs) });
    return true;
  } catch (error) {
    log("editor.dispatchFailed", { message: error?.message || String(error) });
    return false;
  }
}

function findVisible(selectors) {
  return selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector))).filter(isVisible);
}

function isProseMirrorView(value) {
  return Boolean(value && typeof value === "object" && value.state?.schema?.nodes && typeof value.dispatch === "function");
}

function findViewInValue(value, seen = new WeakSet(), depth = 0) {
  if (!value || typeof value !== "object" || seen.has(value) || depth > 12) return null;
  if (isProseMirrorView(value)) return value;
  if (value instanceof Node || value === window || value === document) return null;
  seen.add(value);
  for (const key of ["view", "editorView", "pmView", "parent", "root", "docView"]) {
    const result = findViewInValue(value[key], seen, depth + 1);
    if (result) return result;
  }
  for (const key of Object.keys(value).slice(0, 80)) {
    const result = findViewInValue(value[key], seen, depth + 1);
    if (result) return result;
  }
  return null;
}

function findProseMirrorView(editor) {
  if (!editor) return null;
  // QQ 9.9.36 的根 ViewDesc 不再保留 EditorView；实际视图挂在编辑器组件的
  // vnode.props.editor.config.customPlugins[].editor.view 上。
  const editorRoot = editor.closest?.(".qq-msg-editor");
  for (const component of [...(editorRoot?.__VUE__ ?? []), ...(editor.__VUE__ ?? [])]) {
    if (!component || typeof component !== "object") continue;
    const plugins = component.vnode?.props?.editor?.config?.customPlugins;
    if (!Array.isArray(plugins)) continue;
    for (const plugin of plugins) {
      const view = plugin?.editor?.view;
      if (!isProseMirrorView(view)) continue;
      if (view.dom === editor || editor.contains(view.dom) || view.dom?.contains?.(editor)) return view;
    }
  }
  const direct = findViewInValue(editor.pmViewDesc);
  if (direct) return direct;
  for (const element of [editor, editor.closest?.(".qq-msg-editor"), editor.parentElement].filter(Boolean)) {
    for (const key of Object.getOwnPropertyNames(element).slice(0, 120)) {
      const result = findViewInValue(element[key]);
      if (result) return result;
    }
    for (const component of [
      ...(Array.isArray(element.__VUE__) ? element.__VUE__ : []),
      element.__vueParentComponent,
      element.__vue_app__?._instance,
    ].filter(Boolean)) {
      const result = findViewInValue(component);
      if (result) return result;
    }
  }
  return null;
}

function collectEditorDiagnostics() {
  return [".ck-editor__editable", ".ProseMirror", ".ExEditor-qq-msg-editor"].map((selector) => ({
    selector,
    count: document.querySelectorAll(selector).length,
    visible: Array.from(document.querySelectorAll(selector)).filter(isVisible).length,
  }));
}

async function onSettingWindowCreated(view) {
  injectStyle();
  view.setAttribute?.("data-title", "EmoRepo");
  view.innerHTML = `
    <div class="emorepo-ll-settings">
      <setting-section data-title="表情仓库">
        <setting-panel>
          <div class="er-settings-list">
            <div class="er-setting-row er-setting-row--path">
              <div class="er-setting-copy">
                <label class="er-setting-title" for="emorepo-ll-repository">EmoRepo 仓库位置</label>
                <div class="er-setting-description">选择 EmoRepo Git 仓库。旧仓库将在首次写入或拉齐远端后升级至 v3。</div>
              </div>
              <div class="er-path-row"><input id="emorepo-ll-repository" class="er-repository" type="text" readonly><button class="er-select" type="button">选择目录</button></div>
            </div>
            <div class="er-setting-row">
              <div class="er-setting-copy">
                <label class="er-setting-title" for="emorepo-ll-device">设备 ID</label>
                <div class="er-setting-description">改名时合并新旧设备的最近使用和使用明细。</div>
              </div>
              <input id="emorepo-ll-device" class="er-device" type="text" spellcheck="false">
            </div>
          </div>
        </setting-panel>
      </setting-section>
      <setting-section data-title="面板与记录">
        <setting-panel>
          <div class="er-settings-list">
            <div class="er-setting-row">
              <div class="er-setting-copy">
                <label class="er-setting-title" for="emorepo-ll-recent">最大保留条数</label>
                <div class="er-setting-description">每台设备的最近记录数和常用表情展示上限。设为 0 停止写入最近使用。</div>
              </div>
              <input id="emorepo-ll-recent" class="er-recent" type="number" min="0" max="1000">
            </div>
            <div class="er-setting-row">
              <div class="er-setting-copy">
                <label class="er-setting-title" for="emorepo-ll-record-usage">记录使用明细</label>
                <div class="er-setting-description">记录每次插入，近 30 天保留明细，更早按月统计。关闭后保留历史。</div>
              </div>
              <label class="er-switch"><input id="emorepo-ll-record-usage" class="er-record-usage" type="checkbox"><span class="er-switch-track"></span></label>
            </div>
            <div class="er-setting-row">
              <div class="er-setting-copy">
                <label class="er-setting-title" for="emorepo-ll-sort-usage">按常用度排序</label>
                <div class="er-setting-description">开启后用常用表情替代最近使用，包内也按常用度排序。需开启使用明细。</div>
              </div>
              <label class="er-switch"><input id="emorepo-ll-sort-usage" class="er-sort-usage" type="checkbox"><span class="er-switch-track"></span></label>
            </div>
            <div class="er-setting-row">
              <div class="er-setting-copy">
                <label class="er-setting-title" for="emorepo-ll-columns">面板每行数量</label>
                <div class="er-setting-description">控制表情面板一行显示 3 到 8 个表情。</div>
              </div>
              <input id="emorepo-ll-columns" class="er-columns" type="number" min="3" max="8">
            </div>
          </div>
        </setting-panel>
      </setting-section>
      <setting-section data-title="Git 同步">
        <setting-panel>
          <div class="er-settings-list">
            <div class="er-setting-row">
              <div class="er-setting-copy">
                <label class="er-setting-title" for="emorepo-ll-git-enabled">自动同步</label>
                <div class="er-setting-description">定时提交本地改动、拉取远端更新并推送；默认关闭。</div>
              </div>
              <label class="er-switch" title="启用 Git 自动同步"><input id="emorepo-ll-git-enabled" class="er-git-enabled" type="checkbox"><span class="er-switch-track"></span></label>
            </div>
            <div class="er-git-fields">
              <div class="er-setting-row">
                <div class="er-setting-copy">
                  <label class="er-setting-title" for="emorepo-ll-git-interval">远端检查间隔</label>
                  <div class="er-setting-description">检查远端提交的时间间隔，单位为分钟。</div>
                </div>
                <input id="emorepo-ll-git-interval" class="er-git-interval" type="number" min="1" max="1440">
              </div>
              <div class="er-setting-row">
                <div class="er-setting-copy">
                  <label class="er-setting-title" for="emorepo-ll-recent-delay">使用记录同步延迟</label>
                  <div class="er-setting-description">记录使用后等待多少分钟再同步；设为 0 表示立即同步。</div>
                </div>
                <input id="emorepo-ll-recent-delay" class="er-recent-delay" type="number" min="0" max="1440">
              </div>
              <div class="er-setting-row">
                <div class="er-setting-copy">
                  <label class="er-setting-title" for="emorepo-ll-commit-message">Git 提交信息</label>
                  <div class="er-setting-description">自动提交表情仓库改动时使用的提交说明。</div>
                </div>
                <input id="emorepo-ll-commit-message" class="er-commit-message" type="text" spellcheck="false">
              </div>
            </div>
          </div>
        </setting-panel>
      </setting-section>
      <div class="er-settings-footer"><div class="er-message" role="status" aria-live="polite">修改后自动保存。</div></div>
    </div>
  `;
  const pathInput = view.querySelector(".er-repository");
  const deviceInput = view.querySelector(".er-device");
  const recentInput = view.querySelector(".er-recent");
  const recordInput = view.querySelector(".er-record-usage");
  const sortInput = view.querySelector(".er-sort-usage");
  const columnsInput = view.querySelector(".er-columns");
  const gitEnabledInput = view.querySelector(".er-git-enabled");
  const gitIntervalInput = view.querySelector(".er-git-interval");
  const recentDelayInput = view.querySelector(".er-recent-delay");
  const commitMessageInput = view.querySelector(".er-commit-message");
  const message = view.querySelector(".er-message");
  const gitFields = view.querySelector(".er-git-fields");
  const gitFieldInputs = Array.from(gitFields.querySelectorAll("input"));
  let sortPreference = false;
  const updateSortSwitch = () => {
    sortInput.disabled = !recordInput.checked;
    sortInput.checked = recordInput.checked && sortPreference;
  };
  let autoSaveTimer = null;
  let saveRevision = 0;
  let saveChain = Promise.resolve();
  const updateGitFields = () => {
    const disabled = !gitEnabledInput.checked;
    gitFields.dataset.disabled = String(disabled);
    gitFieldInputs.forEach((input) => (input.disabled = disabled));
  };
  const setMessage = (text, kind = "") => {
    message.textContent = text;
    message.dataset.kind = kind;
  };
  const fill = (value) => {
    pathInput.value = value.repositoryPath || "";
    deviceInput.value = value.deviceId || "";
    recentInput.value = String(value.recentLimit ?? 30);
    recordInput.checked = value.recordUsage === true;
    sortPreference = value.sortByUsage;
    updateSortSwitch();
    columnsInput.value = String(value.columns ?? 4);
    gitEnabledInput.checked = value.gitSyncEnabled === true;
    gitIntervalInput.value = String(value.gitSyncIntervalMinutes ?? 30);
    recentDelayInput.value = String(value.recentSyncDelayMinutes ?? 30);
    commitMessageInput.value = value.commitMessage || "Update local emoticons";
    updateGitFields();
  };
  try {
    fill(await window.emoRepoLL.getConfig());
  } catch (error) {
    setMessage(error?.message || String(error), "error");
  }
  const numericInputs = [recentInput, columnsInput, gitIntervalInput, recentDelayInput];
  const isValidIntegerInput = (input) => {
    const value = Number(input.value);
    const minimum = input.min === "" ? Number.NEGATIVE_INFINITY : Number(input.min);
    const maximum = input.max === "" ? Number.POSITIVE_INFINITY : Number(input.max);
    return input.value !== "" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
  };
  const collectConfig = () => ({
    repositoryPath: pathInput.value,
    deviceId: deviceInput.value.trim(),
    recentLimit: Number(recentInput.value),
    recordUsage: recordInput.checked,
    sortByUsage: sortPreference,
    columns: Number(columnsInput.value),
    gitSyncEnabled: gitEnabledInput.checked,
    gitSyncIntervalMinutes: Number(gitIntervalInput.value),
    recentSyncDelayMinutes: Number(recentDelayInput.value),
    commitMessage: commitMessageInput.value,
  });
  const saveNow = async (revision = ++saveRevision) => {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
    if (!deviceInput.value.trim()) {
      setMessage("设备 ID 不能为空。", "error");
      return null;
    }
    const invalidNumber = numericInputs.find((input) => !input.disabled && !isValidIntegerInput(input));
    if (invalidNumber) {
      setMessage("请输入范围内的整数后再自动保存。", "error");
      return null;
    }
    if (!commitMessageInput.disabled && !commitMessageInput.value.trim()) {
      setMessage("Git 提交信息不能为空。", "error");
      return null;
    }
    const payload = collectConfig();
    if (gitIntervalInput.disabled && !isValidIntegerInput(gitIntervalInput)) delete payload.gitSyncIntervalMinutes;
    if (recentDelayInput.disabled && !isValidIntegerInput(recentDelayInput)) delete payload.recentSyncDelayMinutes;
    if (commitMessageInput.disabled && !commitMessageInput.value.trim()) delete payload.commitMessage;
    setMessage("正在自动保存…");
    const operation = saveChain.then(() => window.emoRepoLL.updateConfig(payload));
    saveChain = operation.catch(() => {});
    try {
      const saved = await operation;
      if (revision === saveRevision) {
        fill(saved);
        setMessage("已自动保存。重新打开表情面板后生效。", "success");
      }
      return saved;
    } catch (error) {
      if (revision === saveRevision) setMessage(error?.message || String(error), "error");
      return null;
    }
  };
  const scheduleAutoSave = (delay = 450) => {
    clearTimeout(autoSaveTimer);
    const revision = ++saveRevision;
    autoSaveTimer = setTimeout(() => saveNow(revision), delay);
  };
  gitEnabledInput.addEventListener("change", () => {
    updateGitFields();
    saveNow(++saveRevision);
  });
  // An intermediate device ID must never merge another device's files while typing.
  deviceInput.addEventListener("change", () => saveNow(++saveRevision));
  recordInput.addEventListener("change", () => {
    updateSortSwitch();
    saveNow(++saveRevision);
  });
  sortInput.addEventListener("change", () => {
    sortPreference = sortInput.checked;
    saveNow(++saveRevision);
  });
  [recentInput, columnsInput, gitIntervalInput, recentDelayInput, commitMessageInput].forEach((input) => {
    input.addEventListener("input", () => scheduleAutoSave());
    input.addEventListener("change", () => saveNow(++saveRevision));
  });
  view.querySelector(".er-select").addEventListener("click", async () => {
    try {
      const result = await window.emoRepoLL.selectRepository();
      if (!result.canceled) {
        pathInput.value = result.path;
        await saveNow(++saveRevision);
      }
    } catch (error) {
      setMessage(error?.message || String(error), "error");
    }
  });
}

function onVueComponentMount(component) {
  const element = component?.vnode?.el;
  if (element?.closest?.(".chat-input-area") || element?.matches?.(".chat-input-area")) scheduleEnsureToolbar();
}

function findMessageRecord(value, seen = new WeakSet(), depth = 0) {
  if (!value || typeof value !== "object" || seen.has(value) || depth > 5 || value instanceof Node) return null;
  if (Array.isArray(value.elements) && (value.msgId || value.chatType !== undefined)) return value;
  seen.add(value);
  for (const key of ["msgRecord", "message", "data", "record", "props", "ctx", "proxy", "vnode"]) {
    const result = findMessageRecord(value[key], seen, depth + 1);
    if (result) return result;
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 80)) {
      const result = findMessageRecord(item, seen, depth + 1);
      if (result) return result;
    }
  }
  return null;
}

function clearPendingImageContext() {
  pendingImageContext = null;
  clearTimeout(pendingContextTimer);
  pendingContextTimer = null;
}

function findOriginalImageDownloader(elements, sourcePath) {
  const seen = new Set();
  for (const element of elements) {
    const components = [
      ...(Array.isArray(element.__VUE__) ? element.__VUE__ : []),
      element.__vueParentComponent,
    ];
    for (const component of components) {
      for (let current = component, depth = 0; current && depth < 8; current = current.parent, depth += 1) {
        if (seen.has(current)) continue;
        seen.add(current);
        const proxy = current.proxy;
        if (proxy?.picData?.sourcePath === sourcePath && typeof proxy.getOriPic === "function") {
          return () => proxy.getOriPic();
        }
      }
    }
  }
  return null;
}

function captureContextImage(event) {
  clearPendingImageContext();
  const target = event.target instanceof Element ? event.target : null;
  const imageElement = target?.closest?.(".image-content,.image.pic-element,.pic-element,.market-face-element");
  const message = imageElement?.closest?.(".message");
  if (!message) return;
  const pathElements = (typeof event.composedPath === "function" ? event.composedPath() : [])
    .filter((node) => node instanceof Element)
    .slice(0, 20);
  if (!pathElements.includes(message)) pathElements.push(message);
  const components = pathElements.flatMap((element) => [
    ...(Array.isArray(element.__VUE__) ? element.__VUE__ : []),
    element.__vueParentComponent,
    element.__vue_app__?._instance,
  ]).filter(Boolean);
  let record = null;
  for (const component of components) {
    record = findMessageRecord(component);
    if (record) break;
  }
  const elements = record?.elements || [];
  const image = elements.find((element) => element?.picElement || element?.marketFaceElement);
  const sourcePath =
    image?.picElement?.sourcePath ||
    image?.picElement?.originalPath ||
    image?.picElement?.thumbPath ||
    image?.marketFaceElement?.dynamicFacePath ||
    image?.marketFaceElement?.staticFacePath ||
    "";
  if (!sourcePath) return;
  const displayedImage = imageElement.matches("img") ? imageElement : imageElement.querySelector("img");
  pendingImageContext = {
    sourcePath,
    previewUrl: displayedImage?.currentSrc || displayedImage?.src || "",
    downloadOriginal: findOriginalImageDownloader(pathElements, sourcePath),
    capturedAt: performance.now(),
    clientX: event.clientX,
    clientY: event.clientY,
    msgId: record?.msgId || "",
  };
  pendingContextTimer = setTimeout(clearPendingImageContext, CONTEXT_LIFETIME_MS);
  log("menu.imageCaptured", { path: sourcePath, msgId: pendingImageContext.msgId });
}

function getMenuText(item) {
  return String(item.querySelector?.(".q-context-menu-item__text")?.textContent || item.textContent || "").trim();
}

function isMessageContextMenu(menu) {
  return Array.from(menu.querySelectorAll(".q-context-menu-item"))
    .map(getMenuText)
    .some((text) => MESSAGE_MENU_LABELS.has(text));
}

function isMenuNearContext(menu, context) {
  const rect = menu.getBoundingClientRect();
  if (!rect.width || !rect.height) return true;
  const tolerance = 180;
  return context.clientX >= rect.left - tolerance && context.clientX <= rect.right + tolerance
    && context.clientY >= rect.top - tolerance && context.clientY <= rect.bottom + tolerance;
}

function getMenuSourceItem(menu) {
  const items = Array.from(menu.children).filter((item) =>
    item.classList?.contains("q-context-menu-item")
    && !item.matches('[data-emorepo-action="import"]')
    && !item.classList.contains("lite-tools-context-menu-item")
    && item.getAttribute("disabled") !== "true");
  return items.find((item) => !item.style?.getPropertyValue("color")) || items[0]
    || menu.querySelector('.q-context-menu-item:not(.lite-tools-context-menu-item,[data-emorepo-action="import"],[disabled="true"])');
}

function positionImportMenuItem(menu, item) {
  const plusOne = Array.from(menu.children).find((candidate) => getMenuText(candidate) === "+1");
  if (plusOne) {
    if (item.previousElementSibling !== plusOne) plusOne.insertAdjacentElement("afterend", item);
  } else if (item.parentElement !== menu) {
    menu.appendChild(item);
  }
  return Boolean(plusOne);
}

function installImportMenu(menu) {
  const existing = menu.querySelector('[data-emorepo-action="import"]');
  if (existing) {
    positionImportMenuItem(menu, existing);
    return true;
  }
  let context = menuImageContexts.get(menu);
  if (!context) {
    if (!pendingImageContext || performance.now() - pendingImageContext.capturedAt > CONTEXT_LIFETIME_MS) {
      clearPendingImageContext();
      return false;
    }
    if (!isMessageContextMenu(menu) || !isMenuNearContext(menu, pendingImageContext)) return false;
    context = pendingImageContext;
    menuImageContexts.set(menu, context);
    clearPendingImageContext();
  }
  const sourceItem = getMenuSourceItem(menu);
  if (!sourceItem) return false;
  const item = sourceItem.cloneNode(true);
  item.dataset.emorepoAction = "import";
  item.classList.add("emorepo-ll-menu-item");
  item.removeAttribute("disabled");
  item.style?.removeProperty("color");
  const text = item.querySelector(".q-context-menu-item__text");
  if (text) text.textContent = "添加到 EmoRepo";
  else item.textContent = "添加到 EmoRepo";
  const icon = item.querySelector(".q-icon");
  if (icon) icon.innerHTML = LOCAL_EMOTICON_ICON;
  item.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    menu.remove();
    showImportPicker(context);
  });
  menu.appendChild(item);
  const afterPlusOne = positionImportMenuItem(menu, item);
  log("menu.inserted", { afterPlusOne, msgId: context.msgId });
  return true;
}

function closeImportPicker(target = document.querySelector(".emorepo-ll-picker-backdrop")) {
  target?.remove?.();
}

function handleImportPickerEscape(event) {
  if (event.key !== "Escape") return;
  const backdrop = document.querySelector(".emorepo-ll-picker-backdrop");
  if (event.type === "keydown" && backdrop) {
    importPickerEscapePending = true;
    closeImportPicker(backdrop);
  } else if (!importPickerEscapePending) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === "keyup") importPickerEscapePending = false;
}

async function showImportPicker(context) {
  closeImportPicker();
  const { sourcePath, previewUrl, downloadOriginal } = context;
  const backdrop = document.createElement("div");
  backdrop.className = "emorepo-ll-picker-backdrop";
  backdrop.innerHTML = '<section class="emorepo-ll-picker"><header><span>添加到 EmoRepo</span><button type="button" aria-label="关闭">×</button></header><div class="er-picker-source"></div><div class="er-picker-list"></div><div class="er-picker-status">正在读取表情包…</div></section>';
  const picker = backdrop.querySelector(".emorepo-ll-picker");
  const source = backdrop.querySelector(".er-picker-source");
  const list = backdrop.querySelector(".er-picker-list");
  const status = backdrop.querySelector(".er-picker-status");
  const sourceImage = document.createElement("img");
  sourceImage.className = "er-picker-source-image";
  sourceImage.src = previewUrl || toLocalUrl(sourcePath);
  sourceImage.alt = "图片预览";
  const previewFallback = document.createElement("span");
  previewFallback.className = "er-picker-source-fallback";
  previewFallback.textContent = "无法预览";
  previewFallback.hidden = true;
  sourceImage.addEventListener("error", () => {
    sourceImage.hidden = true;
    previewFallback.hidden = false;
  });
  sourceImage.addEventListener("load", () => {
    sourceImage.hidden = false;
    previewFallback.hidden = true;
  });
  source.append(sourceImage, previewFallback);
  const close = () => closeImportPicker(backdrop);
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) close();
  });
  backdrop.querySelector("header button").addEventListener("click", close);
  document.body.appendChild(backdrop);
  let sourceReady = false;
  let sourcePreparing = false;
  const setPackButtonsDisabled = (disabled) => {
    list.querySelectorAll("button.er-picker-item").forEach((button) => { button.disabled = disabled; });
  };
  const prepareSource = async () => {
    if (sourcePreparing || sourceReady || !backdrop.isConnected) return;
    sourcePreparing = true;
    status.textContent = "正在准备原图…";
    try {
      let probe = await window.emoRepoLL.probeImportSource({ sourcePath });
      if (!probe.ready) {
        if (!downloadOriginal) throw new Error("QQ 图片下载入口不可用，请在 QQ 中查看原图后重试");
        await Promise.race([
          Promise.resolve().then(downloadOriginal),
          new Promise((_resolve, reject) => setTimeout(() => reject(new Error("原图下载超时，请重试")), 30000)),
        ]);
        for (let attempt = 0; attempt < 10; attempt += 1) {
          probe = await window.emoRepoLL.probeImportSource({ sourcePath });
          if (probe.ready) break;
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
      if (!probe.ready) throw new Error("原图尚未保存到本地，请重试");
      sourceReady = true;
      if (sourceImage.isConnected) {
        sourceImage.removeAttribute("src");
        sourceImage.src = toLocalUrl(sourcePath);
      }
      setPackButtonsDisabled(false);
      status.textContent = "";
    } catch (error) {
      status.textContent = `${error?.message || String(error)} `;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "重试";
      retry.addEventListener("click", prepareSource);
      status.appendChild(retry);
    } finally {
      sourcePreparing = false;
    }
  };
  try {
    const current = await window.emoRepoLL.loadRepository();
    list.textContent = "";
    for (const pack of current.packs) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "er-picker-item";
      button.disabled = !sourceReady;
      let cover;
      if (pack.icon) {
        cover = document.createElement("img");
        cover.className = "er-picker-cover";
        cover.src = toLocalUrl(pack.icon);
        cover.alt = "";
        cover.loading = "lazy";
        cover.addEventListener("error", () => {
          const fallback = document.createElement("span");
          fallback.className = "er-picker-cover-fallback";
          fallback.textContent = "☺";
          cover.replaceWith(fallback);
        }, { once: true });
      } else {
        cover = document.createElement("span");
        cover.className = "er-picker-cover-fallback";
        cover.textContent = "☺";
      }
      const copy = document.createElement("span");
      copy.className = "er-picker-copy";
      const name = document.createElement("span");
      name.className = "er-picker-name";
      name.textContent = pack.name;
      const count = document.createElement("span");
      count.className = "er-picker-count";
      count.textContent = `${pack.items.length} 个表情`;
      copy.append(name, count);
      button.append(cover, copy);
      if (pack.collapsed) {
        const collapsed = document.createElement("span");
        collapsed.className = "er-picker-collapsed";
        collapsed.textContent = "折叠";
        button.appendChild(collapsed);
      }
      button.addEventListener("click", async () => {
        if (!sourceReady) return;
        setPackButtonsDisabled(true);
        status.textContent = `正在添加到 ${pack.name}…`;
        try {
          const result = await window.emoRepoLL.importFile({ sourcePath, targetPack: pack.name });
          status.textContent = result.duplicate ? "该表情已经存在。" : "添加成功。";
          setTimeout(close, 700);
        } catch (error) {
          status.textContent = error?.message || String(error);
          setPackButtonsDisabled(false);
        }
      });
      list.appendChild(button);
    }
    status.textContent = current.packs.length ? "" : "仓库中没有可写入的表情包。";
    if (current.packs.length) prepareSource();
  } catch (error) {
    status.textContent = error?.message || String(error);
  }
}

function observeAddedNodes() {
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof Element)) continue;
        const menus = new Set([
          node.matches?.(".q-context-menu") ? node : null,
          node.closest?.(".q-context-menu"),
          ...node.querySelectorAll?.(".q-context-menu") || [],
        ].filter(Boolean));
        menus.forEach(installImportMenu);
        if (node.matches?.(".chat-input-area") || node.closest?.(".chat-input-area") || node.querySelector?.(".chat-input-area")) {
          scheduleEnsureToolbar();
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

injectStyle();
scheduleEnsureToolbar();
observeAddedNodes();
window.addEventListener("keydown", handleImportPickerEscape, true);
window.addEventListener("keyup", handleImportPickerEscape, true);
window.addEventListener("blur", () => { importPickerEscapePending = false; });
document.addEventListener("contextmenu", captureContextImage, true);
document.addEventListener("pointerdown", (event) => {
  if (event.button !== 2) clearPendingImageContext();
  if (event.button === 0) closePanelFromOutside(event);
}, true);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && panel?.dataset.open === "true") closePanel("escape");
}, true);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) closePanel("document-hidden");
});
window.addEventListener("blur", () => closePanel("window-blur"));
window.addEventListener("resize", () => {
  if (panel?.dataset.open === "true") {
    hideEmoticonPreview();
    updatePanelGeometry();
    updateFolderPlaceholderHeights();
    scheduleFolderPositionRefresh();
    startPanelObservers();
  }
});
globalThis.navigation?.addEventListener?.("navigatesuccess", handleNavigationSuccess);
window.emoRepoLL?.onConfigChanged?.((value) => {
  const heightOnly = config && Object.keys(value).every((key) => key === "panelHeight" || value[key] === config[key]);
  config = value;
  if (heightOnly) {
    if (panel?.dataset.open === "true") {
      updatePanelGeometry();
      startPanelObservers();
    }
    return;
  }
  snapshot = null;
  invalidateVirtualGroups();
  panelContentDirty = true;
  schedulePanelWarmup();
});
window.emoRepoLL?.onRepositoryChanged?.((value) => {
  if (value?.reason && value.reason === internalRepositoryMutationReason) return;
  if (value?.reason === "reorder-emoticons" && editSaveInFlight && pendingReorderPackages.has(value?.result?.package)) return;
  if (value?.reason === "reorder-packs" && editSaveInFlight) return;
  if (value?.reason === "recent-use" && applyRecentSnapshot(value.recent, value.repositoryRevision, value.usage)) {
    if (panel?.dataset.open === "true" && !recentUseInFlight) {
      renderPanel();
      panelContentDirty = false;
    }
    return;
  }
  const discardedDraft = hasEditDraft();
  if (multiSelectMode) clearEditSessionState();
  snapshot = null;
  invalidateVirtualGroups();
  panelContentDirty = true;
  if (panel?.dataset.open === "true") {
    refreshPanel().then(() => {
      if (discardedDraft) showToast("仓库已更新，未保存的排序已取消");
    });
  }
});

export { onSettingWindowCreated, onVueComponentMount };
