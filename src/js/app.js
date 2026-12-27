import { createIconElement } from "../svg/icons.js";
import {
  NO_ICON,
  PROGRESS_STYLES,
  TIMER_ICONS,
  DEFAULT_MASTER_VOLUME,
  DEFAULT_TIMER_VOLUME,
  DEFAULT_TIMER_MINUTES,
  MAX_DURATION_HOURS,
  DEFAULT_TIMERS_PER_ROW,
  DEFAULT_UI_ZOOM,
  DEFAULT_LAYOUT_DIRECTION,
  MAX_TIMERS_PER_ROW,
  MIN_UI_ZOOM,
  MAX_UI_ZOOM,
  DEFAULT_SHOW_GLOBAL_CONTROLS,
  TIMER_PRESET_COUNT,
  ALARM_TYPES,
  DEFAULT_ALARM_TYPE,
  MIN_ALARM_REPEAT_COUNT,
  MAX_ALARM_REPEAT_COUNT,
  DEFAULT_ALARM_REPEAT_COUNT,
  DEFAULT_ALARM_REPEAT_UNLIMITED,
  DEFAULT_TIMER_AUTO_RESTART,
  MIN_RESTART_DELAY,
  MAX_RESTART_DELAY,
  RESTART_DELAY_STEP,
  DEFAULT_RESTART_DELAY,
  DEFAULT_TIMERS,
} from "./constants.js";
import { iconSelectMarkup, setupIconSelect, updateIconSelect } from "./iconSelect.js";
import { loadTimerProgressStyle, saveTimerProgressStyle, removeTimerProgressStyle, progressStyleSettingMarkup, setupProgressStyleSelect, updateProgressStyleSelect } from "./timerProgress.js";
import { loadTimerColor, saveTimerColor, removeTimerColor, applyTimerColor, timerColorSettingMarkup, setupTimerColorSetting, updateTimerColorSetting } from "./timerColor.js";
import { loadCustomSounds, getCustomSounds, addCustomSound, renameCustomSound, deleteCustomSound, MAX_CUSTOM_SOUND_BYTES } from "./customSounds.js";
import { loadCustomImages, getCustomImages, getCustomImageUrl, addCustomImage, renameCustomImage, deleteCustomImage, isCustomImageId, MAX_CUSTOM_IMAGE_BYTES } from "./customImages.js";
import { openDialog, registerDialogShrinkOnClose, syncWindowToOpenDialogs } from "./dialog-utils.js";
import { previewAlarmSound, stopAlarmPreview, effectiveVolume, notifyDone, stopAlarm } from "./sound.js";
import { formatShortcut, NORMALIZE_MODIFIER_CODE } from "./shortcuts.js";
import { checkForUpdate } from "./updateCheck.js";
import { configureWindowSizeState, computeGridShape, syncWindowToContent, syncWindowToDialog, TIMER_CARD_TARGET_WIDTH, TIMER_LIST_GAP } from "./windowSize.js";

const timerList = document.getElementById("timerList");
const timerManageButton = document.getElementById("timerManageButton");
timerManageButton.appendChild(createIconElement("alarm-clock", { width: 18, height: 18 }));
const timerManageDialog = document.getElementById("timerManageDialog");
const timerManageList = document.getElementById("timerManageList");
const timerManageAddButton = document.getElementById("timerManageAddButton");
const timerManageCloseButton = document.getElementById("timerManageCloseButton");
timerManageAddButton.prepend(createIconElement("alarm-clock-plus", { width: 16, height: 16 }));
const timerPresetBar = document.getElementById("timerPresetBar");
registerDialogShrinkOnClose(timerManageDialog);

fetch("../package.json")
  .then((response) => response.json())
  .then((data) => {
    document.getElementById("versionTag").textContent = `v ${data.version}`;
    document.getElementById("desktopVersionTag").textContent = `v ${data.version}`;
    checkForUpdate(data.version).then((update) => {
      if (!update) return;
      pendingUpdateUrl = update.url;
      openDialog(updateDialog);
    });
  })
  .catch(() => {});

const minimizeButton = document.getElementById("minimizeButton");
const closeButton = document.getElementById("closeButton");
if (window.desktopAPI) {
  minimizeButton.appendChild(createIconElement("minus", { width: 18, height: 18 }));
  minimizeButton.addEventListener("click", () => window.desktopAPI.minimizeWindow());
  closeButton.appendChild(createIconElement("x", { width: 18, height: 18 }));
  closeButton.addEventListener("click", () => window.desktopAPI.closeWindow());
}

const globalControls = document.querySelector(".global-controls");
const startAllButton = document.getElementById("startAllButton");
const pauseAllButton = document.getElementById("pauseAllButton");
const resetAllButton = document.getElementById("resetAllButton");
const restartAllButton = document.getElementById("restartAllButton");
startAllButton.appendChild(createIconElement("play", { width: 18, height: 18 }));
pauseAllButton.appendChild(createIconElement("pause", { width: 18, height: 18 }));
resetAllButton.appendChild(createIconElement("square", { width: 18, height: 18 }));
restartAllButton.appendChild(createIconElement("rotate-ccw-clock", { width: 18, height: 18 }));
// Global controls only act on enabled timers - disabled ones stay stopped.
const enabledTimers = () => timers.filter((timer) => timer.enabled);
startAllButton.addEventListener("click", () => enabledTimers().forEach((timer) => startTimer(timer)));
pauseAllButton.addEventListener("click", () => enabledTimers().forEach((timer) => stopTimer(timer)));
resetAllButton.addEventListener("click", () => enabledTimers().forEach((timer) => resetTimer(timer)));
restartAllButton.addEventListener("click", () => enabledTimers().forEach((timer) => restartTimer(timer)));

function loadOpacity(key, fallback) {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;
  const stored = Number(raw);
  return Number.isFinite(stored) && stored >= 0 && stored <= 100 ? stored : fallback;
}

const opacityDefaults = window.mesoWatchOpacityDefaults;
let bgOpacity = loadOpacity("meso-watch-bg-opacity", window.desktopAPI ? opacityDefaults.bgOpacityDesktop : opacityDefaults.bgOpacityWeb);
let panelOpacity = loadOpacity("meso-watch-panel-opacity", window.desktopAPI ? opacityDefaults.panelOpacityDesktop : opacityDefaults.panelOpacityWeb);
let committedBgOpacity = bgOpacity;
let committedPanelOpacity = panelOpacity;

function previewOpacity() {
  document.documentElement.style.setProperty("--bg-opacity", bgOpacity / 100);
  document.documentElement.style.setProperty("--panel-opacity", panelOpacity / 100);
  bgOpacityValue.textContent = `${bgOpacity}%`;
  panelOpacityValue.textContent = `${panelOpacity}%`;
}

function saveOpacity() {
  localStorage.setItem("meso-watch-bg-opacity", String(bgOpacity));
  localStorage.setItem("meso-watch-panel-opacity", String(panelOpacity));
  committedBgOpacity = bgOpacity;
  committedPanelOpacity = panelOpacity;
}

function revertOpacity() {
  bgOpacity = committedBgOpacity;
  panelOpacity = committedPanelOpacity;
  bgOpacitySlider.value = bgOpacity;
  panelOpacitySlider.value = panelOpacity;
  previewOpacity();
}

function loadTimersPerRow() {
  // Missing key here means an install from before this setting existed, not
  // "0" - Number(null) is 0, not NaN, so raw === null must be checked first
  // (same footgun the opacity defaults hit).
  const raw = localStorage.getItem("meso-watch-timers-per-row");
  if (raw === null) return DEFAULT_TIMERS_PER_ROW;
  const stored = Number(raw);
  return Number.isInteger(stored) && stored >= 1 && stored <= MAX_TIMERS_PER_ROW ? stored : DEFAULT_TIMERS_PER_ROW;
}

function loadUiZoom() {
  const raw = localStorage.getItem("meso-watch-ui-zoom");
  if (raw === null) return DEFAULT_UI_ZOOM;
  const stored = Number(raw);
  return Number.isFinite(stored) && stored >= MIN_UI_ZOOM && stored <= MAX_UI_ZOOM ? stored : DEFAULT_UI_ZOOM;
}

// "row": timers fill left to right and timersPerRow is per row;
// "column": they fill top to bottom and timersPerRow is per column.
function loadLayoutDirection() {
  const raw = localStorage.getItem("meso-watch-layout-direction");
  return raw === "row" || raw === "column" ? raw : DEFAULT_LAYOUT_DIRECTION;
}

let layoutDirection = loadLayoutDirection();
let committedLayoutDirection = layoutDirection;

function saveLayoutDirection() {
  localStorage.setItem("meso-watch-layout-direction", layoutDirection);
  committedLayoutDirection = layoutDirection;
  syncWindowToContent();
}

function revertLayoutDirection() {
  layoutDirection = committedLayoutDirection;
  columnLayoutCheckbox.checked = layoutDirection === "column";
  updateTimersPerRowUi();
}

let timersPerRow = loadTimersPerRow();
let committedTimersPerRow = timersPerRow;

function updateTimersPerRowUi() {
  const label = layoutDirection === "column" ? "열 당 타이머 수" : "행 당 타이머 수";
  timersPerRowLabel.textContent = label;
  timersPerRowSlider.setAttribute("aria-label", label);
  timersPerRowSlider.value = timersPerRow;
  timersPerRowValue.textContent = `${timersPerRow}개`;
}

function saveTimersPerRow() {
  localStorage.setItem("meso-watch-timers-per-row", String(timersPerRow));
  committedTimersPerRow = timersPerRow;
  syncWindowToOpenDialogs();
}

function revertTimersPerRow() {
  timersPerRow = committedTimersPerRow;
  updateTimersPerRowUi();
}

let uiZoom = loadUiZoom();
let committedUiZoom = uiZoom;

function updateUiZoomUi() {
  uiZoomSlider.value = uiZoom;
  uiZoomValue.textContent = `${Math.round(uiZoom)}%`;
}

function saveUiZoom() {
  localStorage.setItem("meso-watch-ui-zoom", String(uiZoom));
  committedUiZoom = uiZoom;
  document.documentElement.style.setProperty("--ui-zoom", uiZoom / 100);
  syncWindowToOpenDialogs();
}

function revertUiZoom() {
  uiZoom = committedUiZoom;
  updateUiZoomUi();
}

function loadShowGlobalControls() {
  const raw = localStorage.getItem("meso-watch-show-global-controls");
  return raw === null ? DEFAULT_SHOW_GLOBAL_CONTROLS : raw === "true";
}

let showGlobalControls = loadShowGlobalControls();
let committedShowGlobalControls = showGlobalControls;

function applyShowGlobalControls() {
  globalControls.style.display = showGlobalControls ? "" : "none";
}

function saveShowGlobalControls() {
  localStorage.setItem("meso-watch-show-global-controls", String(showGlobalControls));
  committedShowGlobalControls = showGlobalControls;
  applyShowGlobalControls();
  syncWindowToContent();
}

function revertShowGlobalControls() {
  showGlobalControls = committedShowGlobalControls;
  showGlobalControlsCheckbox.checked = showGlobalControls;
}

applyShowGlobalControls();

// Disabled timers are hidden (see updateTimerVisibility), so they don't
// take up a grid cell.
configureWindowSizeState(() => ({
  timerCount: timers.filter((timer) => isTimerEnabled(timer.id)).length,
  timersPerRow,
  layoutDirection,
  uiZoom,
}));

const screenSettingsButton = document.getElementById("screenSettingsButton");
const screenSettingsDialog = document.getElementById("screenSettingsDialog");
const screenSettingsCancelButton = document.getElementById("screenSettingsCancelButton");
const screenSettingsConfirmButton = document.getElementById("screenSettingsConfirmButton");
const bgOpacitySlider = document.getElementById("bgOpacitySlider");
const panelOpacitySlider = document.getElementById("panelOpacitySlider");
const bgOpacityValue = document.getElementById("bgOpacityValue");
const panelOpacityValue = document.getElementById("panelOpacityValue");
const timersPerRowSlider = document.getElementById("timersPerRowSlider");
const timersPerRowValue = document.getElementById("timersPerRowValue");
const timersPerRowLabel = document.getElementById("timersPerRowLabel");
const columnLayoutCheckbox = document.getElementById("columnLayoutCheckbox");
const uiZoomSlider = document.getElementById("uiZoomSlider");
const uiZoomValue = document.getElementById("uiZoomValue");
const showGlobalControlsCheckbox = document.getElementById("showGlobalControlsCheckbox");
screenSettingsButton.appendChild(createIconElement("settings", { width: 18, height: 18 }));
bgOpacitySlider.value = bgOpacity;
panelOpacitySlider.value = panelOpacity;
previewOpacity();
columnLayoutCheckbox.checked = layoutDirection === "column";
updateTimersPerRowUi();
updateUiZoomUi();
showGlobalControlsCheckbox.checked = showGlobalControls;
registerDialogShrinkOnClose(screenSettingsDialog);
screenSettingsButton.addEventListener("click", () => {
  committedBgOpacity = bgOpacity;
  committedPanelOpacity = panelOpacity;
  committedTimersPerRow = timersPerRow;
  committedLayoutDirection = layoutDirection;
  committedUiZoom = uiZoom;
  committedShowGlobalControls = showGlobalControls;
  bgOpacitySlider.value = bgOpacity;
  panelOpacitySlider.value = panelOpacity;
  columnLayoutCheckbox.checked = layoutDirection === "column";
  updateTimersPerRowUi();
  updateUiZoomUi();
  showGlobalControlsCheckbox.checked = showGlobalControls;
  openDialog(screenSettingsDialog);
});
screenSettingsConfirmButton.addEventListener("click", () => {
  saveOpacity();
  saveLayoutDirection();
  saveTimersPerRow();
  saveUiZoom();
  saveShowGlobalControls();
  screenSettingsDialog.close();
});
screenSettingsCancelButton.addEventListener("click", () => {
  revertOpacity();
  revertLayoutDirection();
  revertTimersPerRow();
  revertUiZoom();
  revertShowGlobalControls();
  screenSettingsDialog.close();
});
screenSettingsDialog.addEventListener("cancel", () => {
  revertOpacity();
  revertLayoutDirection();
  revertTimersPerRow();
  revertUiZoom();
  revertShowGlobalControls();
});
columnLayoutCheckbox.addEventListener("change", (event) => {
  layoutDirection = event.target.checked ? "column" : "row";
  updateTimersPerRowUi();
});
showGlobalControlsCheckbox.addEventListener("change", (event) => {
  showGlobalControls = event.target.checked;
});
bgOpacitySlider.addEventListener("input", (event) => {
  bgOpacity = Math.min(100, Math.max(0, Number(event.target.value)));
  previewOpacity();
});
panelOpacitySlider.addEventListener("input", (event) => {
  panelOpacity = Math.min(100, Math.max(0, Number(event.target.value)));
  previewOpacity();
});
timersPerRowSlider.addEventListener("input", (event) => {
  timersPerRow = Math.min(MAX_TIMERS_PER_ROW, Math.max(1, Number(event.target.value)));
  updateTimersPerRowUi();
});
uiZoomSlider.addEventListener("input", (event) => {
  uiZoom = Math.min(MAX_UI_ZOOM, Math.max(MIN_UI_ZOOM, Number(event.target.value)));
  updateUiZoomUi();
});

// Desktop only: dragging the window's edges (the .resize-handle elements in
// index.html). The bottom-right corner scales the whole UI (uiZoom); the
// right edge (row layout) or bottom edge (column layout) sets timers per
// line. The window isn't freely resizable - it snaps to the content, which
// is re-laid out live as the dragged value changes, and the value is saved
// on release. Pointer capture keeps the moves coming once the pointer leaves
// the window; clientX/Y stay relative to the window's top-left, which
// doesn't move because resizes grow right/down.
function startZoomDrag(startEvent) {
  const startZoom = uiZoom;
  const width = window.innerWidth;
  const height = window.innerHeight;
  let frame = 0;
  return (event) => {
    // Projects the pointer's travel onto the window's diagonal, so the
    // corner follows the pointer whichever way it's dragged.
    const dx = event.clientX - startEvent.clientX;
    const dy = event.clientY - startEvent.clientY;
    // Continuous (no step snapping), kept to 0.1% so the stored value
    // stays short.
    const ratio = ((width + dx) * width + (height + dy) * height) / (width * width + height * height);
    const next = Math.min(MAX_UI_ZOOM, Math.max(MIN_UI_ZOOM, Math.round(startZoom * ratio * 10) / 10));
    if (next === uiZoom) return;
    uiZoom = next;
    // Pointer moves can outpace window resizes; apply at most once a frame.
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      document.documentElement.style.setProperty("--ui-zoom", uiZoom / 100);
      updateUiZoomUi();
      syncWindowToOpenDialogs();
    });
  };
}

function startLineDrag(startEvent) {
  const column = layoutDirection === "column";
  const scale = uiZoom / 100;
  const startShape = computeGridShape();
  const startLines = column ? startShape.rows : startShape.columns;
  // On-screen size of one more card plus its gap along the dragged axis.
  // Card height isn't fixed, so measure a visible card (getBoundingClientRect
  // is already in zoomed, on-screen px).
  const visibleCard = timerList.querySelector(".timer-card:not(.timer-disabled)");
  const pitch = column
    ? (visibleCard ? visibleCard.getBoundingClientRect().height : 100 * scale) + TIMER_LIST_GAP * scale
    : (TIMER_CARD_TARGET_WIDTH + TIMER_LIST_GAP) * scale;
  const maxLines = Math.max(1, Math.min(MAX_TIMERS_PER_ROW, timers.filter((timer) => isTimerEnabled(timer.id)).length));
  return (event) => {
    const travel = column ? event.clientY - startEvent.clientY : event.clientX - startEvent.clientX;
    const next = Math.min(maxLines, Math.max(1, startLines + Math.round(travel / pitch)));
    if (next === Math.min(timersPerRow, maxLines)) return;
    timersPerRow = next;
    updateTimersPerRowUi();
    syncWindowToOpenDialogs();
  };
}

function setupResizeHandles() {
  if (!window.desktopAPI) return;
  document.querySelectorAll(".resize-handle").forEach((handle) => {
    handle.addEventListener("pointerdown", (startEvent) => {
      if (startEvent.button !== 0) return;
      startEvent.preventDefault();
      const zoomDrag = handle.dataset.resize === "zoom";
      const startTimersPerRow = timersPerRow;
      const startZoom = uiZoom;
      const onMove = zoomDrag ? startZoomDrag(startEvent) : startLineDrag(startEvent);
      handle.setPointerCapture(startEvent.pointerId);
      document.body.classList.add("is-resizing");
      handle.classList.add("is-active");
      document.body.style.cursor = getComputedStyle(handle).cursor;

      const finish = () => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", finish);
        handle.removeEventListener("pointercancel", finish);
        document.body.classList.remove("is-resizing");
        handle.classList.remove("is-active");
        document.body.style.cursor = "";
        if (timersPerRow !== startTimersPerRow) saveTimersPerRow();
        if (uiZoom !== startZoom) saveUiZoom();
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", finish);
      handle.addEventListener("pointercancel", finish);
    });
  });
  keepResizeHandlesOnTop();
}

// The handles must stay usable above any open modal: a modal <dialog> sits
// in the top layer (above every z-index) and makes everything outside it
// inert, so the handles are moved *into* the topmost open dialog and back
// out when it closes. position: fixed still pins them to the window edges
// there, since the dialogs have no transform/filter/contain.
function keepResizeHandlesOnTop() {
  const container = document.getElementById("resizeHandles");
  const home = container.parentElement;
  // DOM order isn't stacking order (a dialog opened from inside another can
  // come earlier in the markup), so track the open order ourselves.
  const openStack = [];
  const place = () => {
    // A dialog can also leave without its open attribute changing (e.g. a
    // timer card's settings dialog removed by renderAllTimers) - drop those
    // too, or the handles would go down with it.
    for (let i = openStack.length - 1; i >= 0; i -= 1) {
      if (!openStack[i].isConnected || !openStack[i].open) openStack.splice(i, 1);
    }
    const top = openStack[openStack.length - 1];
    const target = top ?? home;
    if (container.parentElement !== target) target.appendChild(container);
  };
  new MutationObserver((records) => {
    records.forEach(({ type, target }) => {
      if (type !== "attributes" || !(target instanceof HTMLDialogElement)) return;
      const index = openStack.indexOf(target);
      if (index >= 0) openStack.splice(index, 1);
      if (target.open) openStack.push(target);
    });
    place();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
}

setupResizeHandles();

const masterVolumeSlider = document.getElementById("masterVolumeSlider");
const masterVolumeValue = document.getElementById("masterVolumeValue");

const confirmDialog = document.getElementById("confirmDialog");
const confirmMessage = document.getElementById("confirmMessage");
const confirmCancelButton = document.getElementById("confirmCancelButton");
const confirmDeleteButton = document.getElementById("confirmDeleteButton");
let pendingDeleteTimer = null;
registerDialogShrinkOnClose(confirmDialog);

confirmCancelButton.addEventListener("click", () => {
  pendingDeleteTimer = null;
  confirmDialog.close();
});
confirmDeleteButton.addEventListener("click", () => {
  if (pendingDeleteTimer) removeTimer(pendingDeleteTimer);
  pendingDeleteTimer = null;
  confirmDialog.close();
});
confirmDialog.addEventListener("cancel", () => {
  pendingDeleteTimer = null;
});

// Confirms deleting an uploaded file (alarm sound / background image).
// Resolves true on 삭제, false on 취소/Escape. It's only ever opened from a
// timer's settings dialog, so it stacks on top of that one without resizing
// the window (unlike openDialog / registerDialogShrinkOnClose) - the window
// already fits the taller settings dialog, and shrinking on close would cut
// that one off.
const assetDeleteDialog = document.getElementById("assetDeleteDialog");
let resolveAssetDelete = null;
function settleAssetDelete(confirmed) {
  resolveAssetDelete?.(confirmed);
  resolveAssetDelete = null;
  if (assetDeleteDialog.open) assetDeleteDialog.close();
}
document.getElementById("assetDeleteCancelButton").addEventListener("click", () => settleAssetDelete(false));
document.getElementById("assetDeleteConfirmButton").addEventListener("click", () => settleAssetDelete(true));
assetDeleteDialog.addEventListener("close", () => settleAssetDelete(false));
function confirmAssetDelete({ title, message, note }) {
  settleAssetDelete(false);
  document.getElementById("assetDeleteTitle").textContent = title;
  document.getElementById("assetDeleteMessage").textContent = message;
  document.getElementById("assetDeleteNote").textContent = note;
  assetDeleteDialog.showModal();
  return new Promise((resolve) => {
    resolveAssetDelete = resolve;
  });
}

// Asks for a new name for an uploaded file. Resolves the entered text on
// 저장/Enter, null on 취소/Escape. Stacks over the settings dialog without
// resizing the window, same as confirmAssetDelete.
const assetRenameDialog = document.getElementById("assetRenameDialog");
const assetRenameInput = document.getElementById("assetRenameInput");
let resolveAssetRename = null;
function settleAssetRename(value) {
  resolveAssetRename?.(value);
  resolveAssetRename = null;
  if (assetRenameDialog.open) assetRenameDialog.close();
}
document.getElementById("assetRenameCancelButton").addEventListener("click", () => settleAssetRename(null));
document.getElementById("assetRenameSaveButton").addEventListener("click", () => settleAssetRename(assetRenameInput.value));
assetRenameInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  settleAssetRename(assetRenameInput.value);
});
assetRenameDialog.addEventListener("close", () => settleAssetRename(null));
function promptAssetRename({ title, label }) {
  settleAssetRename(null);
  document.getElementById("assetRenameTitle").textContent = title;
  assetRenameInput.value = label;
  assetRenameDialog.showModal();
  assetRenameInput.focus();
  assetRenameInput.select();
  return new Promise((resolve) => {
    resolveAssetRename = resolve;
  });
}

const updateDialog = document.getElementById("updateDialog");
const updateLaterButton = document.getElementById("updateLaterButton");
const updateDownloadButton = document.getElementById("updateDownloadButton");
registerDialogShrinkOnClose(updateDialog);
let pendingUpdateUrl = null;

updateLaterButton.addEventListener("click", () => updateDialog.close());
updateDownloadButton.addEventListener("click", () => {
  if (pendingUpdateUrl) window.open(pendingUpdateUrl, "_blank");
  updateDialog.close();
});

function loadVolume() {
  const raw = localStorage.getItem("meso-watch-volume");
  if (raw === null) return DEFAULT_MASTER_VOLUME;
  const stored = Number(raw);
  return Number.isFinite(stored) && stored >= 0 && stored <= 100 ? stored : DEFAULT_MASTER_VOLUME;
}

let volume = loadVolume();

function updateVolumeUi() {
  masterVolumeSlider.value = volume;
  masterVolumeValue.textContent = `${volume}%`;
}

function setVolume(value) {
  volume = Math.min(100, Math.max(0, value));
  localStorage.setItem("meso-watch-volume", String(volume));
  updateVolumeUi();
}

masterVolumeSlider.addEventListener("input", (event) => setVolume(Number(event.target.value)));
masterVolumeSlider.addEventListener("change", () => previewAlarmSound(volume));
updateVolumeUi();

function loadNextTimerId() {
  let maxUsedId = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const match = localStorage.key(i)?.match(/^meso-watch-timer-(\d+)-(name|shortcut|duration)$/);
    if (match) maxUsedId = Math.max(maxUsedId, Number(match[1]));
  }
  const stored = Number(localStorage.getItem("meso-watch-next-timer-id")) || 0;
  return Math.max(maxUsedId + 1, stored, 1);
}

function setNextTimerId(value) {
  nextTimerId = value;
  localStorage.setItem("meso-watch-next-timer-id", String(nextTimerId));
}

let nextTimerId = loadNextTimerId();
let timers = [];
let recordingDraft = null;
let recordingElement = null;
let draggedTimer = null;
let reorderLocked = false;

// FLIP (First-Last-Invert-Play): records each item's position, lets `update`
// change the DOM order (and whatever data backs it), then plays every item
// that moved from its old spot back to its new one. Used for both the main
// timer list (items() => ".timer-card") and the timer management dialog's
// row list (items() => ".timer-manage-row") - the node's data-timer-id is
// what ties a before/after position back to the same item.
function animateListReorder(container, itemSelector, update) {
  const before = new Map();
  container.querySelectorAll(itemSelector).forEach((item) => {
    before.set(item.dataset.timerId, item.getBoundingClientRect());
  });

  update();

  container.querySelectorAll(itemSelector).forEach((item) => {
    const first = before.get(item.dataset.timerId);
    if (!first) return;
    const last = item.getBoundingClientRect();
    const deltaX = first.left - last.left;
    const deltaY = first.top - last.top;
    if (!deltaX && !deltaY) return;
    item.style.transition = "none";
    item.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
    requestAnimationFrame(() => {
      item.style.transition = "transform 180ms ease";
      item.style.transform = "";
    });
  });
}

function animateTimerListReorder(update) {
  animateListReorder(timerList, ".timer-card", update);
}

function defaultShortcut(timerId) {
  return null;
}

function loadShortcut(timerId) {
  try {
    const raw = localStorage.getItem(`meso-watch-timer-${timerId}-shortcut`);
    if (raw === null) return defaultShortcut(timerId);
    const saved = JSON.parse(raw);
    if (saved === null) return null;
    if (saved && saved.key && saved.code) return saved;
  } catch (error) {
    localStorage.removeItem(`meso-watch-timer-${timerId}-shortcut`);
  }
  return defaultShortcut(timerId);
}

function saveShortcuts() {
  timers.forEach((timer) => localStorage.setItem(`meso-watch-timer-${timer.id}-shortcut`, JSON.stringify(timer.shortcut)));
  window.desktopAPI?.setGlobalShortcuts(timers.filter((timer) => timer.shortcut).map((timer) => ({ id: timer.id, shortcut: timer.shortcut })));
}

// mm:ss, growing to h:mm:ss only once a timer is an hour or longer.
// mm:ss, or h:mm:ss from an hour up.
function formatTime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainingSeconds = (seconds % 60).toString().padStart(2, "0");
  if (hours > 0) return `${hours}:${minutes.toString().padStart(2, "0")}:${remainingSeconds}`;
  return `${minutes.toString().padStart(2, "0")}:${remainingSeconds}`;
}

// Columns of the duration picker in the settings modal (hh:mm:ss.cc, 10ms
// steps). separator is what's drawn before the column. hideLabel drops the
// visible unit label (the "." already reads as a fraction, stopwatch-style);
// label is still used as the input's aria-label.
const DURATION_UNITS = [
  { unit: "hours", label: "시", max: MAX_DURATION_HOURS, fromMs: (ms) => Math.floor(ms / 3600000) },
  { unit: "minutes", label: "분", max: 59, separator: ":", fromMs: (ms) => Math.floor(ms / 60000) % 60 },
  { unit: "seconds", label: "초", max: 59, separator: ":", fromMs: (ms) => Math.floor(ms / 1000) % 60 },
  { unit: "centiseconds", label: "1/100초", hideLabel: true, max: 99, separator: ".", fromMs: (ms) => Math.floor(ms / 10) % 100 },
];

// The settings modal's main page only edits the name and shortcut directly;
// these groups each get their own page, previewed by a row on the main page.
const SETTINGS_SUBPAGES = [
  { page: "time", title: "시간" },
  { page: "alarm", title: "알람" },
  { page: "appearance", title: "외형" },
];

function settingsSubpageHeaderMarkup(page) {
  const { title } = SETTINGS_SUBPAGES.find((subpage) => subpage.page === page);
  return `<div class="settings-modal-header">
          <button class="settings-back" type="button" aria-label="뒤로"></button>
          <span class="section-title">${title} 설정</span>
        </div>`;
}

function settingsSubpageFooterMarkup() {
  return `<div class="settings-actions">
          <button class="primary settings-back-confirm" type="button">확인</button>
        </div>`;
}

// Like formatTime, but keeps any fraction of a second (e.g. the 7.5초 preset).
function formatDurationPreview(ms) {
  const centiseconds = Math.floor((ms % 1000) / 10);
  return `${formatTime(Math.floor(ms / 1000))}${centiseconds ? `.${String(centiseconds).padStart(2, "0")}` : ""}`;
}

// From an hour up the card shows h:mm:ss, so it drops the hundredths to
// keep the time from running too long.
const HIDE_MS_FROM_SECONDS = 60 * 60;

function shouldHideMs(timer) {
  return timer.remainingSeconds >= HIDE_MS_FROM_SECONDS;
}

function formatMs(ms) {
  return Math.floor((((ms % 1000) + 1000) % 1000) / 10).toString().padStart(2, "0");
}

function escapeHtml(value) {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    "\"": "&quot;"
  }[character]));
}

function defaultTimerName(timer) {
  const index = timer ? timers.indexOf(timer) : -1;
  return `타이머 ${index >= 0 ? index + 1 : timers.length + 1}`;
}

// URL of a timer's background image - a bundled file name or an uploaded
// image id (see customImages.js) - or null for none / a deleted upload.
function timerIconHref(icon) {
  if (icon === NO_ICON) return null;
  if (isCustomImageId(icon)) return getCustomImageUrl(icon);
  // Absolute, not relative: a url() inside a custom property resolves against
  // the stylesheet that consumes it via var() (src/css/index.css), not the
  // document, so a relative path here breaks if that file ever moves again.
  return new URL(`../public/icons/${icon}`, document.baseURI).href;
}

function applyTimerIcon(element, icon) {
  const href = timerIconHref(icon);
  element.style.setProperty("--timer-icon", href ? `url("${href}")` : "none");
  // Uploaded images can be any size/shape and aren't pixel art - see
  // .timer-card.has-custom-icon::before.
  element.classList.toggle("has-custom-icon", isCustomImageId(icon));
}

function loadDuration(timerId) {
  const stored = Number(localStorage.getItem(`meso-watch-timer-${timerId}-duration`));
  return Number.isFinite(stored) && stored > 0 ? stored : null;
}

function saveDuration(timer) {
  localStorage.setItem(`meso-watch-timer-${timer.id}-duration`, String(timer.totalMs));
}

function loadTimerIds() {
  try {
    const raw = JSON.parse(localStorage.getItem("meso-watch-timer-ids") || "[]");
    return Array.isArray(raw) ? raw.filter((id) => Number.isInteger(id)) : [];
  } catch (error) {
    return [];
  }
}

function saveTimerIds() {
  localStorage.setItem("meso-watch-timer-ids", JSON.stringify(timers.map((timer) => timer.id)));
  saveActivePreset();
}

// Presets are fixed slots (프리셋 1-3) that each remember the timers' order
// and enabled state - enabled state lives only here, not per timer. Whichever
// slot is active follows every reorder/toggle (saveTimerIds/setTimerEnabled
// write through to it), so switching slots never needs a separate save step.
// A slot with no data, or a timer missing from a slot's data, counts as
// enabled and falls back to id (= creation) order after the slot's own.
function loadActivePresetIndex() {
  const raw = Number(localStorage.getItem("meso-watch-active-preset"));
  return Number.isInteger(raw) && raw >= 0 && raw < TIMER_PRESET_COUNT ? raw : 0;
}

let activePresetIndex = loadActivePresetIndex();

function loadPreset(index) {
  try {
    const raw = JSON.parse(localStorage.getItem(`meso-watch-preset-${index}`) || "null");
    return Array.isArray(raw) ? raw.filter((entry) => Number.isInteger(entry?.id)) : null;
  } catch (error) {
    return null;
  }
}

function saveActivePreset() {
  const entries = timers.map((timer) => ({ id: timer.id, enabled: timer.enabled }));
  localStorage.setItem(`meso-watch-preset-${activePresetIndex}`, JSON.stringify(entries));
}

// A newly added timer shows up only in the slot it was added in: every other
// slot gets it appended as disabled. A slot with no data yet is first filled
// with what it implicitly holds (every other timer, enabled, in id order) so
// writing the new entry doesn't change how that slot looks.
function addTimerToOtherPresetsDisabled(newTimer) {
  for (let index = 0; index < TIMER_PRESET_COUNT; index += 1) {
    if (index === activePresetIndex) continue;
    const entries = loadPreset(index) ?? timers
      .filter((timer) => timer !== newTimer)
      .sort((a, b) => a.id - b.id)
      .map((timer) => ({ id: timer.id, enabled: true }));
    if (entries.some((entry) => entry.id === newTimer.id)) continue;
    entries.push({ id: newTimer.id, enabled: false });
    localStorage.setItem(`meso-watch-preset-${index}`, JSON.stringify(entries));
  }
}

function orderTimersByActivePreset() {
  const entries = loadPreset(activePresetIndex) ?? [];
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const known = entries.map((entry) => timers.find((timer) => timer.id === entry.id)).filter(Boolean);
  const unknown = timers.filter((timer) => !entryById.has(timer.id)).sort((a, b) => a.id - b.id);
  timers = [...known, ...unknown];
  timers.forEach((timer) => { timer.enabled = entryById.get(timer.id)?.enabled ?? true; });
}

function applyPreset(index) {
  activePresetIndex = index;
  localStorage.setItem("meso-watch-active-preset", String(index));
  orderTimersByActivePreset();
  timers.forEach((timer) => { if (!timer.enabled) resetTimer(timer); });
  saveTimerIds();
  renderAllTimers();
  renderTimerManageList();
  updatePresetButtons();
}

function loadTimerEnabled(id) {
  return loadPreset(activePresetIndex)?.find((entry) => entry.id === id)?.enabled ?? true;
}

function isTimerEnabled(timerId) {
  return timers.find((timer) => timer.id === timerId)?.enabled ?? true;
}

// A disabled timer is hidden, so it's stopped (same as its 정지 button) rather
// than left counting down or ringing out of sight.
function setTimerEnabled(timer, enabled) {
  timer.enabled = enabled;
  if (!enabled) resetTimer(timer);
  saveActivePreset();
}

function loadTimerIcon(id) {
  const stored = localStorage.getItem(`meso-watch-timer-${id}-icon`);
  return getTimerIconItems().some((item) => item.id === stored) ? stored : NO_ICON;
}

// Background image choices: 없음, the bundled images, then the user's
// uploaded ones (see customImages.js) with rename (pen) and delete (×)
// buttons - all shown
// as thumbnails (the bundled ones are pixel art, so kept crisp).
function getTimerIconItems() {
  return [
    { id: NO_ICON, label: "없음" },
    ...TIMER_ICONS.map(({ file, label }) => ({ id: file, label, image: timerIconHref(file), pixelated: true })),
    ...getCustomImages().map((image) => ({ id: image.id, label: image.label, image: image.url, renamable: true, removable: true })),
  ];
}

// The background image dropdown's last row: not an image, but uploads one.
// The card shows it in a square box, so other shapes get letterboxed.
const UPLOAD_IMAGE_ITEM = { id: "upload-image", label: "이미지 파일 업로드", icon: "file-up", action: true, hint: "1:1 비율 권장" };
const timerIconSelectItems = () => [...getTimerIconItems(), UPLOAD_IMAGE_ITEM];

const CUSTOM_IMAGE_ERRORS = {
  "too-large": `${MAX_CUSTOM_IMAGE_BYTES / 1024 / 1024}MB 이하의 파일만 등록할 수 있습니다.`,
  "decode-failed": "열 수 없는 이미지 파일입니다.",
  "save-failed": "이미지를 저장하지 못했습니다.",
};

function loadTimerVolume(id) {
  const raw = localStorage.getItem(`meso-watch-timer-${id}-volume`);
  if (raw === null) return DEFAULT_TIMER_VOLUME;
  const stored = Number(raw);
  return Number.isFinite(stored) && stored >= 0 && stored <= 100 ? stored : DEFAULT_TIMER_VOLUME;
}

// Built-in alarm sounds followed by the user's registered ones (see
// customSounds.js), which get a music-file icon plus rename (pen) and
// delete (×) buttons.
function getAlarmTypes() {
  return [...ALARM_TYPES, ...getCustomSounds().map((sound) => ({ id: sound.id, label: sound.label, icon: "file-music", renamable: true, removable: true }))];
}

// The alarm sound dropdown's last row: not a sound, but uploads one.
// The alarm repeats every second and each repeat cuts off the last one, so
// longer files get clipped.
const UPLOAD_SOUND_ITEM = { id: "upload-sound", label: "소리 파일 업로드", icon: "file-up", action: true, hint: "1초 이내 권장" };
const alarmTypeSelectItems = () => [...getAlarmTypes(), UPLOAD_SOUND_ITEM];

// Every rendered timer registers a refresher here that rebuilds its alarm
// sound and background image dropdowns, so uploading or deleting a file
// (shared by all timers) updates them all.
const assetSelectRefreshers = new Set();
function refreshAssetSelects() {
  assetSelectRefreshers.forEach((refresh) => refresh());
}

// Timers set to a sound that was just deleted fall back to the default.
function handleCustomSoundDeleted(soundId) {
  timers.forEach((timer) => {
    if (timer.alarmType !== soundId) return;
    timer.alarmType = DEFAULT_ALARM_TYPE;
    localStorage.setItem(`meso-watch-timer-${timer.id}-alarm-type`, timer.alarmType);
  });
  refreshAssetSelects();
}

// Timers using an image that was just deleted fall back to no image.
function handleCustomImageDeleted(imageId) {
  timers.forEach((timer) => {
    if (timer.icon !== imageId) return;
    timer.icon = NO_ICON;
    localStorage.setItem(`meso-watch-timer-${timer.id}-icon`, timer.icon);
    if (timer.element) applyTimerIcon(timer.element, timer.icon);
  });
  refreshAssetSelects();
}

const CUSTOM_SOUND_ERRORS = {
  "too-large": `${MAX_CUSTOM_SOUND_BYTES / 1024 / 1024}MB 이하의 파일만 등록할 수 있습니다.`,
  "decode-failed": "재생할 수 없는 오디오 파일입니다.",
  "save-failed": "알람음을 저장하지 못했습니다.",
};

function loadTimerAlarmType(id) {
  const stored = localStorage.getItem(`meso-watch-timer-${id}-alarm-type`);
  return getAlarmTypes().some((alarmType) => alarmType.id === stored) ? stored : DEFAULT_ALARM_TYPE;
}

function loadTimerAlarmRepeatCount(id) {
  const raw = localStorage.getItem(`meso-watch-timer-${id}-alarm-repeat-count`);
  if (raw === null) return DEFAULT_ALARM_REPEAT_COUNT;
  const stored = Number(raw);
  return Number.isInteger(stored) && stored >= MIN_ALARM_REPEAT_COUNT && stored <= MAX_ALARM_REPEAT_COUNT ? stored : DEFAULT_ALARM_REPEAT_COUNT;
}

function loadTimerAlarmRepeatUnlimited(id) {
  const raw = localStorage.getItem(`meso-watch-timer-${id}-alarm-repeat-unlimited`);
  if (raw === null) return DEFAULT_ALARM_REPEAT_UNLIMITED;
  return raw === "true";
}

function loadTimerAutoRestart(id) {
  const raw = localStorage.getItem(`meso-watch-timer-${id}-auto-restart`);
  if (raw === null) return DEFAULT_TIMER_AUTO_RESTART;
  return raw === "true";
}

function loadTimerRestartDelay(id) {
  const raw = localStorage.getItem(`meso-watch-timer-${id}-restart-delay`);
  if (raw === null) return DEFAULT_RESTART_DELAY;
  const stored = Number(raw);
  return Number.isFinite(stored) && stored >= MIN_RESTART_DELAY && stored <= MAX_RESTART_DELAY ? stored : DEFAULT_RESTART_DELAY;
}

// "무제한" isn't a real infinite loop - it's just a very large finite count,
// so notifyDone's countdown logic stays the same either way.
const UNLIMITED_ALARM_REPEAT_COUNT = 9999;

function alarmRepeatMax(timer) {
  return timer.alarmRepeatUnlimited ? UNLIMITED_ALARM_REPEAT_COUNT : timer.alarmRepeatCount;
}

// One blink: the white flash (::after) and the icon (::before) jump to full
// opacity and fade back to their resting look over one alarm interval.
// Started by every beep together with the sound and the bounce (see the
// onBeep passed to notifyDone), so the three never drift apart; each beep
// restarts it. A blink that runs out ends exactly at the resting look, so
// the alarm's natural end never snaps.
const ALARM_BLINK_MS = 1000;
function blinkTimerCard(timer) {
  const element = getTimerElement(timer);
  if (!element) return;
  cancelTimerCardBlink(timer);
  const timing = { duration: ALARM_BLINK_MS, easing: "linear" };
  timer.blinkAnimations = [
    element.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, pseudoElement: "::after" }),
    element.animate([{ opacity: 1 }, { opacity: 0.1 }], { ...timing, pseudoElement: "::before" }),
  ];
}

// Stops a blink mid-fade, e.g. when the alarm is stopped by hand.
function cancelTimerCardBlink(timer) {
  timer.blinkAnimations?.forEach((animation) => animation.cancel());
  timer.blinkAnimations = null;
}

function buildTimer(id, totalMs, fallbackIndex = null) {
  const name = localStorage.getItem(`meso-watch-timer-${id}-name`)
    || (fallbackIndex === null ? defaultTimerName(null) : `타이머 ${fallbackIndex + 1}`);
  return { id, name, totalMs, remainingSeconds: Math.floor(totalMs / 1000), remainingMs: totalMs, timerId: null, alarmIntervalId: null, remainingAlarmCount: 0, shortcut: loadShortcut(id), icon: loadTimerIcon(id), volume: loadTimerVolume(id), alarmType: loadTimerAlarmType(id), alarmRepeatCount: loadTimerAlarmRepeatCount(id), alarmRepeatUnlimited: loadTimerAlarmRepeatUnlimited(id), autoRestart: loadTimerAutoRestart(id), restartDelay: loadTimerRestartDelay(id), restartHandle: null, progressStyle: loadTimerProgressStyle(id), color: loadTimerColor(id), enabled: loadTimerEnabled(id), isDraft: false };
}

function createTimer(minutes = DEFAULT_TIMER_MINUTES) {
  const id = nextTimerId;
  setNextTimerId(nextTimerId + 1);
  return buildTimer(id, minutes * 60000);
}

function seedDefaultTimersIfNeeded() {
  if (localStorage.getItem("meso-watch-defaults-seeded")) return [];
  localStorage.setItem("meso-watch-defaults-seeded", "1");
  return DEFAULT_TIMERS.map((defaults) => {
    const id = nextTimerId;
    setNextTimerId(nextTimerId + 1);
    localStorage.setItem(`meso-watch-timer-${id}-name`, defaults.name);
    localStorage.setItem(`meso-watch-timer-${id}-duration`, String(defaults.totalMs));
    localStorage.setItem(`meso-watch-timer-${id}-icon`, defaults.icon);
    localStorage.setItem(`meso-watch-timer-${id}-alarm-type`, defaults.alarmType);
    return buildTimer(id, defaults.totalMs);
  });
}

function getTimerElement(timer) {
  if (timer.element?.isConnected) return timer.element;
  return timerList.querySelector(`[data-timer-id="${timer.id}"]`);
}

function bounceTimerCard(timer) {
  const element = getTimerElement(timer);
  if (!element) return;
  // A low jump under gravity: ease-out rising to each peak (decelerating
  // against gravity), ease-in falling back down (accelerating into it),
  // with a small secondary bounce so it settles instead of stopping dead.
  element.animate(
    [
      { transform: "translateY(0)", offset: 0, easing: "ease-out" },
      { transform: "translateY(-8px)", offset: 0.4, easing: "ease-in" },
      { transform: "translateY(0)", offset: 0.7, easing: "ease-out" },
      { transform: "translateY(-2px)", offset: 0.88, easing: "ease-in" },
      { transform: "translateY(0)", offset: 1 },
    ],
    { duration: 380 }
  );
}

function updateTimerElement(timer) {
  const element = getTimerElement(timer);
  if (!element) return;
  // getTimerElement can return a freshly re-queried element (e.g. after
  // renderAllTimers() rebuilds the list) whose sub-elements weren't cached
  // by this timer's own renderTimer() call - fall back to a live query in
  // that case rather than touching a stale cache from the old element.
  const cache = timer.elements?.settingsModal?.isConnected ? timer.elements : null;
  const timeEl = cache ? cache.timeEl : element.querySelector(".timer-time");
  const msEl = cache ? cache.msEl : element.querySelector(".timer-ms");
  const settingsModal = cache ? cache.settingsModal : element.querySelector(".settings-modal");
  const shortcutButtonEl = cache ? cache.shortcutButtonEl : element.querySelector(".shortcut-button");
  const shortcutBadgeEl = cache ? cache.shortcutBadgeEl : element.querySelector(".timer-shortcut-badge");
  const startButtonEl = cache ? cache.startButtonEl : element.querySelector(".start-button");
  const pauseButtonEl = cache ? cache.pauseButtonEl : element.querySelector(".pause-button");

  timeEl.textContent = formatTime(timer.remainingSeconds);
  msEl.textContent = formatMs(timer.remainingMs);
  msEl.hidden = shouldHideMs(timer);
  if (recordingElement !== element && !settingsModal?.open) {
    shortcutButtonEl.value = formatShortcut(timer.shortcut);
  }
  shortcutBadgeEl.textContent = formatShortcut(timer.shortcut);
  element.classList.toggle("is-running", Boolean(timer.timerId));
  element.classList.toggle("is-finished", Boolean(timer.isFinished));
  element.classList.toggle("is-alarming", timer.remainingAlarmCount > 0);
  if (!(timer.remainingAlarmCount > 0)) cancelTimerCardBlink(timer);
  element.classList.toggle("has-progress", timer.remainingMs < timer.totalMs);
  element.dataset.progressStyle = timer.progressStyle;
  // While a delayed restart is pending, the gauge refills from empty to
  // full over the delay - a CSS transition stretched to the delay's length
  // (see .is-restart-pending in timer-progress.css) does the animating.
  const restartPending = Boolean(timer.restartHandle);
  element.classList.toggle("is-restart-pending", restartPending);
  element.style.setProperty("--restart-delay", `${timer.restartDelay}s`);
  const progress = restartPending ? 1 : timer.totalMs > 0 ? timer.remainingMs / timer.totalMs : 0;
  element.style.setProperty("--progress-fraction", progress);
  startButtonEl.disabled = Boolean(timer.timerId || timer.restartHandle);
  pauseButtonEl.disabled = !timer.timerId && !timer.isFinished && !timer.restartHandle;
}

function renderTimer(timer, target = timerList) {
  const element = document.createElement("article");
  element.className = "timer-card";
  element.draggable = true;
  element.dataset.timerId = timer.id;
  element.dataset.progressStyle = timer.progressStyle;
  applyTimerIcon(element, timer.icon);
  applyTimerColor(element, timer.color);
  timer.element = element;
  element.innerHTML = `
    <svg class="timer-progress-visual ring" aria-hidden="true"><rect pathLength="1" /></svg>
    <div class="timer-progress-visual gauge-v" aria-hidden="true"></div>
    <div class="timer-progress-visual gauge-h" aria-hidden="true"></div>
    <div class="timer-card-header">
      <span class="timer-shortcut-badge">${formatShortcut(timer.shortcut)}</span>
      <span class="timer-label">${escapeHtml(timer.name)}</span>
      <button class="settings-toggle" type="button" aria-label="타이머 설정"></button>
    </div>
    <section class="timer-progress" aria-label="타이머 진행">
      <div class="timer-display">
        <strong class="timer-time">${formatTime(timer.remainingSeconds)}</strong>
        <span class="timer-ms"${shouldHideMs(timer) ? " hidden" : ""}>${formatMs(timer.remainingMs)}</span>
      </div>
      <div class="timer-actions">
        <div class="timer-actions-group">
          <button class="timer-action start-button" type="button" aria-label="시작하기"></button>
          <button class="timer-action pause-button" type="button" aria-label="일시정지"></button>
          <button class="timer-action reset-button" type="button" aria-label="정지"></button>
          <button class="timer-action restart-button" type="button" aria-label="재시작"></button>
        </div>
      </div>
    </section>
    <dialog class="settings-modal" aria-label="타이머 설정">
      <div class="settings-page" data-page="main">
        <div class="settings-modal-header">
          <span class="section-title">타이머 설정</span>
        </div>
        <label class="name-field">
          <span class="control-label">이름</span>
          <input class="name-input" type="text" maxlength="30" value="${escapeHtml(timer.name)}" aria-label="타이머 이름" />
        </label>
        <div class="settings-nav" role="group" aria-label="타이머 ${timer.id} 세부 설정">
          ${SETTINGS_SUBPAGES.map(({ page, title }) => `
          <div class="settings-nav-item">
            <span class="control-label">${title}</span>
            <button class="settings-nav-row" type="button" data-target-page="${page}" aria-label="${title} 설정">
              <span class="settings-nav-preview" data-preview="${page}"></span>
            </button>
          </div>`).join("")}
        </div>
        <div class="shortcut-setting timer-shortcut-setting">
          <span class="control-label">재시작 단축키</span>
          <input class="shortcut-input shortcut-button" type="text" readonly autocomplete="off" aria-label="타이머 ${timer.id} 단축키 설정" value="${escapeHtml(formatShortcut(timer.shortcut))}" />
        </div>
        <div class="settings-actions">
          <button class="secondary modal-close" type="button">취소</button>
          <button class="primary modal-save" type="button">${timer.isDraft ? "완료" : "저장"}</button>
        </div>
      </div>
      <div class="settings-page" data-page="time" hidden>
        ${settingsSubpageHeaderMarkup("time")}
        <div class="duration-setting">
          <span class="control-label">시간</span>
          <div class="duration-fields" aria-label="타이머 ${timer.id} 시간 입력">
            ${DURATION_UNITS.map(({ unit, label, hideLabel, separator }) => `${separator ? `<span class="duration-separator" aria-hidden="true">${separator}</span>` : ""}
            <div class="duration-column">
              ${hideLabel ? "" : `<span class="duration-wheel-label" aria-hidden="true">${label}</span>`}
              <div class="duration-wheel" data-unit="${unit}">
                <div class="duration-wheel-track">
                  <span class="duration-wheel-value" data-offset="-2" aria-hidden="true"></span>
                  <button class="duration-wheel-value duration-wheel-step" data-offset="-1" type="button" tabindex="-1" aria-hidden="true"></button>
                  <input class="duration-input" type="text" inputmode="numeric" pattern="[0-9]*" aria-label="타이머 ${timer.id} ${label}" />
                  <button class="duration-wheel-value duration-wheel-step" data-offset="1" type="button" tabindex="-1" aria-hidden="true"></button>
                  <span class="duration-wheel-value" data-offset="2" aria-hidden="true"></span>
                </div>
              </div>
            </div>`).join("")}
          </div>
          <div class="duration-presets" role="group" aria-label="타이머 ${timer.id} 시간 프리셋">
            <button class="duration-preset" type="button" data-ms="7500">7.5초</button>
            <button class="duration-preset" type="button" data-ms="30000">30초</button>
            <button class="duration-preset" type="button" data-ms="60000">1분</button>
            <button class="duration-preset" type="button" data-ms="120000">2분</button>
            <button class="duration-preset" type="button" data-ms="600000">10분</button>
            <button class="duration-preset" type="button" data-ms="900000">15분</button>
            <button class="duration-preset" type="button" data-ms="1800000">30분</button>
          </div>
        </div>
        <div class="auto-restart-setting toggle-setting">
          <div class="opacity-setting-header">
            <span class="control-label">타이머 자동 재시작</span>
            <label class="toggle-switch">
              <input class="auto-restart-checkbox" type="checkbox"${timer.autoRestart ? " checked" : ""} aria-label="타이머 ${timer.id} 자동 재시작" />
              <span class="toggle-track"><span class="toggle-thumb"></span></span>
            </label>
          </div>
        </div>
        <div class="opacity-setting restart-delay-setting">
          <div class="opacity-setting-header">
            <span class="control-label">재시작 지연 시간</span>
            <span class="setting-value restart-delay-value"></span>
          </div>
          <input class="opacity-slider restart-delay-slider" type="range" min="${MIN_RESTART_DELAY}" max="${MAX_RESTART_DELAY}" step="${RESTART_DELAY_STEP}" aria-label="타이머 ${timer.id} 재시작 지연 시간" />
        </div>
        ${settingsSubpageFooterMarkup()}
      </div>
      <div class="settings-page" data-page="alarm" hidden>
        ${settingsSubpageHeaderMarkup("alarm")}
        <div class="alarm-type-setting">
          <span class="control-label">알람음</span>
          ${iconSelectMarkup({ triggerClass: "alarm-type-select", ariaLabel: `타이머 ${timer.id} 알람음` })}
          <input class="custom-sound-file" type="file" accept="audio/*" hidden />
          <p class="upload-error custom-sound-error" role="alert" hidden></p>
        </div>
        <div class="opacity-setting volume-setting">
          <div class="opacity-setting-header">
            <span class="control-label">알람 볼륨</span>
            <span class="setting-value volume-value"></span>
          </div>
          <input class="opacity-slider volume-slider-input" type="range" min="0" max="100" step="1" aria-label="타이머 ${timer.id} 음량" />
        </div>
        <div class="alarm-repeat-setting">
          <div class="opacity-setting-header">
            <span class="control-label">알람 반복 횟수</span>
            <span class="setting-value alarm-repeat-count-value"></span>
          </div>
          <input class="opacity-slider alarm-repeat-count-slider" type="range" min="${MIN_ALARM_REPEAT_COUNT}" max="${MAX_ALARM_REPEAT_COUNT}" step="1" aria-label="타이머 ${timer.id} 알람 반복 횟수"${timer.alarmRepeatUnlimited ? " disabled" : ""} />
        </div>
        <div class="alarm-repeat-unlimited-setting toggle-setting">
          <div class="opacity-setting-header">
            <span class="control-label">알람 반복 무제한</span>
            <label class="toggle-switch">
              <input class="alarm-repeat-unlimited-checkbox" type="checkbox"${timer.alarmRepeatUnlimited ? " checked" : ""} aria-label="타이머 ${timer.id} 알람 반복 무제한" />
              <span class="toggle-track"><span class="toggle-thumb"></span></span>
            </label>
          </div>
        </div>
        ${settingsSubpageFooterMarkup()}
      </div>
      <div class="settings-page" data-page="appearance" hidden>
        ${settingsSubpageHeaderMarkup("appearance")}
        ${progressStyleSettingMarkup(timer)}
        ${timerColorSettingMarkup(timer)}
        <div class="icon-setting">
          <span class="control-label">배경 이미지</span>
          ${iconSelectMarkup({ triggerClass: "timer-icon-select", ariaLabel: `타이머 ${timer.id} 배경 이미지` })}
          <input class="custom-image-file" type="file" accept="image/*" hidden />
          <p class="upload-error custom-image-error" role="alert" hidden></p>
        </div>
        ${settingsSubpageFooterMarkup()}
      </div>
    </dialog>`;

  const settingsModal = element.querySelector(".settings-modal");
  registerDialogShrinkOnClose(settingsModal);
  settingsModal.addEventListener("close", stopAlarmPreview);
  // updateTimerElement runs on every tick (up to display refresh rate while
  // any timer is running) - cache the sub-elements it touches once here
  // instead of re-querying the DOM on every single call.
  timer.elements = {
    settingsModal,
    timeEl: element.querySelector(".timer-time"),
    msEl: element.querySelector(".timer-ms"),
    shortcutButtonEl: element.querySelector(".shortcut-button"),
    shortcutBadgeEl: element.querySelector(".timer-shortcut-badge"),
    startButtonEl: element.querySelector(".start-button"),
    pauseButtonEl: element.querySelector(".pause-button"),
  };
  let draft = { name: timer.name, totalMs: timer.totalMs, shortcut: timer.shortcut, icon: timer.icon, volume: timer.volume, alarmType: timer.alarmType, alarmRepeatCount: timer.alarmRepeatCount, alarmRepeatUnlimited: timer.alarmRepeatUnlimited, autoRestart: timer.autoRestart, restartDelay: timer.restartDelay, progressStyle: timer.progressStyle, color: timer.color };
  function updateTimerIconSettingUi() {
    updateIconSelect(element.querySelector(".icon-setting .icon-select"), getTimerIconItems(), draft.icon);
  }
  function updateVolumeSettingUi() {
    const slider = element.querySelector(".volume-slider-input");
    const valueDisplay = element.querySelector(".volume-value");
    slider.value = draft.volume;
    valueDisplay.textContent = `${draft.volume}%`;
  }
  function updateAlarmTypeSettingUi() {
    updateIconSelect(element.querySelector(".alarm-type-setting .icon-select"), getAlarmTypes(), draft.alarmType);
  }
  // Shows/clears an upload/delete failure under a dropdown (errorSelector:
  // .custom-sound-error or .custom-image-error).
  function showUploadError(errorSelector, message) {
    const errorElement = element.querySelector(errorSelector);
    if (errorElement.textContent === message && errorElement.hidden === !message) return;
    errorElement.textContent = message;
    errorElement.hidden = !message;
    if (settingsModal.open) syncWindowToDialog(settingsModal);
  }
  function updateAlarmRepeatSettingUi() {
    element.querySelector(".alarm-repeat-count-slider").value = draft.alarmRepeatCount;
    element.querySelector(".alarm-repeat-count-slider").disabled = draft.alarmRepeatUnlimited;
    element.querySelector(".alarm-repeat-count-value").textContent = draft.alarmRepeatUnlimited ? "무제한" : `${draft.alarmRepeatCount}회`;
    element.querySelector(".alarm-repeat-unlimited-checkbox").checked = draft.alarmRepeatUnlimited;
  }
  function updateAutoRestartSettingUi() {
    element.querySelector(".auto-restart-checkbox").checked = draft.autoRestart;
    element.querySelector(".restart-delay-slider").value = draft.restartDelay;
    element.querySelector(".restart-delay-value").textContent = draft.restartDelay === 0 ? "없음" : `${draft.restartDelay}초`;
  }
  function updateProgressStyleSettingUi() {
    updateProgressStyleSelect(element, draft.progressStyle);
  }
  function updateTimerColorSettingUi() {
    const progressStyle = PROGRESS_STYLES.find((item) => item.id === draft.progressStyle) ?? PROGRESS_STYLES[0];
    updateTimerColorSetting(element, draft.color, { warnBrightColor: progressStyle.warnBrightColor });
    // This timer's settings dialog is themed with its own color instead of
    // the app accent, following the color being picked live. (The default
    // timer color equals --accent, so untouched timers look the same.)
    settingsModal.style.setProperty("--accent", draft.color);
    settingsModal.style.setProperty("--accent-dark", `color-mix(in srgb, ${draft.color} 78%, #000)`);
  }
  function resetDraftFromTimer() {
    draft = { name: timer.name, totalMs: timer.totalMs, shortcut: timer.shortcut, icon: timer.icon, volume: timer.volume, alarmType: timer.alarmType, alarmRepeatCount: timer.alarmRepeatCount, alarmRepeatUnlimited: timer.alarmRepeatUnlimited, autoRestart: timer.autoRestart, restartDelay: timer.restartDelay, progressStyle: timer.progressStyle, color: timer.color };
    element.querySelector(".name-input").value = timer.name;
    setDurationWheels(timer.totalMs);
    element.querySelector(".shortcut-button").value = formatShortcut(timer.shortcut);
    updateTimerIconSettingUi();
    updateVolumeSettingUi();
    updateAlarmTypeSettingUi();
    showUploadError(".custom-sound-error", "");
    showUploadError(".custom-image-error", "");
    updateAlarmRepeatSettingUi();
    updateAutoRestartSettingUi();
    updateProgressStyleSettingUi();
    updateTimerColorSettingUi();
    showSettingsPage("main");
  }
  element.querySelector(".volume-slider-input").addEventListener("input", (event) => {
    draft.volume = Number(event.target.value);
    updateVolumeSettingUi();
  });
  element.querySelector(".volume-slider-input").addEventListener("change", (event) => {
    previewAlarmSound(effectiveVolume(volume, Number(event.target.value)), draft.alarmType);
  });
  const alarmTypeSelect = setupIconSelect(element.querySelector(".alarm-type-setting .icon-select"), element, alarmTypeSelectItems(), (alarmTypeId) => {
    draft.alarmType = alarmTypeId;
    updateAlarmTypeSettingUi();
    previewAlarmSound(effectiveVolume(volume, draft.volume), draft.alarmType);
  }, {
    onAction: () => pickUploadFile(customSoundFileInput, "audio", MAX_CUSTOM_SOUND_BYTES, uploadSound, ".custom-sound-error", CUSTOM_SOUND_ERRORS),
    onRename: (soundId) => renameUploadedSound(soundId),
    onRemove: (soundId) => removeCustomSound(soundId),
  });
  const timerIconSelect = setupIconSelect(element.querySelector(".icon-setting .icon-select"), element, timerIconSelectItems(), (icon) => {
    draft.icon = icon;
    updateTimerIconSettingUi();
  }, {
    onAction: () => pickUploadFile(customImageFileInput, "image", MAX_CUSTOM_IMAGE_BYTES, uploadImage, ".custom-image-error", CUSTOM_IMAGE_ERRORS),
    onRename: (imageId) => renameUploadedImage(imageId),
    onRemove: (imageId) => removeCustomImage(imageId),
  });
  // Rebuilds both upload-backed dropdowns after the uploaded files change; a
  // draft set to one that's gone falls back to the default. Drops itself
  // once this card has been removed/re-rendered.
  const refreshAssetSelect = () => {
    if (!element.isConnected) {
      assetSelectRefreshers.delete(refreshAssetSelect);
      return;
    }
    if (!getAlarmTypes().some((alarmType) => alarmType.id === draft.alarmType)) draft.alarmType = DEFAULT_ALARM_TYPE;
    if (!getTimerIconItems().some((item) => item.id === draft.icon)) draft.icon = NO_ICON;
    alarmTypeSelect.setItems(alarmTypeSelectItems());
    timerIconSelect.setItems(timerIconSelectItems());
    updateAlarmTypeSettingUi();
    updateTimerIconSettingUi();
    updateSettingsPreviews();
  };
  assetSelectRefreshers.add(refreshAssetSelect);
  // Opens a file picker for an upload dropdown's last row and hands the
  // picked file to upload. The desktop build can't use the hidden
  // <input type="file"> (its picker never opens in the elevated app - see
  // desktopAPI.pickFile), so it asks the native picker instead.
  function pickUploadFile(fileInput, kind, maxBytes, upload, errorSelector, errors) {
    if (!window.desktopAPI) {
      fileInput.click();
      return;
    }
    window.desktopAPI.pickFile(kind, maxBytes).then(
      (file) => file && upload(file),
      (error) => showUploadError(errorSelector, errors[error.message] ?? "파일을 읽지 못했습니다."),
    );
  }
  // Upload picked from the dropdown's last row; the new sound gets selected.
  const customSoundFileInput = element.querySelector(".custom-sound-file");
  customSoundFileInput.addEventListener("change", async () => {
    const file = customSoundFileInput.files[0];
    customSoundFileInput.value = "";
    if (file) uploadSound(file);
  });
  async function uploadSound(file) {
    showUploadError(".custom-sound-error", "");
    try {
      const sound = await addCustomSound(file);
      draft.alarmType = sound.id;
      refreshAssetSelects();
      previewAlarmSound(effectiveVolume(volume, draft.volume), draft.alarmType);
    } catch (error) {
      showUploadError(".custom-sound-error", CUSTOM_SOUND_ERRORS[error.message] ?? CUSTOM_SOUND_ERRORS["save-failed"]);
    }
  }
  // The pen on a registered sound's row.
  async function renameUploadedSound(soundId) {
    const sound = getCustomSounds().find((item) => item.id === soundId);
    if (!sound) return;
    const label = await promptAssetRename({ title: "알람음 이름 변경", label: sound.label });
    if (label === null) return;
    showUploadError(".custom-sound-error", "");
    try {
      await renameCustomSound(sound.id, label);
    } catch {
      showUploadError(".custom-sound-error", "이름을 바꾸지 못했습니다.");
      return;
    }
    refreshAssetSelects();
  }
  // The × on a registered sound's row.
  async function removeCustomSound(soundId) {
    const sound = getCustomSounds().find((item) => item.id === soundId);
    if (!sound) return;
    const confirmed = await confirmAssetDelete({
      title: "알람음 삭제",
      message: `"${sound.label}" 알람음을 삭제할까요?`,
      note: "이 알람음을 쓰는 모든 타이머는 기본음으로 바뀝니다.",
    });
    if (!confirmed) return;
    showUploadError(".custom-sound-error", "");
    try {
      await deleteCustomSound(sound.id);
    } catch {
      showUploadError(".custom-sound-error", "알람음을 삭제하지 못했습니다.");
      return;
    }
    handleCustomSoundDeleted(sound.id);
  }
  // Background image upload, picked from its dropdown's last row; the new
  // image gets selected.
  const customImageFileInput = element.querySelector(".custom-image-file");
  customImageFileInput.addEventListener("change", async () => {
    const file = customImageFileInput.files[0];
    customImageFileInput.value = "";
    if (file) uploadImage(file);
  });
  async function uploadImage(file) {
    showUploadError(".custom-image-error", "");
    try {
      const image = await addCustomImage(file);
      draft.icon = image.id;
      refreshAssetSelects();
    } catch (error) {
      showUploadError(".custom-image-error", CUSTOM_IMAGE_ERRORS[error.message] ?? CUSTOM_IMAGE_ERRORS["save-failed"]);
    }
  }
  // The pen on an uploaded image's row.
  async function renameUploadedImage(imageId) {
    const image = getCustomImages().find((item) => item.id === imageId);
    if (!image) return;
    const label = await promptAssetRename({ title: "이미지 이름 변경", label: image.label });
    if (label === null) return;
    showUploadError(".custom-image-error", "");
    try {
      await renameCustomImage(image.id, label);
    } catch {
      showUploadError(".custom-image-error", "이름을 바꾸지 못했습니다.");
      return;
    }
    refreshAssetSelects();
  }
  // The × on an uploaded image's row.
  async function removeCustomImage(imageId) {
    const image = getCustomImages().find((item) => item.id === imageId);
    if (!image) return;
    const confirmed = await confirmAssetDelete({
      title: "이미지 삭제",
      message: `"${image.label}" 이미지를 삭제할까요?`,
      note: "이 이미지를 쓰는 모든 타이머는 배경 이미지 없음으로 바뀝니다.",
    });
    if (!confirmed) return;
    showUploadError(".custom-image-error", "");
    try {
      await deleteCustomImage(image.id);
    } catch {
      showUploadError(".custom-image-error", "이미지를 삭제하지 못했습니다.");
      return;
    }
    handleCustomImageDeleted(image.id);
  }
  element.querySelector(".alarm-repeat-count-slider").addEventListener("input", (event) => {
    draft.alarmRepeatCount = Number(event.target.value);
    updateAlarmRepeatSettingUi();
  });
  element.querySelector(".alarm-repeat-unlimited-checkbox").addEventListener("change", (event) => {
    draft.alarmRepeatUnlimited = event.target.checked;
    updateAlarmRepeatSettingUi();
  });
  element.querySelector(".auto-restart-checkbox").addEventListener("change", (event) => {
    draft.autoRestart = event.target.checked;
    updateAutoRestartSettingUi();
  });
  element.querySelector(".restart-delay-slider").addEventListener("input", (event) => {
    draft.restartDelay = Number(event.target.value);
    updateAutoRestartSettingUi();
  });
  const progressStyleSelect = setupProgressStyleSelect(element, (progressStyleId) => {
    draft.progressStyle = progressStyleId;
    updateProgressStyleSettingUi();
    // Whether a too-bright color warrants the warning depends on the style.
    updateTimerColorSettingUi();
  });
  const timerColorSetting = setupTimerColorSetting(element, (color) => {
    draft.color = color;
    updateTimerColorSettingUi();
  }, () => {
    // The picker opening/closing changes the dialog's height.
    if (settingsModal.open) syncWindowToDialog(settingsModal);
  });
  element.querySelector(".settings-toggle").appendChild(createIconElement("settings", { width: 16, height: 16 }));
  element.querySelector(".start-button").appendChild(createIconElement("play", { width: 16, height: 16 }));
  element.querySelector(".pause-button").appendChild(createIconElement("pause", { width: 16, height: 16 }));
  element.querySelector(".reset-button").appendChild(createIconElement("square", { width: 16, height: 16 }));
  element.querySelector(".restart-button").appendChild(createIconElement("rotate-ccw-clock", { width: 16, height: 16 }));
  element.addEventListener("dragstart", (event) => {
    if (event.target.closest("button, input, dialog")) {
      event.preventDefault();
      return;
    }
    draggedTimer = timer;
    element.classList.add("is-dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(timer.id));
  });
  // Saves on dragend rather than drop: drop only fires when released over a
  // card, but the live dragover swaps have already reordered `timers` by then.
  element.addEventListener("dragend", () => {
    element.classList.remove("is-dragging");
    draggedTimer = null;
    saveTimerIds();
    renderTimerManageList();
  });
  element.addEventListener("dragover", (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (!draggedTimer || draggedTimer === timer || reorderLocked) return;
    const fromIndex = timers.indexOf(draggedTimer);
    const toIndex = timers.indexOf(timer);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

    // Only swap once the cursor crosses partway into this card in the direction
    // of travel, so hovering near the boundary doesn't flip-flop the order.
    // Using less than the full midpoint (30%) makes the swap trigger sooner.
    const rect = element.getBoundingClientRect();
    const movingDown = fromIndex < toIndex;
    const triggerY = movingDown ? rect.top + rect.height * 0.3 : rect.top + rect.height * 0.7;
    if (movingDown && event.clientY < triggerY) return;
    if (!movingDown && event.clientY > triggerY) return;

    // Lock further swaps until the shift animation settles - mid-animation
    // rects are still moving, which otherwise causes the order to flicker.
    reorderLocked = true;
    setTimeout(() => { reorderLocked = false; }, 200);

    animateTimerListReorder(() => {
      timers.splice(fromIndex, 1);
      timers.splice(toIndex, 0, draggedTimer);
      const draggedElement = getTimerElement(draggedTimer);
      const referenceElement = movingDown ? element.nextSibling : element;
      timerList.insertBefore(draggedElement, referenceElement);
    });
  });
  element.addEventListener("drop", (event) => event.preventDefault());
  element.querySelector(".settings-toggle").addEventListener("click", () => {
    resetDraftFromTimer();
    openDialog(settingsModal);
  });
  element.querySelector(".modal-close").addEventListener("click", () => {
    cancelShortcutRecording();
    resetDraftFromTimer();
    settingsModal.close();
    if (timer.isDraft) {
      localStorage.removeItem(`meso-watch-timer-${timer.id}-name`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-shortcut`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-duration`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-icon`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-volume`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-type`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-repeat-count`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-repeat-unlimited`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-auto-restart`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-restart-delay`);
      removeTimerProgressStyle(timer.id);
      removeTimerColor(timer.id);
      if (timer.id === nextTimerId - 1) setNextTimerId(nextTimerId - 1);
      element.parentElement?.remove();
    }
  });
  element.querySelector(".modal-save").addEventListener("click", () => {
    cancelShortcutRecording();
    const durationChanged = draft.totalMs !== timer.totalMs;
    const previousTotalMs = timer.totalMs;
    timer.name = draft.name;
    timer.totalMs = draft.totalMs;
    timer.shortcut = draft.shortcut;
    timer.icon = draft.icon;
    timer.volume = draft.volume;
    timer.alarmType = draft.alarmType;
    timer.alarmRepeatCount = draft.alarmRepeatCount;
    timer.alarmRepeatUnlimited = draft.alarmRepeatUnlimited;
    timer.autoRestart = draft.autoRestart;
    timer.restartDelay = draft.restartDelay;
    timer.progressStyle = draft.progressStyle;
    timer.color = draft.color;
    localStorage.setItem(`meso-watch-timer-${timer.id}-name`, timer.name);
    localStorage.setItem(`meso-watch-timer-${timer.id}-icon`, timer.icon);
    localStorage.setItem(`meso-watch-timer-${timer.id}-volume`, String(timer.volume));
    localStorage.setItem(`meso-watch-timer-${timer.id}-alarm-type`, timer.alarmType);
    localStorage.setItem(`meso-watch-timer-${timer.id}-alarm-repeat-count`, String(timer.alarmRepeatCount));
    localStorage.setItem(`meso-watch-timer-${timer.id}-alarm-repeat-unlimited`, String(timer.alarmRepeatUnlimited));
    localStorage.setItem(`meso-watch-timer-${timer.id}-auto-restart`, String(timer.autoRestart));
    localStorage.setItem(`meso-watch-timer-${timer.id}-restart-delay`, String(timer.restartDelay));
    saveTimerProgressStyle(timer);
    saveTimerColor(timer);
    element.querySelector(".timer-label").textContent = timer.name;
    applyTimerIcon(element, timer.icon);
    applyTimerColor(element, timer.color);
    if (durationChanged) adjustTimerDuration(timer, previousTotalMs);
    if (timer.isDraft) {
      timer.isDraft = false;
      timers.push(timer);
      const draftHost = element.parentElement;
      timerList.appendChild(element);
      draftHost?.remove();
      saveTimerIds();
      addTimerToOtherPresetsDisabled(timer);
      renderTimerManageList();
      syncWindowToOpenDialogs();
    }
    saveDuration(timer);
    saveShortcuts();
    updateTimerElement(timer);
    if (!timer.isDraft) renderTimerManageList();
    settingsModal.close();
  });
  settingsModal.addEventListener("cancel", (event) => {
    if (currentSettingsPage !== "main") {
      event.preventDefault();
      navigateSettings("main");
      return;
    }
    cancelShortcutRecording();
    resetDraftFromTimer();
    if (timer.isDraft) {
      event.preventDefault();
      settingsModal.close();
      localStorage.removeItem(`meso-watch-timer-${timer.id}-name`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-shortcut`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-duration`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-icon`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-volume`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-type`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-repeat-count`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-repeat-unlimited`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-auto-restart`);
      localStorage.removeItem(`meso-watch-timer-${timer.id}-restart-delay`);
      removeTimerProgressStyle(timer.id);
      removeTimerColor(timer.id);
      if (timer.id === nextTimerId - 1) setNextTimerId(nextTimerId - 1);
      element.parentElement?.remove();
    }
  });
  settingsModal.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || recordingDraft !== null) return;
    const target = event.target;
    if (target.tagName === "BUTTON" || target.tagName === "SELECT") return;
    event.preventDefault();
    // Commit whatever's still in the focused field before saving - typing
    // Enter doesn't itself fire "change" the way blurring the field would.
    if (target.matches(".duration-input, .name-input")) target.dispatchEvent(new Event("change"));
    if (currentSettingsPage !== "main") navigateSettings("main");
    else element.querySelector(".modal-save").click();
  });
  element.querySelector(".name-input").addEventListener("change", (event) => {
    draft.name = event.target.value.trim() || defaultTimerName(timer);
    event.target.value = draft.name;
  });
  // Which page of the settings modal is showing (see SETTINGS_SUBPAGES).
  // Sub-page edits only touch the draft, so leaving a sub-page keeps them
  // until the main page's 저장/취소.
  let currentSettingsPage = "main";
  function showSettingsPage(page) {
    // A sound previewed on the alarm page stops once you leave it.
    if (page !== "alarm") stopAlarmPreview();
    currentSettingsPage = page;
    alarmTypeSelect.close();
    timerIconSelect.close();
    progressStyleSelect.close();
    timerColorSetting.close();
    element.querySelectorAll(".settings-page").forEach((settingsPage) => {
      settingsPage.hidden = settingsPage.dataset.page !== page;
    });
    if (page === "main") updateSettingsPreviews();
  }
  // showSettingsPage plus what a user-driven page change needs: refit the
  // window to the new page's height and move focus onto the new page.
  function navigateSettings(page) {
    const fromPage = currentSettingsPage;
    showSettingsPage(page);
    syncWindowToDialog(settingsModal);
    const focusTarget = page === "main"
      ? element.querySelector(`.settings-nav-row[data-target-page="${fromPage}"]`)
      : element.querySelector(`.settings-page[data-page="${page}"] .settings-back`);
    focusTarget?.focus();
  }
  const previewIcon = (name) => createIconElement(name, { width: 14, height: 14 });
  const previewText = (text) => document.createTextNode(text);
  function updateSettingsPreviews() {
    const preview = (page) => element.querySelector(`.settings-nav-preview[data-preview="${page}"]`);
    // The restart delay applies to manual restarts too, so it's shown
    // whether or not auto-restart is on.
    const timeParts = [formatDurationPreview(draft.totalMs)];
    if (draft.autoRestart) timeParts.push("자동 재시작");
    if (draft.restartDelay) timeParts.push(`지연 ${draft.restartDelay}초`);
    preview("time").replaceChildren(previewText(timeParts.join(" · ")));
    const alarmType = getAlarmTypes().find((item) => item.id === draft.alarmType) ?? ALARM_TYPES[0];
    const repeatText = draft.alarmRepeatUnlimited ? "무제한" : `${draft.alarmRepeatCount}회`;
    preview("alarm").replaceChildren(
      ...(alarmType.icon ? [previewIcon(alarmType.icon)] : []),
      // The sound's name (possibly a long uploaded file name) is the part
      // that shrinks with "…"; volume/repeat always stay visible.
      Object.assign(document.createElement("span"), { className: "settings-nav-preview-text", textContent: alarmType.label }),
      previewText(` · ${draft.volume}% · ${repeatText}`),
    );
    const progressStyle = PROGRESS_STYLES.find((item) => item.id === draft.progressStyle) ?? PROGRESS_STYLES[0];
    const timerIconSrc = timerIconHref(draft.icon);
    const timerIcon = timerIconSrc ? Object.assign(document.createElement("img"), { src: timerIconSrc, alt: "" }) : null;
    const colorDot = Object.assign(document.createElement("span"), { className: "settings-nav-color" });
    colorDot.style.setProperty("--swatch", draft.color);
    preview("appearance").replaceChildren(
      previewIcon(progressStyle.icon),
      previewText(`${progressStyle.label} · `),
      colorDot,
      // No background image: the preview just ends at the color.
      ...(timerIcon ? [previewText(" · "), timerIcon] : []),
    );
  }
  element.querySelectorAll(".settings-nav-row").forEach((row) => {
    row.appendChild(createIconElement("chevron-down", { width: 16, height: 16 }));
    row.addEventListener("click", () => navigateSettings(row.dataset.targetPage));
  });
  element.querySelectorAll(".settings-back").forEach((button) => button.appendChild(createIconElement("chevron-down", { width: 16, height: 16 })));
  element.querySelectorAll(".settings-back, .settings-back-confirm").forEach((button) => button.addEventListener("click", () => navigateSettings("main")));
  // Each picker column is a drum: the current value in an input (click to
  // type) with faded neighbours above/below. Wheel or clicking a neighbour
  // steps it with a short slide; dragging moves the track with the pointer
  // and snaps to the nearest row on release. Values wrap (59 -> 00).
  const durationWheels = DURATION_UNITS.map((unitInfo) => {
    const wheel = element.querySelector(`.duration-wheel[data-unit="${unitInfo.unit}"]`);
    return { ...unitInfo, wheel, track: wheel.querySelector(".duration-wheel-track"), input: wheel.querySelector(".duration-input") };
  });
  const wrapDurationValue = (value, max) => ((value % (max + 1)) + max + 1) % (max + 1);
  const padDurationValue = (value) => String(value).padStart(2, "0");
  function setDurationWheel({ wheel, input, max }, value) {
    input.value = padDurationValue(value);
    wheel.querySelectorAll("[data-offset]").forEach((row) => {
      row.textContent = padDurationValue(wrapDurationValue(value + Number(row.dataset.offset), max));
    });
  }
  function setDurationWheels(ms) {
    durationWheels.forEach((unitInfo) => setDurationWheel(unitInfo, unitInfo.fromMs(ms)));
  }
  // Rebuilds draft.totalMs from the columns (at most 23:59:59.99). A zero total
  // isn't a usable timer, so it's bumped to 1 second.
  function commitDurationWheels() {
    const [hours, minutes, seconds, centiseconds] = durationWheels.map(({ input, max }) => Math.min(max, Math.max(0, Number(input.value) || 0)));
    const totalMs = hours * 3600000 + minutes * 60000 + seconds * 1000 + centiseconds * 10;
    draft.totalMs = totalMs || 1000;
    setDurationWheels(draft.totalMs);
  }
  function stepDurationWheel(unitInfo, delta) {
    setDurationWheel(unitInfo, wrapDurationValue((Number(unitInfo.input.value) || 0) + delta, unitInfo.max));
    commitDurationWheels();
  }
  // Positive offset shifts the track down (shows smaller values). settle
  // animates from the current offset back to rest instead of jumping.
  function setTrackOffset(track, offsetPx, { settle = false } = {}) {
    track.classList.toggle("is-settling", settle);
    track.style.transform = offsetPx ? `translateY(${offsetPx}px)` : "";
  }
  // Steps by delta, then slides the new rows in from where the old ones
  // were, so the jump reads as the drum rolling.
  function rollDurationWheel(unitInfo, delta) {
    const rowHeight = unitInfo.input.offsetHeight;
    stepDurationWheel(unitInfo, delta);
    setTrackOffset(unitInfo.track, Math.sign(delta) * rowHeight);
    void unitInfo.track.offsetHeight; // commit the offset before animating it away
    setTrackOffset(unitInfo.track, 0, { settle: true });
  }
  // How far (px) the pointer must move before a press counts as a drag
  // rather than a click on the input / a neighbour.
  const DURATION_DRAG_THRESHOLD_PX = 3;
  durationWheels.forEach((unitInfo) => {
    const { wheel, track, input, max } = unitInfo;
    input.addEventListener("input", () => {
      input.value = input.value.replace(/\D/g, "").slice(-2);
      if (Number(input.value) > max) input.value = String(max);
    });
    input.addEventListener("change", commitDurationWheels);
    input.addEventListener("focus", () => input.select());
    // Scrolling down rolls the drum toward larger numbers, the way the next
    // (larger) row sits below the current one.
    wheel.addEventListener("wheel", (event) => {
      event.preventDefault();
      rollDurationWheel(unitInfo, event.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    wheel.querySelectorAll(".duration-wheel-step").forEach((step) => step.addEventListener("click", () => {
      rollDurationWheel(unitInfo, Number(step.dataset.offset));
    }));
    // The track follows the pointer; each time it passes half a row the
    // value steps and the offset is re-based, so the rows appear to scroll
    // continuously. Dragging up brings the larger (lower) rows into place.
    let drag = null;
    let suppressClick = false;
    wheel.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      drag = { startY: event.clientY, steps: 0, moved: false, rowHeight: input.offsetHeight };
      suppressClick = false;
    });
    wheel.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const distance = drag.startY - event.clientY;
      if (!drag.moved) {
        if (Math.abs(distance) < DURATION_DRAG_THRESHOLD_PX) return;
        drag.moved = true;
        wheel.setPointerCapture(event.pointerId);
        input.blur();
      }
      const steps = Math.round(distance / drag.rowHeight);
      if (steps !== drag.steps) {
        stepDurationWheel(unitInfo, steps - drag.steps);
        drag.steps = steps;
      }
      setTrackOffset(track, -(distance - steps * drag.rowHeight));
    });
    const endDrag = () => {
      if (!drag) return;
      if (drag.moved) {
        suppressClick = true;
        setTrackOffset(track, 0, { settle: true });
      }
      drag = null;
    };
    wheel.addEventListener("pointerup", endDrag);
    wheel.addEventListener("pointercancel", endDrag);
    // A real drag shouldn't also count as a click on whatever it ended over.
    wheel.addEventListener("click", (event) => {
      if (!suppressClick) return;
      event.stopPropagation();
      event.preventDefault();
      suppressClick = false;
    }, true);
  });
  element.querySelectorAll(".duration-preset").forEach((button) => button.addEventListener("click", () => {
    const ms = Number(button.dataset.ms);
    draft.totalMs = ms;
    setDurationWheels(ms);
  }));
  element.querySelector(".shortcut-button").addEventListener("click", () => {
    recordingDraft = draft;
    recordingElement = element;
    const shortcutButton = element.querySelector(".shortcut-button");
    shortcutButton.classList.add("is-setting-shortcut");
    shortcutButton.value = "원하는 키를 입력하세요 (Esc: 제거)";
  });
  element.querySelector(".start-button").addEventListener("click", () => (timer.isFinished ? restartTimer(timer) : startTimer(timer)));
  element.querySelector(".pause-button").addEventListener("click", () => (timer.isFinished || timer.restartHandle ? resetTimer(timer) : stopTimer(timer)));
  element.querySelector(".reset-button").addEventListener("click", () => resetTimer(timer));
  element.querySelector(".restart-button").addEventListener("click", () => restartTimer(timer));
  // A new timer's settings open straight away without going through the
  // settings-toggle click, so fill the setting controls in up front too.
  resetDraftFromTimer();
  target.appendChild(element);
  updateTimerElement(timer);
}

function renderAllTimers() {
  timerList.replaceChildren();
  // Every timer gets a card - including disabled ones - so each one always
  // has a live element and settings dialog to edit from the timer
  // management dialog; updateTimerVisibility hides the disabled ones.
  timers.forEach((timer) => renderTimer(timer));
  updateTimerVisibility();
}

function updateTimerVisibility() {
  timers.forEach((timer) => {
    const element = getTimerElement(timer);
    if (element) element.classList.toggle("timer-disabled", !isTimerEnabled(timer.id));
  });
}

// Builds the timer management dialog's row list in the timers' current
// order - drag to reorder, checkbox to enable/disable, pen to edit (opens
// that timer's own settings dialog), trash to delete.
let draggedManageTimerId = null;
let manageReorderLocked = false;
// Must match the row count .timer-manage-list's max-height is sized for in
// index.css (10 * row height + 9 gaps).
const TIMER_MANAGE_VISIBLE_ROWS = 10;
function renderTimerManageList() {
  timerManageList.replaceChildren();
  timers.forEach((timer) => {
    const row = document.createElement("div");
    row.className = "timer-manage-row";
    row.draggable = true;
    row.dataset.timerId = timer.id;
    row.innerHTML = `
      <label class="toggle-switch timer-manage-enable">
        <input type="checkbox"${isTimerEnabled(timer.id) ? " checked" : ""} aria-label="${escapeHtml(timer.name)} 활성화" />
        <span class="toggle-track"><span class="toggle-thumb"></span></span>
      </label>
      <span class="timer-manage-name">${escapeHtml(timer.name)}</span>
      <button class="timer-action timer-manage-edit" type="button" aria-label="${escapeHtml(timer.name)} 수정"></button>
      <button class="timer-action timer-manage-delete" type="button" aria-label="${escapeHtml(timer.name)} 삭제"></button>
    `;
    row.querySelector(".timer-manage-edit").appendChild(createIconElement("pen", { width: 14, height: 14 }));
    row.querySelector(".timer-manage-delete").appendChild(createIconElement("trash", { width: 14, height: 14 }));
    row.querySelector("input[type=checkbox]").addEventListener("change", (event) => {
      setTimerEnabled(timer, event.target.checked);
      updateTimerVisibility();
    });
    // Reuses the card's own gear button rather than opening the dialog
    // directly, so this goes through the same resetDraftFromTimer() call
    // that button's click handler makes (that closure isn't reachable from
    // here) and the draft shown is never stale.
    row.querySelector(".timer-manage-edit").addEventListener("click", () => {
      getTimerElement(timer)?.querySelector(".settings-toggle")?.click();
    });
    row.querySelector(".timer-manage-delete").addEventListener("click", () => confirmDeleteTimer(timer));
    row.addEventListener("dragstart", (event) => {
      if (event.target.closest("button, input")) {
        event.preventDefault();
        return;
      }
      draggedManageTimerId = timer.id;
      row.classList.add("is-dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(timer.id));
    });
    // Saves on dragend for the same reason as the main list's cards.
    row.addEventListener("dragend", () => {
      row.classList.remove("is-dragging");
      draggedManageTimerId = null;
      saveTimerIds();
      renderAllTimers();
    });
    // Swaps live as the dragged row crosses into this one (see the main
    // timer list's own dragover handler above, which this mirrors) rather
    // than waiting for drop, so the list animates into place as you drag.
    row.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (draggedManageTimerId === null || draggedManageTimerId === timer.id || manageReorderLocked) return;
      const fromIndex = timers.findIndex((item) => item.id === draggedManageTimerId);
      const toIndex = timers.findIndex((item) => item.id === timer.id);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

      const rect = row.getBoundingClientRect();
      const movingDown = fromIndex < toIndex;
      const triggerY = movingDown ? rect.top + rect.height * 0.3 : rect.top + rect.height * 0.7;
      if (movingDown && event.clientY < triggerY) return;
      if (!movingDown && event.clientY > triggerY) return;

      manageReorderLocked = true;
      setTimeout(() => { manageReorderLocked = false; }, 200);

      animateListReorder(timerManageList, ".timer-manage-row", () => {
        const [moved] = timers.splice(fromIndex, 1);
        timers.splice(toIndex, 0, moved);
        const draggedRow = timerManageList.querySelector(`[data-timer-id="${draggedManageTimerId}"]`);
        const referenceRow = movingDown ? row.nextSibling : row;
        timerManageList.insertBefore(draggedRow, referenceRow);
      });
    });
    row.addEventListener("drop", (event) => event.preventDefault());
    timerManageList.appendChild(row);
  });
  // Rows are a fixed height (see .timer-manage-row/-list in index.css), so
  // whether the list actually scrolls is just a row-count check - no need to
  // measure scrollHeight (which would read 0 before the dialog is shown).
  timerManageList.classList.toggle("has-scroll", timers.length > TIMER_MANAGE_VISIBLE_ROWS);
}

const presetButtons = Array.from({ length: TIMER_PRESET_COUNT }, (_, index) => {
  const button = document.createElement("button");
  button.className = "timer-preset-button";
  button.type = "button";
  button.textContent = `프리셋 ${index + 1}`;
  button.addEventListener("click", () => {
    if (index !== activePresetIndex) applyPreset(index);
  });
  timerPresetBar.appendChild(button);
  return button;
});

function updatePresetButtons() {
  presetButtons.forEach((button, index) => {
    const active = index === activePresetIndex;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

updatePresetButtons();

timerManageButton.addEventListener("click", () => {
  renderTimerManageList();
  openDialog(timerManageDialog);
});
timerManageCloseButton.addEventListener("click", () => timerManageDialog.close());
timerManageAddButton.addEventListener("click", () => openAddTimerDraft());

function tickTimer(timer) {
  const remainingMs = Math.max(0, timer.endTimestamp - Date.now());
  timer.remainingMs = remainingMs;
  timer.remainingSeconds = Math.floor(remainingMs / 1000);
  if (remainingMs <= 0) {
    stopTimer(timer);
    timer.remainingSeconds = 0;
    timer.remainingMs = 0;
    timer.isFinished = true;
    updateTimerElement(timer);
    // The alarm (sound + blink) runs on its own repeat-count schedule
    // regardless of auto-restart - it's a separate notification, not
    // something the countdown needs to wait on before starting over.
    // Sound, bounce and blink all fire from the same beep.
    notifyDone(timer, () => volume, () => {
      bounceTimerCard(timer);
      blinkTimerCard(timer);
    }, alarmRepeatMax(timer), () => {
      // Once the alarm has fully run its course, return the card to a
      // stopped state showing the original duration instead of sitting at
      // 00:00 indefinitely. If auto-restart already kicked the countdown
      // back off below, isFinished is already false, so this is a no-op.
      // A delayed restart still waiting to fire counts the same way -
      // resetting here would cancel it.
      if (timer.remainingAlarmCount <= 0 && timer.isFinished && !timer.restartHandle) resetTimer(timer);
      else updateTimerElement(timer);
    });
    if (timer.autoRestart) scheduleRestart(timer);
    return;
  }
  updateTimerElement(timer);
}

// Restarting - manual or auto - first holds at 00:00 for the timer's
// restart delay (the gauge refills over it, see updateTimerElement), then
// starts the countdown over.
function scheduleRestart(timer) {
  cancelPendingRestart(timer);
  if (timer.restartDelay <= 0) {
    beginRestartedCountdown(timer);
    return;
  }
  timer.remainingMs = 0;
  timer.remainingSeconds = 0;
  updateTimerElement(timer);
  // Flush the current gauge as the transition's starting point before
  // flipping it to full, or the refill would just snap.
  void getTimerElement(timer)?.offsetWidth;
  timer.restartHandle = setTimeout(() => {
    timer.restartHandle = null;
    beginRestartedCountdown(timer);
  }, timer.restartDelay * 1000);
  updateTimerElement(timer);
}

function beginRestartedCountdown(timer) {
  timer.remainingMs = timer.totalMs;
  timer.remainingSeconds = Math.floor(timer.totalMs / 1000);
  startTimer(timer);
}

// Any manual reset/restart/removal during the delay takes over from the
// pending restart.
function cancelPendingRestart(timer) {
  clearTimeout(timer.restartHandle);
  timer.restartHandle = null;
}

// A separate setInterval(10ms) per running timer forces the CPU out of idle
// power states ~100x/sec per timer (Windows flags this as high "power
// usage", and it multiplies with every extra timer running at once). One
// shared requestAnimationFrame loop ticks every running timer per paint
// instead: it matches the display's own refresh rate rather than an
// arbitrary fixed rate, is scheduled by the browser's own efficient timer
// rather than a raw OS timer, and - unlike setInterval - is automatically
// throttled or paused while the window is minimized or fully occluded
// (expiry while minimized is handled by scheduleExpiryWatchdog below).
const runningTimers = new Set();
let tickLoopHandle = null;

// rAF still fires at full display refresh rate (needed for its automatic
// hidden/occluded throttling), but a countdown display doesn't need actual
// DOM work done that often - skip most frames and only really tick at this
// rate. remainingMs is always computed fresh from Date.now() in tickTimer,
// so skipped frames don't cost any accuracy, only update frequency.
const TICK_INTERVAL_MS = 50;
let lastTickTime = 0;

function runTickLoop(now) {
  if (now - lastTickTime >= TICK_INTERVAL_MS) {
    lastTickTime = now;
    runningTimers.forEach((timer) => tickTimer(timer));
  }
  tickLoopHandle = runningTimers.size > 0 ? requestAnimationFrame(runTickLoop) : null;
}

// rAF doesn't fire at all while the window is minimized, so on its own the
// tick loop would freeze and a timer would never finish (no alarm) until the
// window is restored. A single setTimeout aimed at the earliest end time
// covers that: it wakes the CPU only once per expiry rather than per frame,
// and while visible it's harmless since the rAF loop usually gets there first.
let expiryWatchdogHandle = null;

function scheduleExpiryWatchdog() {
  clearTimeout(expiryWatchdogHandle);
  expiryWatchdogHandle = null;
  if (runningTimers.size === 0) return;
  let earliestEnd = Infinity;
  runningTimers.forEach((timer) => { earliestEnd = Math.min(earliestEnd, timer.endTimestamp); });
  expiryWatchdogHandle = setTimeout(() => {
    expiryWatchdogHandle = null;
    runningTimers.forEach((timer) => tickTimer(timer));
    scheduleExpiryWatchdog();
  }, Math.max(0, earliestEnd - Date.now()));
}

function startTimer(timer) {
  if (timer.timerId || timer.remainingMs <= 0) return;
  timer.isFinished = false;
  timer.endTimestamp = Date.now() + timer.remainingMs;
  timer.timerId = true;
  runningTimers.add(timer);
  if (tickLoopHandle === null) tickLoopHandle = requestAnimationFrame(runTickLoop);
  scheduleExpiryWatchdog();
  updateTimerElement(timer);
}

function stopTimer(timer) {
  runningTimers.delete(timer);
  timer.timerId = null;
  scheduleExpiryWatchdog();
  updateTimerElement(timer);
}

function resetTimer(timer) {
  cancelPendingRestart(timer);
  stopAlarm(timer);
  stopTimer(timer);
  timer.remainingMs = timer.totalMs;
  timer.remainingSeconds = Math.floor(timer.totalMs / 1000);
  timer.isFinished = false;
  updateTimerElement(timer);
}

// Editing the duration of a timer that's mid-countdown (or paused partway
// through) shouldn't throw away its progress - shift the remaining time by
// however much the total just changed by, so elapsed time stays the same.
function adjustTimerDuration(timer, previousTotalMs) {
  // Nothing in-progress to preserve for a timer that hasn't started counting
  // down this duration yet, or that already finished - reset to the new length.
  if (timer.isFinished || timer.remainingMs >= previousTotalMs) {
    resetTimer(timer);
    return;
  }
  const newRemainingMs = Math.max(0, timer.remainingMs + (timer.totalMs - previousTotalMs));
  timer.remainingMs = newRemainingMs;
  timer.remainingSeconds = Math.floor(newRemainingMs / 1000);
  if (timer.timerId) {
    // Still running - retarget the end time so the existing 10ms tick loop
    // picks up the rescaled remaining time.
    timer.endTimestamp = Date.now() + newRemainingMs;
    scheduleExpiryWatchdog();
  }
  updateTimerElement(timer);
}

function restartTimer(timer) {
  cancelPendingRestart(timer);
  stopAlarm(timer);
  stopTimer(timer);
  timer.isFinished = false;
  scheduleRestart(timer);
}

function removeTimer(timer) {
  cancelPendingRestart(timer);
  stopAlarm(timer);
  stopTimer(timer);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-name`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-shortcut`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-duration`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-icon`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-volume`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-type`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-repeat-count`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-alarm-repeat-unlimited`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-auto-restart`);
  localStorage.removeItem(`meso-watch-timer-${timer.id}-restart-delay`);
  removeTimerProgressStyle(timer.id);
  removeTimerColor(timer.id);
  timers = timers.filter((item) => item !== timer);
  timer.element = null;
  renderAllTimers();
  renderTimerManageList();
  saveTimerIds();
  saveShortcuts();
  syncWindowToOpenDialogs();
}

function confirmDeleteTimer(timer) {
  confirmMessage.textContent = `"${timer.name}" 타이머를 삭제할까요?`;
  pendingDeleteTimer = timer;
  openDialog(confirmDialog);
}

// Shortcuts are ignored while any dialog is open, so pressing a timer's key
// while editing doesn't restart it behind the dialog.
function isEditingSettings() {
  return document.querySelector("dialog[open]") !== null;
}

function restartTimerById(timerId) {
  if (isEditingSettings()) return;
  const timer = timers.find((item) => item.id === timerId);
  if (timer?.enabled) restartTimer(timer);
}

function cancelShortcutRecording() {
  if (recordingDraft === null) return;
  const shortcutButton = recordingElement.querySelector(".shortcut-button");
  shortcutButton.classList.remove("is-setting-shortcut");
  shortcutButton.blur();
  shortcutButton.value = formatShortcut(recordingDraft.shortcut);
  recordingDraft = null;
  recordingElement = null;
}

// Korean keyboards' right Alt/Ctrl double as IME toggles (한/영, 한자).
// Chromium reports pressing them with the toggle's own key name, even though
// the user physically pressed Alt/Ctrl. Raw Input (used to actually trigger
// shortcuts in the desktop app) reads the real hardware key and reports an ordinary
// Alt/Ctrl press instead, so recording has to correct for the mismatch here
// or the shortcut can never match. The web build has no Raw Input trigger
// path - both recording and triggering see the same browser-level value
// there, so it's left alone.
const IME_MODIFIER_OVERRIDE = {
  hangulmode: { key: "alt", code: "AltLeft" },
  hanjamode: { key: "control", code: "ControlLeft" },
};

// Shortcuts match on the physical key alone - any modifier (Ctrl/Shift/Alt)
// held at the same time is ignored, both when recording and when triggering,
// so a timer bound to "A" still restarts even if Ctrl happens to be held.
window.addEventListener("keydown", (event) => {
  if (recordingDraft !== null) {
    event.preventDefault();
    const shortcutButton = recordingElement.querySelector(".shortcut-button");
    const lowerKey = event.key.toLowerCase();
    const code = window.desktopAPI ? (NORMALIZE_MODIFIER_CODE[event.code] || event.code) : event.code;
    const imeOverride = window.desktopAPI ? IME_MODIFIER_OVERRIDE[lowerKey] : null;
    recordingDraft.shortcut = event.key === "Escape"
      ? null
      : imeOverride || { key: lowerKey, code };
    shortcutButton.classList.remove("is-setting-shortcut");
    shortcutButton.blur();
    shortcutButton.value = formatShortcut(recordingDraft.shortcut);
    recordingDraft = null;
    recordingElement = null;
    return;
  }

  if (window.desktopAPI || event.repeat || isEditingSettings()) return;
  timers.forEach((timer) => {
    const shortcut = timer.shortcut;
    if (!shortcut || !timer.enabled) return;
    if (event.key.toLowerCase() === shortcut.key) restartTimer(timer);
  });
});

function openAddTimerDraft() {
  const timer = createTimer();
  timer.isDraft = true;
  const draftHost = document.createElement("div");
  draftHost.className = "draft-host";
  document.body.appendChild(draftHost);
  renderTimer(timer, draftHost);
  openDialog(draftHost.querySelector(".settings-modal"));
}

// Uploaded alarm sounds / images must be loaded before timers read their
// saved alarm type / icon, or a timer set to one would fall back to the default.
await Promise.all([loadCustomSounds(), loadCustomImages()]);
const initialTimerIds = loadTimerIds();
if (initialTimerIds.length > 0) {
  timers = initialTimerIds.map((id, index) => buildTimer(id, loadDuration(id) ?? 60000, index));
} else {
  timers = seedDefaultTimersIfNeeded();
  saveTimerIds();
}
orderTimersByActivePreset();
renderAllTimers();
saveShortcuts();
syncWindowToContent();

window.desktopAPI?.onGlobalRestart(restartTimerById);
