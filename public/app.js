// Column Definitions (Classic µTorrent default layout: #, Name, Size, Status bar, Down, Up, ETA, Peers)
const COLUMNS_DEF = {
  queuePos: { label: "#", width: "4%", minPx: 36, weight: 0, align: "center", defaultVisible: true },
  name: { label: "Name", width: "26%", minPx: 170, weight: 6, align: "left", defaultVisible: true },
  size: { label: "Size", width: "8%", minPx: 70, weight: 0.3, align: "right", defaultVisible: true },
  remaining: { label: "Remaining", width: "9%", minPx: 82, weight: 0.3, align: "right", defaultVisible: false },
  status: { label: "Status", width: "18%", minPx: 114, weight: 1.8, align: "center", defaultVisible: true },
  priority: { label: "Priority", width: "7%", minPx: 68, weight: 0, align: "center", defaultVisible: true },
  progress: { label: "Progress", width: "13%", minPx: 92, weight: 0.6, align: "left", defaultVisible: false },
  downloadSpeed: { label: "Down Speed", width: "9%", minPx: 92, weight: 0.2, align: "right", defaultVisible: true },
  uploadSpeed: { label: "Up Speed", width: "9%", minPx: 82, weight: 0.2, align: "right", defaultVisible: true },
  eta: { label: "ETA", width: "8%", minPx: 66, weight: 0.2, align: "right", defaultVisible: true },
  numPeers: { label: "Peers", width: "7%", minPx: 58, weight: 0.1, align: "right", defaultVisible: true },
  ratio: { label: "Ratio", width: "6%", minPx: 54, weight: 0, align: "right", defaultVisible: false },
  limits: { label: "Limits", width: "11%", minPx: 92, weight: 0.3, align: "center", defaultVisible: false },
  availability: { label: "Avail.", width: "6%", minPx: 58, weight: 0, align: "center", defaultVisible: false },
  tag: { label: "Tag", width: "8%", minPx: 70, weight: 0.2, align: "left", defaultVisible: false },
  addedAt: { label: "Added", width: "11%", minPx: 96, weight: 0.2, align: "right", defaultVisible: false },
  completedAt: { label: "Completed", width: "11%", minPx: 96, weight: 0.2, align: "right", defaultVisible: false },
  tracker: { label: "Tracker", width: "12%", minPx: 105, weight: 0.8, align: "left", defaultVisible: false }
};

function getDefaultColumnsConfig() {
  return Object.keys(COLUMNS_DEF).map((id) => ({
    id,
    visible: COLUMNS_DEF[id].defaultVisible
  }));
}

function normalizeColumnsConfig(rawCols) {
  const result = [];
  const seen = new Set();
  if (Array.isArray(rawCols)) {
    for (const item of rawCols) {
      if (item && typeof item.id === "string" && COLUMNS_DEF[item.id] && !seen.has(item.id)) {
        seen.add(item.id);
        result.push({ id: item.id, visible: item.id === "name" ? true : Boolean(item.visible) });
      }
    }
  }
  for (const id of Object.keys(COLUMNS_DEF)) {
    if (!seen.has(id)) {
      result.push({ id, visible: COLUMNS_DEF[id].defaultVisible });
    }
  }
  return result;
}

// State
let torrents = [];
let selectedHash = null;
let selectedHashes = new Set();
let anchorHash = null;
let activeFilter = "all";
let activeTag = "";
let searchQuery = "";
let activeTab = "general";
let sortKey = "name";
let sortDir = "asc";
const MAX_SPEED_HISTORY = 90;
const speedHistory = [];
const NIC_CHART_COLORS = ["#f59e0b", "#a78bfa", "#ec4899", "#14b8a6"];
const DEFAULT_SIDEBAR_WIDTH = 190;
const DEFAULT_DETAILS_HEIGHT = 220;
const systemThemeMedia = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
let uiPrefs = loadLocalUiPrefs();
let serverSettings = { showAddDialog: true, downloadDir: "" };
let pendingAddSource = null;
let pendingAddQueue = [];
let pendingAddTotal = 0;
let tagModalHashes = [];
let pendingDeleteHashes = [];
let limitsModalHashes = [];
let effectiveLimits = {
  maxDownloadSpeed: -1,
  maxUploadSpeed: -1,
  activeDownloadLimit: -1,
  activeUploadLimit: -1,
  schedulerActive: false
};
let draftColumnsConfig = [];

function resolveEffectiveTheme(themePref) {
  if (!themePref || themePref === "system") {
    return systemThemeMedia?.matches ? "dark" : "light";
  }
  if (["dark", "midnight", "light"].includes(themePref)) {
    return themePref;
  }
  return systemThemeMedia?.matches ? "dark" : "light";
}

function clampSidebarWidth(width) {
  const num = Number(width);
  const base = Number.isFinite(num) ? Math.round(num) : DEFAULT_SIDEBAR_WIDTH;
  const maxAllowed = Math.max(260, Math.min(520, Math.floor((window.innerWidth || 1200) * 0.45)));
  return Math.max(145, Math.min(maxAllowed, base));
}

function clampDetailsHeight(height) {
  const num = Number(height);
  const base = Number.isFinite(num) ? Math.round(num) : DEFAULT_DETAILS_HEIGHT;
  const contentArea = document.querySelector(".content-area");
  const containerH = contentArea ? contentArea.clientHeight : Math.max(400, (window.innerHeight || 760) - 90);
  const maxAllowed = containerH > 0 ? Math.max(160, containerH - 145) : 700;
  return Math.max(120, Math.min(maxAllowed, base));
}

function updateThemeHintText(themePref) {
  const hintEl = document.getElementById("ui-theme-resolved-hint");
  if (!hintEl) return;
  const effectivePref = themePref !== undefined
    ? themePref
    : (document.getElementById("ui-theme")?.value || uiPrefs.theme || "system");
  if (!effectivePref || effectivePref === "system") {
    const resolvedLabel = systemThemeMedia?.matches ? "Dark" : "Light";
    hintEl.textContent = `Following OS appearance (currently ${resolvedLabel})`;
  } else {
    hintEl.textContent = "";
  }
}

function loadLocalUiPrefs() {
  const defaults = {
    theme: "system",
    themeCustomized: false,
    uiLayoutVersion: 3,
    density: "comfortable",
    speedUnit: "bytes",
    showSidebar: true,
    showDetailsPanel: true,
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    detailsHeight: DEFAULT_DETAILS_HEIGHT,
    columns: getDefaultColumnsConfig()
  };
  try {
    const raw = localStorage.getItem("microtorrent_ui_prefs");
    if (raw) {
      const parsed = JSON.parse(raw);
      const migrated = { ...defaults, ...parsed };
      if (parsed.themeCustomized !== true) {
        migrated.theme = !parsed.theme || parsed.theme === "dark" ? "system" : parsed.theme;
        migrated.themeCustomized = Boolean(parsed.theme && parsed.theme !== "dark");
      }
      const cols = parsed.uiLayoutVersion >= 3 ? normalizeColumnsConfig(parsed.columns) : getDefaultColumnsConfig();
      migrated.uiLayoutVersion = 3;
      return { ...migrated, columns: cols };
    }
  } catch {}
  return defaults;
}

function applyUiPrefs(prefs = {}) {
  uiPrefs = {
    ...uiPrefs,
    ...prefs,
    columns: normalizeColumnsConfig(prefs.columns || uiPrefs.columns)
  };
  try {
    localStorage.setItem("microtorrent_ui_prefs", JSON.stringify(uiPrefs));
  } catch {}

  const themePref = uiPrefs.theme || "system";
  document.documentElement.setAttribute("data-theme", resolveEffectiveTheme(themePref));
  document.documentElement.setAttribute("data-theme-pref", themePref);
  document.documentElement.setAttribute("data-density", uiPrefs.density || "comfortable");

  const showSidebar = uiPrefs.showSidebar !== false;
  const showDetails = uiPrefs.showDetailsPanel !== false;
  const sidebar = document.getElementById("sidebar");
  const sidebarResizerEl = document.getElementById("sidebar-resizer");
  const detailsPanel = document.getElementById("details-panel");
  const detailsResizerEl = document.getElementById("details-resizer");
  const sidebarToggleBtn = document.getElementById("btn-toggle-sidebar");
  const detailsToggleBtn = document.getElementById("btn-toggle-details");

  if (sidebar) {
    sidebar.style.display = showSidebar ? "flex" : "none";
    sidebar.style.width = `${clampSidebarWidth(uiPrefs.sidebarWidth)}px`;
  }
  if (sidebarResizerEl) {
    sidebarResizerEl.style.display = showSidebar ? "block" : "none";
  }
  if (detailsPanel) {
    detailsPanel.style.display = showDetails ? "flex" : "none";
    detailsPanel.style.height = `${clampDetailsHeight(uiPrefs.detailsHeight)}px`;
  }
  if (detailsResizerEl) {
    detailsResizerEl.style.display = showDetails ? "block" : "none";
  }
  if (sidebarToggleBtn) {
    sidebarToggleBtn.classList.toggle("active", showSidebar);
    sidebarToggleBtn.setAttribute("aria-pressed", String(showSidebar));
  }
  if (detailsToggleBtn) {
    detailsToggleBtn.classList.toggle("active", showDetails);
    detailsToggleBtn.setAttribute("aria-pressed", String(showDetails));
  }
  const menuCheckSidebarEl = document.getElementById("menu-check-sidebar");
  const menuCheckDetailsEl = document.getElementById("menu-check-details");
  if (menuCheckSidebarEl) menuCheckSidebarEl.textContent = showSidebar ? "\u2713" : "";
  if (menuCheckDetailsEl) menuCheckDetailsEl.textContent = showDetails ? "\u2713" : "";

  const modalOpen = document.getElementById("modal-settings")?.classList.contains("active");
  const selectVal = document.getElementById("ui-theme")?.value;
  updateThemeHintText(modalOpen && selectVal ? selectVal : themePref);

  if (showDetails && activeTab === "speed") {
    requestAnimationFrame(() => renderSpeedChart());
  }
  if (showDetails && activeTab === "general" && typeof torrents !== "undefined") {
    const primary = torrents.find((t) => t.infoHash === selectedHash) || getSelectedTorrentsList()[0] || null;
    requestAnimationFrame(() => drawInfoPieceBars(primary));
  }
}

// Elements
const torrentTable = document.getElementById("torrent-table");
const torrentTableHead = document.getElementById("torrent-table-head");
const torrentList = document.getElementById("torrent-list");
const columnMenu = document.getElementById("column-menu");
const emptyState = document.getElementById("empty-state");
const searchInput = document.getElementById("search-input");
const btnResume = document.getElementById("btn-resume");
const btnPause = document.getElementById("btn-pause");
const btnStop = document.getElementById("btn-stop");
const btnRecheck = document.getElementById("btn-recheck");
const btnDelete = document.getElementById("btn-delete");
const btnQueueUp = document.getElementById("btn-queue-up");
const btnQueueDown = document.getElementById("btn-queue-down");
const toolbarTorrentPriority = document.getElementById("toolbar-torrent-priority");
const btnSequential = document.getElementById("btn-sequential");
const btnOpenFolder = document.getElementById("btn-open-folder");
const btnOpenDownloads = document.getElementById("btn-open-downloads");
const btnPauseAll = document.getElementById("btn-pause-all");
const btnStopAll = document.getElementById("btn-stop-all");
const btnResumeAll = document.getElementById("btn-resume-all");
const btnToggleSidebar = document.getElementById("btn-toggle-sidebar");
const btnToggleDetails = document.getElementById("btn-toggle-details");
const sidebarResizer = document.getElementById("sidebar-resizer");
const detailsResizer = document.getElementById("details-resizer");
const fileInput = document.getElementById("file-input");
const statusMessage = document.getElementById("status-message");
const statusSelectionCount = document.getElementById("status-selection-count");
const statusSchedulerPill = document.getElementById("status-scheduler-pill");
const statusSchedulerBadge = document.getElementById("status-scheduler-badge");
const statusCompletePill = document.getElementById("status-complete-pill");
const statusCompleteBadge = document.getElementById("status-complete-badge");
const statusSleepPill = document.getElementById("status-sleep-pill");
const statusSleepBadge = document.getElementById("status-sleep-badge");
const completionBanner = document.getElementById("completion-banner");
const completionBannerMsg = document.getElementById("completion-banner-msg");
const btnPowerNow = document.getElementById("btn-power-now");
const btnPowerCancel = document.getElementById("btn-power-cancel");

// Modals
const modalMagnet = document.getElementById("modal-magnet");
const magnetInput = document.getElementById("magnet-input");
const modalDelete = document.getElementById("modal-delete");
const deleteTorrentName = document.getElementById("delete-torrent-name");
const deleteFilesCheckbox = document.getElementById("delete-files-checkbox");
const contextMenu = document.getElementById("context-menu");

// Details
const detailName = document.getElementById("detail-name");
const detailStatus = document.getElementById("detail-status");
const detailAvailability = document.getElementById("detail-availability");
const detailTag = document.getElementById("detail-tag");
const detailHash = document.getElementById("detail-hash");
const btnCopyMagnet = document.getElementById("btn-copy-magnet");
const detailPath = document.getElementById("detail-path");
const detailSize = document.getElementById("detail-size");
const detailDownloaded = document.getElementById("detail-downloaded");
const detailUploaded = document.getElementById("detail-uploaded");
const detailRatio = document.getElementById("detail-ratio");
const detailEta = document.getElementById("detail-eta");
const detailAdded = document.getElementById("detail-added");
const detailCompleted = document.getElementById("detail-completed");
const detailLimits = document.getElementById("detail-limits");
const btnEditDetailLimits = document.getElementById("btn-edit-detail-limits");
const infoDownloadedCanvas = document.getElementById("info-downloaded-canvas");
const infoDownloadedPct = document.getElementById("info-downloaded-pct");
const infoAvailabilityCanvas = document.getElementById("info-availability-canvas");
const infoAvailabilityVal = document.getElementById("info-availability-val");
const filesCount = document.getElementById("files-count");
const filesTableHead = document.getElementById("files-table-head");
const filesList = document.getElementById("files-list");
const peersCount = document.getElementById("peers-count");
const peersTableHead = document.getElementById("peers-table-head");
const peersList = document.getElementById("peers-list");
const peersLanInfo = document.getElementById("peers-lan-info");
const manualPeerInput = document.getElementById("manual-peer-input");
const btnAddPeer = document.getElementById("btn-add-peer");
let lastNetworkSnapshot = null;
const piecesSummary = document.getElementById("pieces-summary");
const pieceMapGrid = document.getElementById("piece-map-grid");
const btnTogglePieceMap = document.getElementById("btn-toggle-piece-map");
let pieceMapExpanded = false;
const speedChartCanvas = document.getElementById("speed-chart");
const speedLegendEl = document.getElementById("speed-legend");
const trackersCount = document.getElementById("trackers-count");
const trackersTableHead = document.getElementById("trackers-table-head");
const trackersList = document.getElementById("trackers-list");

const detailsSortState = {
  files: { key: "", dir: "asc" },
  peers: { key: "downloadSpeed", dir: "desc" },
  trackers: { key: "", dir: "asc" }
};
const sidebarTagsSection = document.getElementById("sidebar-tags-section");
const sidebarTagsList = document.getElementById("sidebar-tags-list");

// Formatters
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || bytesPerSec <= 0) {
    return uiPrefs.speedUnit === "bits" ? "0.0 Kbps" : "0.0 KB/s";
  }
  if (uiPrefs.speedUnit === "bits") {
    const bits = bytesPerSec * 8;
    if (bits >= 1_000_000_000) return `${(bits / 1_000_000_000).toFixed(2)} Gbps`;
    if (bits >= 1_000_000) return `${(bits / 1_000_000).toFixed(2)} Mbps`;
    return `${(bits / 1000).toFixed(1)} Kbps`;
  }
  return `${formatBytes(bytesPerSec)}/s`;
}

function formatEta(seconds) {
  if (seconds === null || seconds === undefined || !isFinite(seconds)) return "\u221E";
  if (seconds <= 0) return "Done";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatStatusLabel(t) {
  const pctText = `${Number(t.progress ?? 0).toFixed(1)}%`;
  if (t.status === "checking") {
    return t.verifyProgress > 0 ? `Checking ${t.verifyProgress}%` : "Checking";
  }
  if (t.status === "downloading") {
    return `Downloading ${pctText}`;
  }
  if (t.status === "seeding") {
    return "Seeding";
  }
  if (t.status === "queued") {
    return t.progress > 0 ? `Queued ${pctText}` : "Queued 0.0%";
  }
  if (t.status === "paused") {
    return t.progress > 0 ? `Paused ${pctText}` : "Paused";
  }
  if (t.status === "stopped") {
    return t.progress > 0 ? `Stopped ${pctText}` : "Stopped";
  }
  if (t.status === "connecting") {
    return "Connecting...";
  }
  return t.status || "Unknown";
}

function formatTimestamp(ms) {
  if (!ms) return "-";
  try {
    return new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "-";
  }
}

function getHealthInfo(t) {
  const avail = typeof t.availability === "number" ? t.availability : 0;
  if (t.status === "seeding" || t.progress >= 100 || avail >= 1) {
    return { label: `${avail.toFixed(2)} (Healthy)`, cls: "health-good" };
  }
  if (avail > 0) {
    return { label: `${avail.toFixed(2)} (Partial)`, cls: "health-warn" };
  }
  if (t.status === "paused" || t.status === "stopped" || t.status === "queued") {
    return { label: "-", cls: "" };
  }
  return { label: "0.00 (Stalled)", cls: "health-bad" };
}

function updateSchedulerIndicator(active) {
  if (!statusSchedulerPill || !statusSchedulerBadge) return;
  if (!serverSettings?.scheduler?.enabled) {
    statusSchedulerPill.style.display = "none";
    return;
  }
  statusSchedulerPill.style.display = "inline-flex";
  statusSchedulerBadge.textContent = active ? "Alt Limit" : "Normal";
  statusSchedulerBadge.style.color = active ? "var(--accent-yellow)" : "var(--accent-green)";
}

const ON_COMPLETE_SHORT_LABELS = {
  "pause-seeding": "Stop All",
  exit: "Exit",
  lock: "Lock",
  sleep: "Sleep",
  hibernate: "Hibernate",
  restart: "Restart",
  shutdown: "Shutdown"
};

function updateOnCompleteIndicator(action) {
  if (!statusCompletePill || !statusCompleteBadge) return;
  if (!action || action === "none") {
    statusCompletePill.style.display = "none";
    return;
  }
  statusCompletePill.style.display = "inline-flex";
  statusCompleteBadge.textContent = ON_COMPLETE_SHORT_LABELS[action] || action;
  statusCompleteBadge.style.color = ["shutdown", "restart", "hibernate", "sleep"].includes(action)
    ? "var(--accent-yellow)"
    : "var(--accent-blue)";
}

function updatePreventSleepIndicator(mode, prevented) {
  if (!statusSleepPill || !statusSleepBadge) return;
  const resolvedMode = mode || "downloading";
  if (resolvedMode === "off") {
    statusSleepPill.style.display = "none";
    return;
  }
  statusSleepPill.style.display = "inline-flex";
  const isActive = Boolean(prevented);
  statusSleepBadge.textContent = isActive ? "Active" : "Idle";
  statusSleepBadge.style.color = isActive ? "var(--accent-green)" : "var(--text-secondary)";
  const modeDesc =
    resolvedMode === "always"
      ? "Always while running"
      : resolvedMode === "active"
        ? "While downloading or seeding"
        : "While downloading";
  statusSleepPill.title = `Prevent System Sleep (${modeDesc}) — ${isActive ? "Currently keeping system awake" : "Standby ready"}`;
}

function renderPowerCountdownBanner(pending) {
  if (!completionBanner || !completionBannerMsg) return;
  if (!pending || !pending.action) {
    completionBanner.style.display = "none";
    return;
  }
  completionBanner.style.display = "flex";
  const label = pending.label || pending.action;
  const secs = Math.max(0, Number(pending.remainingSeconds ?? 0));
  completionBannerMsg.textContent = `All downloads completed — ${label} in ${secs}s`;
}

function flashStatus(msg) {
  if (!statusMessage) return;
  statusMessage.textContent = msg;
  clearTimeout(flashStatus._timer);
  flashStatus._timer = setTimeout(() => {
    statusMessage.textContent = "Ready";
  }, 2500);
}

let loggingEnabled = false;
let loggingLevel = "INFO";
let loggingFile = "";
let devLogs = [];
const btnTabLogs = document.getElementById("btn-tab-logs");
const logsCountEl = document.getElementById("logs-count");
const logsListEl = document.getElementById("logs-list");
const logsCaptureToggle = document.getElementById("logs-capture-toggle");
const logsMinLevelSelect = document.getElementById("logs-min-level");
const logsLevelFilter = document.getElementById("logs-level-filter");
const logsFileHint = document.getElementById("logs-file-hint");
const btnClearLogs = document.getElementById("btn-clear-logs");
const statusLogsPill = document.getElementById("status-logs-pill");
const logsStatusBadge = document.getElementById("logs-status-badge");

function syncLogsControls() {
  if (btnTabLogs) btnTabLogs.style.display = "inline-block";
  if (logsCaptureToggle) logsCaptureToggle.checked = loggingEnabled;
  if (logsMinLevelSelect) logsMinLevelSelect.value = loggingLevel;
  if (logsStatusBadge) {
    logsStatusBadge.textContent = loggingEnabled ? loggingLevel : "Off";
    logsStatusBadge.style.color = loggingEnabled
      ? (loggingLevel === "ERROR" ? "var(--accent-red)" : loggingLevel === "WARN" ? "var(--accent-yellow)" : "var(--accent-green)")
      : "var(--text-muted)";
  }
  if (logsFileHint) {
    logsFileHint.textContent = loggingEnabled
      ? (loggingFile ? `Writing ${loggingLevel}+ to ${loggingFile}` : `Capturing ${loggingLevel}+ events`)
      : "Logging is currently off.";
  }
}

function applyLoggingState(state = {}) {
  if (typeof state.loggingEnabled === "boolean") {
    loggingEnabled = state.loggingEnabled;
  } else if (typeof state.enabled === "boolean") {
    loggingEnabled = state.enabled;
  } else if (typeof state.devMode === "boolean") {
    loggingEnabled = state.devMode;
  }
  if (typeof state.loggingLevel === "string" && state.loggingLevel) {
    loggingLevel = state.loggingLevel;
  } else if (typeof state.level === "string" && state.level) {
    loggingLevel = state.level;
  }
  if (typeof state.logFile === "string") {
    loggingFile = state.logFile;
  }
  syncLogsControls();
}

function setDevLogsState(stateOrEnabled, entries = []) {
  if (stateOrEnabled && typeof stateOrEnabled === "object") {
    applyLoggingState(stateOrEnabled);
  } else {
    applyLoggingState({ loggingEnabled: Boolean(stateOrEnabled) });
  }
  if (Array.isArray(entries)) {
    devLogs = entries.slice(-500);
  }
  renderLogsTab(true);
}

function appendDevLogs(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const lastId = devLogs.length > 0 ? devLogs[devLogs.length - 1].id : 0;
  let added = false;
  for (const e of entries) {
    if (e && e.id > lastId) {
      devLogs.push(e);
      added = true;
    }
  }
  if (devLogs.length > 500) {
    devLogs.splice(0, devLogs.length - 500);
  }
  if (added) renderLogsTab(false);
}

function renderLogsTab(forceScrollBottom = false) {
  if (logsCountEl) logsCountEl.textContent = devLogs.length;
  syncLogsControls();
  if (!logsListEl) return;

  const filterLevel = logsLevelFilter ? logsLevelFilter.value : "ALL";
  const nearBottom =
    forceScrollBottom ||
    logsListEl.scrollHeight - logsListEl.scrollTop - logsListEl.clientHeight < 28;

  const visible = filterLevel === "ALL" ? devLogs : devLogs.filter((e) => e.level === filterLevel);
  if (visible.length === 0) {
    const emptyMsg = loggingEnabled
      ? `No ${filterLevel === "ALL" ? "" : `${filterLevel} `}log entries recorded yet.`
      : "Application logging is turned off. Check Capture Logs above (or enable it in Settings) to record events.";
    logsListEl.innerHTML = `<div class="settings-hint">${escapeHtml(emptyMsg)}</div>`;
    return;
  }

  logsListEl.innerHTML = visible
    .map((e) => {
      const time = e.ts ? e.ts.slice(11, 23) : "";
      return `<div class="log-row"><span class="log-ts">[${escapeHtml(time)}]</span> <span class="log-level-${escapeHtml(e.level)}">[${escapeHtml(e.level)}]</span> <span class="log-scope">[${escapeHtml(e.scope)}]</span> ${escapeHtml(e.message)}</div>`;
    })
    .join("");

  if (nearBottom) {
    logsListEl.scrollTop = logsListEl.scrollHeight;
  }
}

async function updateLoggingConfig({ enabled, level }) {
  try {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ loggingEnabled: enabled, loggingLevel: level })
    });
    if (res.ok) {
      serverSettings = await res.json();
      applyLoggingState(serverSettings);
      await fetchInitialLogs();
      flashStatus(enabled ? `Logging enabled (${loggingLevel})` : "Logging disabled");
    }
  } catch (e) {
    flashStatus(`Failed to update logging: ${e.message}`);
  }
}

async function fetchInitialLogs() {
  try {
    const res = await fetch("/api/logs");
    if (res.ok) {
      const data = await res.json();
      setDevLogsState(data, data.logs || []);
    }
  } catch {}
}

if (logsCaptureToggle) {
  logsCaptureToggle.addEventListener("change", () => {
    const nextLevel = logsMinLevelSelect ? logsMinLevelSelect.value : loggingLevel;
    updateLoggingConfig({ enabled: logsCaptureToggle.checked, level: nextLevel });
  });
}
if (logsMinLevelSelect) {
  logsMinLevelSelect.addEventListener("change", () => {
    const enabled = logsCaptureToggle ? logsCaptureToggle.checked : loggingEnabled;
    updateLoggingConfig({ enabled, level: logsMinLevelSelect.value });
  });
}
if (logsLevelFilter) {
  logsLevelFilter.addEventListener("change", () => renderLogsTab(true));
}
if (btnClearLogs) {
  btnClearLogs.addEventListener("click", async () => {
    await fetch("/api/logs", { method: "DELETE" }).catch(() => {});
    devLogs = [];
    renderLogsTab(true);
  });
}

// WebSocket Connection
function setupWebSocket() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${protocol}//${window.location.host}`);

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "logs-init") {
        setDevLogsState(data, data.logs || []);
        if (data.updateState) applyUpdateState(data.updateState);
        if (data.limits) applyGlobalLimitsState(data.limits);
        if (typeof data.preventSleep === "string" || typeof data.sleepPrevented === "boolean") {
          updatePreventSleepIndicator(data.preventSleep || serverSettings?.preventSleep || "downloading", data.sleepPrevented);
        }
        if (Number(data.pendingPromptCount) > 0) {
          claimPendingTorrentPrompts();
        }
      } else if (data.type === "pending-prompts") {
        claimPendingTorrentPrompts();
      } else if (data.type === "update") {
        torrents = data.torrents;
        if (data.limits) {
          applyGlobalLimitsState(data.limits);
        }
        if (typeof data.schedulerActive === "boolean") {
          updateSchedulerIndicator(data.schedulerActive);
        }
        if (typeof data.onCompleteAction === "string") {
          updateOnCompleteIndicator(data.onCompleteAction);
        }
        if (typeof data.preventSleep === "string" || typeof data.sleepPrevented === "boolean") {
          updatePreventSleepIndicator(data.preventSleep || serverSettings?.preventSleep || "downloading", data.sleepPrevented);
        }
        if ("pendingPowerAction" in data) {
          renderPowerCountdownBanner(data.pendingPowerAction);
        }
        if (data.updateState) {
          applyUpdateState(data.updateState);
        }
        if (data.loggingState) {
          applyLoggingState(data.loggingState);
          renderLogsTab(false);
        }
        if (Array.isArray(data.newLogs)) {
          appendDevLogs(data.newLogs);
        }
        render();
        if (data.network) {
          renderNetworkSidebar(data.network);
        }
        recordSpeedSample(torrents, data.network);
      }
    } catch (e) {
      console.error("WS Parse Error", e);
    }
  };

  ws.onclose = () => {
    setTimeout(setupWebSocket, 2000);
  };
}

function renderNetworkSidebar(network) {
  lastNetworkSnapshot = network || null;
  updatePeersLanHint();
  const modeBadge = document.getElementById("network-mode-badge");
  const container = document.getElementById("sidebar-interfaces");
  if (!modeBadge || !container || !network) return;

  if (network.multiNetworkActive) {
    modeBadge.textContent = `Multi-NIC (${network.activeCount})`;
    modeBadge.style.color = "var(--accent-green)";
  } else if (network.multiNetworkEnabled) {
    modeBadge.textContent = "Multi (1 NIC)";
    modeBadge.style.color = "var(--accent-yellow)";
  } else {
    modeBadge.textContent = "Default";
    modeBadge.style.color = "var(--accent-green)";
  }

  const list = (network.interfaces || []).filter(
    (i) => i.activeInPool || i.activeConnections > 0 || i.totalDownloaded > 0
  );
  const html = list
    .map((nic) => {
      const statusHtml = nic.unreachable
        ? `<span style="color: var(--accent-yellow);">Unreachable (retrying)</span>`
        : `<span>&#x2193; ${formatSpeed(nic.downloadSpeed)} &bull; ${nic.activeConnections} conn</span>`;
      return `
      <div class="sidebar-nic-item" title="${escapeHtml(nic.name)} (${escapeHtml(nic.ipv4 || nic.ipv6 || "")})">
        <strong>${escapeHtml(nic.name)} (${escapeHtml(nic.kind)})</strong>
        ${statusHtml}
      </div>
    `;
    })
    .join("");
  if (container.dataset.lastHtml !== html) {
    container.dataset.lastHtml = html;
    container.innerHTML = html;
  }
}

async function fetchNetwork() {
  try {
    const res = await fetch("/api/network/interfaces");
    if (res.ok) {
      renderNetworkSidebar(await res.json());
    }
  } catch (e) {
    console.error("Network Fetch Error", e);
  }
}

let initialSettingsReady = null;
let isClaimingPendingPrompts = false;

async function fetchInitialSettings() {
  const run = (async () => {
    try {
      const res = await fetch("/api/settings");
      if (res.ok) {
        const data = await res.json();
        serverSettings = data;
        if (data.ui) applyUiPrefs(data.ui);
        applyGlobalLimitsState({
          maxDownloadSpeed: data.maxDownloadSpeed ?? -1,
          maxUploadSpeed: data.maxUploadSpeed ?? -1,
          activeDownloadLimit: data.schedulerActive ? (data.scheduler?.altDownloadSpeed ?? -1) : (data.maxDownloadSpeed ?? -1),
          activeUploadLimit: data.schedulerActive ? (data.scheduler?.altUploadSpeed ?? -1) : (data.maxUploadSpeed ?? -1),
          schedulerActive: Boolean(data.schedulerActive)
        });
        updateSchedulerIndicator(Boolean(data.schedulerActive));
        updateOnCompleteIndicator(data.onCompleteAction || "none");
        updatePreventSleepIndicator(data.preventSleep || "downloading", Boolean(data.sleepPrevented));
        renderTableHeader();
      }
    } catch {}
  })();
  initialSettingsReady = run;
  return run;
}

// Fetch Initial List
async function fetchTorrents() {
  try {
    const res = await fetch("/api/torrents");
    torrents = await res.json();
    render();
  } catch (e) {
    console.error("Fetch Error", e);
  }
}

function syncSidebarHighlights() {
  document.querySelectorAll("#sidebar-categories li").forEach((li) => {
    li.classList.toggle("active", !activeTag && li.dataset.filter === activeFilter);
  });
  document.querySelectorAll("#sidebar-tags-list li").forEach((li) => {
    li.classList.toggle("active", Boolean(activeTag) && li.dataset.tag === activeTag);
  });
}

// Filter & Sort Torrents
function getFilteredTorrents() {
  const filtered = torrents.filter((t) => {
    if (searchQuery && !t.name.toLowerCase().includes(searchQuery.toLowerCase())) {
      return false;
    }
    if (activeTag) return (t.tag || "") === activeTag;
    if (activeFilter === "downloading") return t.status === "downloading";
    if (activeFilter === "checking") return t.status === "checking";
    if (activeFilter === "queued") return t.status === "queued";
    if (activeFilter === "seeding") return t.status === "seeding";
    if (activeFilter === "completed") return t.progress >= 100;
    if (activeFilter === "paused") return t.status === "paused";
    if (activeFilter === "stopped") return t.status === "stopped";
    if (activeFilter === "active") return t.downloadSpeed > 0 || t.uploadSpeed > 0 || t.status === "checking";
    return true;
  });

  const dir = sortDir === "asc" ? 1 : -1;
  const torrentPrioRank = { high: 3, normal: 2, low: 1 };
  return filtered.sort((a, b) => {
    if (sortKey === "priority") {
      return ((torrentPrioRank[a.priority] || 2) - (torrentPrioRank[b.priority] || 2)) * dir;
    }
    if (sortKey === "name" || sortKey === "status" || sortKey === "tag" || sortKey === "tracker") {
      const ka = sortKey === "tracker" ? a.primaryTracker : a[sortKey];
      const kb = sortKey === "tracker" ? b.primaryTracker : b[sortKey];
      return String(ka || "").localeCompare(String(kb || "")) * dir;
    }
    const key = sortKey === "queuePos" ? "queuePosition" : sortKey;
    const defVal = sortKey === "eta" || sortKey === "queuePos" ? Infinity : 0;
    const va = a[key] ?? defVal;
    const vb = b[key] ?? defVal;
    return (va - vb) * dir;
  });
}

function getVisibleColumns() {
  return normalizeColumnsConfig(uiPrefs.columns).filter((c) => c.visible && COLUMNS_DEF[c.id]);
}

function syncTableColumnLayout() {
  if (!torrentTableHead || !torrentTable) return;
  const cols = getVisibleColumns();
  if (cols.length === 0) return;
  const container = torrentTable.closest(".table-container");
  const containerWidth = container ? Math.floor(container.clientWidth) : 0;
  const thList = Array.from(torrentTableHead.querySelectorAll("th[data-col]"));
  if (thList.length !== cols.length) return;

  if (containerWidth <= 0) {
    cols.forEach((c, idx) => {
      thList[idx].style.width = COLUMNS_DEF[c.id].width;
    });
    return;
  }

  const compactScale = containerWidth < 760 ? 0.85 : 1;
  const mins = cols.map((c) => Math.max(32, Math.round((COLUMNS_DEF[c.id].minPx || 72) * compactScale)));
  const totalMin = mins.reduce((a, b) => a + b, 0);

  if (containerWidth >= totalMin) {
    const extra = containerWidth - totalMin;
    const weights = cols.map((c) => Math.max(0, COLUMNS_DEF[c.id].weight || 0));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let used = 0;
    const widths = mins.map((minW, idx) => {
      if (idx === mins.length - 1) {
        return Math.max(minW, containerWidth - used);
      }
      const share = totalWeight > 0 ? Math.floor((extra * weights[idx]) / totalWeight) : Math.floor(extra / mins.length);
      const w = minW + share;
      used += w;
      return w;
    });
    torrentTable.style.width = "100%";
    torrentTable.style.minWidth = "0px";
    thList.forEach((th, idx) => {
      th.style.width = `${widths[idx]}px`;
    });
  } else {
    torrentTable.style.width = `${totalMin}px`;
    torrentTable.style.minWidth = `${totalMin}px`;
    thList.forEach((th, idx) => {
      th.style.width = `${mins[idx]}px`;
    });
  }
}

function renderTableHeader() {
  if (!torrentTableHead) return;
  const cols = getVisibleColumns();
  const sig = cols.map((c) => c.id).join(",");
  if (torrentTableHead.dataset.colSig !== sig) {
    torrentTableHead.dataset.colSig = sig;
    torrentTableHead.innerHTML = `<tr>${cols
      .map((c) => {
        const def = COLUMNS_DEF[c.id];
        const alignClass = def.align ? ` align-${def.align}` : "";
        return `<th class="sortable col-${c.id}${alignClass}" data-sort="${c.id}" data-col="${c.id}">${escapeHtml(def.label)} <span class="sort-arrow"></span></th>`;
      })
      .join("")}</tr>`;
  }
  syncTableColumnLayout();
  updateSortIndicators();
}

function updateSortIndicators() {
  document.querySelectorAll("#torrent-table th.sortable").forEach((th) => {
    const arrow = th.querySelector(".sort-arrow");
    if (!arrow) return;
    if (th.dataset.sort === sortKey) {
      arrow.textContent = sortDir === "asc" ? "\u25B2" : "\u25BC";
    } else {
      arrow.textContent = "";
    }
  });
}

function renderTorrentCell(t, colId) {
  const def = COLUMNS_DEF[colId] || {};
  const alignClass = def.align ? ` align-${def.align}` : "";
  const cls = `col-${colId}${alignClass}`;
  switch (colId) {
    case "name": {
      const tagBadge = t.tag ? `<span class="tag-chip">${escapeHtml(t.tag)}</span>` : "";
      return `<td class="${cls}" title="${escapeHtml(t.name)}"><div class="cell-name-wrap"><span class="torrent-name-text">${escapeHtml(t.name)}</span>${tagBadge}</div></td>`;
    }
    case "size":
      return `<td class="${cls}">${formatBytes(t.size)}</td>`;
    case "remaining":
      return `<td class="${cls}">${formatBytes(t.remaining)}</td>`;
    case "progress": {
      const pausedClass = t.status === "paused" || t.status === "stopped" || t.status === "queued" ? "paused" : "";
      const barPct = t.status === "checking" && t.verifyProgress > 0 ? t.verifyProgress : t.progress;
      return `<td class="${cls}">
        <div class="progress-bar-container">
          <div class="progress-track">
            <div class="progress-fill ${pausedClass}" style="width: ${barPct}%"></div>
          </div>
          <span class="progress-text">${t.progress}%</span>
        </div>
      </td>`;
    }
    case "status": {
      const statusText = formatStatusLabel(t);
      const fillPct = t.status === "checking" && t.verifyProgress > 0
        ? t.verifyProgress
        : t.status === "seeding"
          ? 100
          : Math.max(0, Math.min(100, Number(t.progress ?? 0)));
      return `<td class="${cls} cell-status-bar">
        <div class="ut-status-bar status-${t.status}">
          <div class="ut-status-fill" style="width: ${fillPct}%"></div>
          <span class="ut-status-label">${escapeHtml(statusText)}</span>
        </div>
      </td>`;
    }
    case "priority": {
      const prio = ["high", "low"].includes(t.priority) ? t.priority : "normal";
      const label = prio.charAt(0).toUpperCase() + prio.slice(1);
      return `<td class="${cls}"><span class="prio-badge prio-${prio}">${label}</span></td>`;
    }
    case "downloadSpeed":
      return `<td class="${cls}">${formatSpeed(t.downloadSpeed)}</td>`;
    case "uploadSpeed":
      return `<td class="${cls}">${formatSpeed(t.uploadSpeed)}</td>`;
    case "numPeers":
      return `<td class="${cls}">${t.numPeers}</td>`;
    case "eta": {
      const etaText =
        t.status === "checking"
          ? "..."
          : t.status === "queued"
            ? "Queued"
            : t.progress >= 100
              ? "Done"
              : t.status === "stopped"
                ? "Stopped"
                : t.status === "paused"
                  ? "Paused"
                  : formatEta(t.eta);
      return `<td class="${cls}">${etaText}</td>`;
    }
    case "ratio":
      return `<td class="${cls}">${(t.ratio ?? 0).toFixed(2)}</td>`;
    case "limits": {
      const d = t.downloadLimit > 0 ? formatLimitKbps(t.downloadLimit) : "\u221E";
      const u = t.uploadLimit > 0 ? formatLimitKbps(t.uploadLimit) : "\u221E";
      return `<td class="${cls}">${d} / ${u}</td>`;
    }
    case "availability": {
      const h = getHealthInfo(t);
      const val = typeof t.availability === "number" ? t.availability.toFixed(2) : "-";
      return `<td class="${cls}">${h.cls ? `<span class="health-pill ${h.cls}">${val}</span>` : val}</td>`;
    }
    case "tag":
      return `<td class="${cls}">${t.tag ? `<span class="tag-chip">${escapeHtml(t.tag)}</span>` : "-"}</td>`;
    case "queuePos":
      return `<td class="${cls}">${t.queuePosition ? t.queuePosition : ""}</td>`;
    case "addedAt":
      return `<td class="${cls}">${escapeHtml(formatTimestamp(t.addedAt))}</td>`;
    case "completedAt":
      return `<td class="${cls}">${escapeHtml(formatTimestamp(t.completedAt))}</td>`;
    case "tracker":
      return `<td class="${cls}" title="${escapeHtml(t.primaryTracker || "")}">${escapeHtml(t.primaryTracker || "-")}</td>`;
    default:
      return `<td class="${cls}">-</td>`;
  }
}

function getSelectedTorrentsList() {
  return torrents.filter((t) => selectedHashes.has(t.infoHash));
}

// Render Table & Badges
function render() {
  const existingHashes = new Set(torrents.map((t) => t.infoHash));
  for (const h of [...selectedHashes]) {
    if (!existingHashes.has(h)) selectedHashes.delete(h);
  }
  if (selectedHash && !existingHashes.has(selectedHash)) {
    selectedHash = selectedHashes.size > 0 ? [...selectedHashes][0] : null;
  }

  renderTableHeader();
  updateCounts();
  updateGlobalSpeeds();

  if (statusSelectionCount) {
    if (selectedHashes.size > 1) {
      statusSelectionCount.style.display = "inline";
      statusSelectionCount.innerHTML = `<span class="status-separator">|</span><strong>${selectedHashes.size} selected</strong>`;
    } else {
      statusSelectionCount.style.display = "none";
      statusSelectionCount.textContent = "";
    }
  }

  const filtered = getFilteredTorrents();
  const visibleCols = getVisibleColumns();

  if (filtered.length === 0) {
    torrentList.innerHTML = "";
    emptyState.style.display = "flex";
  } else {
    emptyState.style.display = "none";
    torrentList.innerHTML = filtered
      .map((t) => {
        const isSelected = selectedHashes.has(t.infoHash) ? "selected" : "";
        return `<tr class="${isSelected}" data-hash="${t.infoHash}">${visibleCols.map((c) => renderTorrentCell(t, c.id)).join("")}</tr>`;
      })
      .join("");
  }

  // Update Toolbar Action states (supports multi-select!)
  const selectedList = getSelectedTorrentsList();
  const primary = torrents.find((t) => t.infoHash === selectedHash) || selectedList[0] || null;
  const anyResumable = selectedList.some((t) => t.status === "paused" || t.status === "stopped" || t.status === "queued");
  const anyPausable = selectedList.some((t) => t.status !== "paused" && t.status !== "stopped");
  const anyStoppable = selectedList.some((t) => t.status !== "stopped");
  const anyRecheckable = selectedList.some((t) => t.status !== "checking" && t.status !== "connecting");

  btnResume.disabled = selectedList.length === 0 || !anyResumable;
  btnPause.disabled = selectedList.length === 0 || !anyPausable;
  if (btnStop) btnStop.disabled = selectedList.length === 0 || !anyStoppable;
  btnRecheck.disabled = selectedList.length === 0 || !anyRecheckable;
  btnDelete.disabled = selectedList.length === 0;
  const canMoveQueue = selectedList.some((t) => t.status === "queued");
  if (btnQueueUp) btnQueueUp.disabled = !canMoveQueue;
  if (btnQueueDown) btnQueueDown.disabled = !canMoveQueue;
  if (toolbarTorrentPriority) {
    toolbarTorrentPriority.disabled = selectedList.length === 0;
    if (primary) {
      toolbarTorrentPriority.value = ["high", "low"].includes(primary.priority) ? primary.priority : "normal";
    } else {
      toolbarTorrentPriority.value = "normal";
    }
  }
  btnOpenFolder.disabled = !primary;

  if (selectedList.length > 0 && primary) {
    const anySeqOn = selectedList.some((t) => t.sequential);
    btnSequential.disabled = false;
    btnSequential.innerHTML = anySeqOn
      ? "&#x26A1; Sequential: <strong>ON</strong>"
      : "&#x26A1; Sequential: Off";
    btnSequential.style.color = anySeqOn ? "var(--accent-green)" : "";
  } else {
    btnSequential.disabled = true;
    btnSequential.innerHTML = "&#x26A1; Sequential: Off";
    btnSequential.style.color = "";
  }

  renderDetails(primary);
}

function updateCounts() {
  document.getElementById("count-all").textContent = torrents.length;
  const treeTorrentsCount = document.getElementById("count-torrents-tree");
  if (treeTorrentsCount) treeTorrentsCount.textContent = torrents.length;
  document.getElementById("count-downloading").textContent = torrents.filter((t) => t.status === "downloading").length;
  document.getElementById("count-checking").textContent = torrents.filter((t) => t.status === "checking").length;
  document.getElementById("count-queued").textContent = torrents.filter((t) => t.status === "queued").length;
  document.getElementById("count-seeding").textContent = torrents.filter((t) => t.status === "seeding").length;
  document.getElementById("count-completed").textContent = torrents.filter((t) => t.progress >= 100).length;
  document.getElementById("count-paused").textContent = torrents.filter((t) => t.status === "paused").length;
  const countStoppedEl = document.getElementById("count-stopped");
  if (countStoppedEl) countStoppedEl.textContent = torrents.filter((t) => t.status === "stopped").length;
  document.getElementById("count-active").textContent = torrents.filter(
    (t) => t.downloadSpeed > 0 || t.uploadSpeed > 0 || t.status === "checking"
  ).length;
  document.getElementById("status-total-torrents").textContent = `${torrents.length} torrent${torrents.length === 1 ? "" : "s"}`;

  const tagCounts = new Map();
  for (const t of torrents) {
    if (t.tag) tagCounts.set(t.tag, (tagCounts.get(t.tag) || 0) + 1);
  }
  if (activeTag && !tagCounts.has(activeTag)) {
    activeTag = "";
    syncSidebarHighlights();
  }
  const treeTagsCount = document.getElementById("count-tags-tree");
  if (treeTagsCount) treeTagsCount.textContent = tagCounts.size;
  if (sidebarTagsSection && sidebarTagsList) {
    if (tagCounts.size === 0) {
      sidebarTagsSection.style.display = "none";
      if (sidebarTagsList.dataset.lastKey) {
        sidebarTagsList.dataset.lastKey = "";
        sidebarTagsList.innerHTML = "";
      }
    } else {
      sidebarTagsSection.style.display = "block";
      const entries = [...tagCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      const tagKey = `${activeTag}|${entries.map(([k, v]) => `${k}:${v}`).join(",")}`;
      if (sidebarTagsList.dataset.lastKey !== tagKey) {
        sidebarTagsList.dataset.lastKey = tagKey;
        sidebarTagsList.innerHTML = entries
          .map(([tag, count]) => {
            const cls = activeTag === tag ? "active" : "";
            return `<li class="${cls}" data-tag="${escapeHtml(tag)}"><span class="cat-icon">&#x1F3F7;</span> ${escapeHtml(tag)} <span class="badge">${count}</span></li>`;
          })
          .join("");
      }
    }
  }
}

function formatLimitKbps(kbps) {
  const num = Number(kbps);
  if (!Number.isFinite(num) || num <= 0) return "\u221E";
  if (num >= 1024) {
    const mb = num / 1024;
    return Number.isInteger(mb) ? `${mb} MB/s` : `${mb.toFixed(1)} MB/s`;
  }
  return `${Math.round(num)} KB/s`;
}

function readLimitInputKbps(inputEl, unitEl) {
  if (!inputEl) return -1;
  const raw = String(inputEl.value || "").trim();
  if (!raw) return -1;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return -1;
  const unit = unitEl?.value || "kb";
  const mult = unit === "mb" ? 1024 : unit === "mbps" ? 125 : 1;
  return Math.max(1, Math.round(num * mult));
}

function setLimitFieldFromKbps(kbps, inputEl, unitEl, defaultUnit = "mb") {
  if (!inputEl) return;
  const num = Number(kbps);
  if (!Number.isFinite(num) || num <= 0) {
    inputEl.value = "";
    if (unitEl) unitEl.value = defaultUnit;
    return;
  }
  if (!unitEl) {
    inputEl.value = Math.round(num);
    return;
  }
  if (num >= 1024 && num % 1024 === 0) {
    inputEl.value = num / 1024;
    unitEl.value = "mb";
  } else if (num >= 125 && num % 125 === 0 && num !== 250 && num !== 500) {
    inputEl.value = num / 125;
    unitEl.value = "mbps";
  } else if (num >= 1024 && (num * 4) % 1024 === 0) {
    inputEl.value = Number((num / 1024).toFixed(2));
    unitEl.value = "mb";
  } else {
    inputEl.value = Math.round(num);
    unitEl.value = "kb";
  }
}

function applyGlobalLimitsState(limits) {
  if (!limits || typeof limits !== "object") return;
  effectiveLimits = {
    maxDownloadSpeed: Number.isFinite(Number(limits.maxDownloadSpeed)) ? Number(limits.maxDownloadSpeed) : -1,
    maxUploadSpeed: Number.isFinite(Number(limits.maxUploadSpeed)) ? Number(limits.maxUploadSpeed) : -1,
    activeDownloadLimit: Number.isFinite(Number(limits.activeDownloadLimit)) ? Number(limits.activeDownloadLimit) : -1,
    activeUploadLimit: Number.isFinite(Number(limits.activeUploadLimit)) ? Number(limits.activeUploadLimit) : -1,
    schedulerActive: Boolean(limits.schedulerActive)
  };
  updateGlobalSpeeds();
}

function updateGlobalSpeeds() {
  const downTotal = torrents.reduce((acc, t) => acc + (t.downloadSpeed || 0), 0);
  const upTotal = torrents.reduce((acc, t) => acc + (t.uploadSpeed || 0), 0);
  document.getElementById("status-total-down").textContent = formatSpeed(downTotal);
  document.getElementById("status-total-up").textContent = formatSpeed(upTotal);
  const downCapEl = document.getElementById("status-down-cap");
  const upCapEl = document.getElementById("status-up-cap");
  const dLim = effectiveLimits.activeDownloadLimit;
  const uLim = effectiveLimits.activeUploadLimit;
  if (downCapEl) {
    downCapEl.textContent = dLim > 0 ? `[Max ${formatLimitKbps(dLim)}]` : "";
  }
  if (upCapEl) {
    upCapEl.textContent = uLim > 0 ? `[Max ${formatLimitKbps(uLim)}]` : "";
  }
}

function sortDetailsRows(rows, state, getSortVal) {
  if (!state?.key) return rows;
  const dir = state.dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = getSortVal(a, state.key);
    const vb = getSortVal(b, state.key);
    if (typeof va === "number" && typeof vb === "number") {
      return (va - vb) * dir;
    }
    return String(va ?? "").localeCompare(String(vb ?? "")) * dir;
  });
}

function syncDetailsSortArrows(theadEl, state) {
  if (!theadEl) return;
  theadEl.querySelectorAll("th.sortable").forEach((th) => {
    const arrow = th.querySelector(".sort-arrow");
    if (!arrow) return;
    if (state.key && th.dataset.sort === state.key) {
      arrow.innerHTML = state.dir === "asc" ? "&#x25B2;" : "&#x25BC;";
    } else {
      arrow.innerHTML = "";
    }
  });
}

function bindDetailsTableSort(theadEl, state, defaultDescKeys) {
  if (!theadEl) return;
  syncDetailsSortArrows(theadEl, state);
  theadEl.addEventListener("click", (e) => {
    const th = e.target.closest("th.sortable");
    if (!th) return;
    const key = th.dataset.sort;
    if (!key) return;
    if (state.key === key) {
      state.dir = state.dir === "asc" ? "desc" : "asc";
    } else {
      state.key = key;
      state.dir = defaultDescKeys.includes(key) ? "desc" : "asc";
    }
    syncDetailsSortArrows(theadEl, state);
    const primary = torrents.find((t) => t.infoHash === selectedHash) || getSelectedTorrentsList()[0] || null;
    renderDetails(primary);
  });
}

bindDetailsTableSort(filesTableHead, detailsSortState.files, ["length", "pieces", "progress", "priority"]);
bindDetailsTableSort(peersTableHead, detailsSortState.peers, ["downloadSpeed", "uploadSpeed"]);
bindDetailsTableSort(trackersTableHead, detailsSortState.trackers, []);

function drawStripCanvas(canvas, values, { emptyColor, fullColor, partialColor }) {
  if (!canvas || !canvas.parentElement) return;
  const w = Math.max(80, Math.floor(canvas.parentElement.clientWidth));
  const h = Math.max(10, Math.floor(canvas.parentElement.clientHeight));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = emptyColor;
  ctx.fillRect(0, 0, w, h);

  if (!Array.isArray(values) || values.length === 0) return;

  const count = values.length;
  for (let x = 0; x < w; x += 1) {
    const startIdx = Math.floor((x / w) * count);
    const endIdx = Math.max(startIdx + 1, Math.floor(((x + 1) / w) * count));
    let hasFull = false;
    let hasPartial = false;
    for (let i = startIdx; i < endIdx && i < count; i += 1) {
      if (values[i] >= 2) {
        hasFull = true;
        break;
      }
      if (values[i] === 1) hasPartial = true;
    }
    if (hasFull) {
      ctx.fillStyle = fullColor;
      ctx.fillRect(x, 0, 1, h);
    } else if (hasPartial) {
      ctx.fillStyle = partialColor;
      ctx.fillRect(x, 0, 1, h);
    }
  }
}

function drawInfoPieceBars(t) {
  const styles = getComputedStyle(document.documentElement);
  const emptyColor = styles.getPropertyValue("--bg-primary").trim() || "#18191c";
  const fullColor = styles.getPropertyValue("--accent-green").trim() || "#2ecc71";
  const partialColor = styles.getPropertyValue("--accent-yellow").trim() || "#f1c40f";
  const availColor = styles.getPropertyValue("--accent-blue").trim() || "#3498db";

  if (!t) {
    if (infoDownloadedPct) infoDownloadedPct.textContent = "0.0 %";
    if (infoAvailabilityVal) infoAvailabilityVal.textContent = "0.000";
    drawStripCanvas(infoDownloadedCanvas, [], { emptyColor, fullColor, partialColor });
    drawStripCanvas(infoAvailabilityCanvas, [], { emptyColor, fullColor: availColor, partialColor });
    return;
  }

  const pct = Number(t.progress ?? 0);
  if (infoDownloadedPct) infoDownloadedPct.textContent = `${pct.toFixed(1)} %`;

  const availNum = typeof t.availability === "number"
    ? t.availability
    : t.status === "seeding" || pct >= 100
      ? 1
      : 0;
  if (infoAvailabilityVal) infoAvailabilityVal.textContent = availNum.toFixed(3);

  let pieceStates = Array.isArray(t.pieceMap) && t.pieceMap.length > 0 ? t.pieceMap : null;
  if (!pieceStates && pct > 0) {
    const filledSlots = Math.round((pct / 100) * 100);
    pieceStates = Array.from({ length: 100 }, (_, i) => (i < filledSlots ? 2 : 0));
  }
  drawStripCanvas(infoDownloadedCanvas, pieceStates || [], { emptyColor, fullColor, partialColor });

  // Availability bar combines local verified pieces + swarm availability fraction
  const availFraction = Math.max(0, Math.min(1, availNum));
  let availStates = [];
  if (pieceStates) {
    const availSlots = Math.round(availFraction * pieceStates.length);
    availStates = pieceStates.map((val, idx) => {
      if (val >= 2 || availNum >= 1) return 2;
      return idx < availSlots ? 1 : 0;
    });
  } else if (availFraction > 0) {
    const filledSlots = Math.round(availFraction * 100);
    availStates = Array.from({ length: 100 }, (_, i) => (i < filledSlots ? 2 : 0));
  }
  drawStripCanvas(infoAvailabilityCanvas, availStates, { emptyColor, fullColor, partialColor: availColor });
}

function renderDetails(t) {
  if (!t) {
    drawInfoPieceBars(null);
    detailName.textContent = "-";
    detailStatus.textContent = "-";
    if (detailAvailability) detailAvailability.innerHTML = "-";
    if (detailTag) detailTag.textContent = "-";
    detailHash.textContent = "-";
    btnCopyMagnet.style.display = "none";
    detailPath.textContent = "-";
    detailSize.textContent = "-";
    detailDownloaded.textContent = "-";
    detailUploaded.textContent = "-";
    detailRatio.textContent = "-";
    detailEta.textContent = "-";
    if (detailAdded) detailAdded.textContent = "-";
    if (detailCompleted) detailCompleted.textContent = "-";
    if (detailLimits) detailLimits.textContent = "-";
    if (btnEditDetailLimits) btnEditDetailLimits.style.display = "none";
    filesCount.textContent = "0";
    filesList.dataset.structKey = "";
    filesList.innerHTML = `<tr><td colspan="6" style="text-align:center; color: var(--text-muted);">No torrent selected</td></tr>`;
    renderPiecesSummaryAndMap(null);
    peersCount.textContent = "0";
    peersList.dataset.lastHtml = "";
    peersList.innerHTML = `<tr><td colspan="5" style="text-align:center; color: var(--text-muted);">No torrent selected</td></tr>`;
    if (btnAddPeer) btnAddPeer.disabled = true;
    if (manualPeerInput) manualPeerInput.disabled = true;
    trackersCount.textContent = "0";
    trackersList.dataset.lastHtml = "";
    trackersList.innerHTML = `<tr><td colspan="2" style="text-align:center; color: var(--text-muted);">No torrent selected</td></tr>`;
    return;
  }

  const files = t.files || [];
  const peers = t.peers || [];
  const trackers = t.trackers || [];
  filesCount.textContent = files.length;
  peersCount.textContent = t.numPeers ?? peers.length;
  trackersCount.textContent = trackers.length;
  if (btnAddPeer) btnAddPeer.disabled = false;
  if (manualPeerInput) manualPeerInput.disabled = false;

  if (uiPrefs.showDetailsPanel === false) return;

  if (activeTab === "general") {
    drawInfoPieceBars(t);
    detailName.textContent = t.name;
    detailStatus.textContent = formatStatusLabel(t);
    if (detailAvailability) {
      const h = getHealthInfo(t);
      detailAvailability.innerHTML = h.cls
        ? `<span class="health-pill ${h.cls}">${escapeHtml(h.label)}</span>`
        : escapeHtml(h.label);
    }
    if (detailTag) detailTag.textContent = t.tag || "-";
    detailHash.textContent = t.infoHash;
    btnCopyMagnet.style.display = t.magnetURI ? "inline-flex" : "none";
    detailPath.textContent = t.path;
    detailSize.textContent = formatBytes(t.size);
    detailDownloaded.textContent = formatBytes(t.downloaded);
    detailUploaded.textContent = formatBytes(t.uploaded);
    detailRatio.textContent = t.ratio;
    detailEta.textContent = formatEta(t.eta);
    if (detailAdded) detailAdded.textContent = formatTimestamp(t.addedAt);
    if (detailCompleted) detailCompleted.textContent = formatTimestamp(t.completedAt);
    if (detailLimits) {
      const dLabel = t.downloadLimit > 0 ? formatLimitKbps(t.downloadLimit) : "\u221E";
      const uLabel = t.uploadLimit > 0 ? formatLimitKbps(t.uploadLimit) : "\u221E";
      detailLimits.textContent = `${dLabel} / ${uLabel}`;
    }
    if (btnEditDetailLimits) btnEditDetailLimits.style.display = "inline-flex";
    return;
  }

  if (activeTab === "files") {
    renderPiecesSummaryAndMap(t);
    if (files.length === 0) {
      filesList.dataset.structKey = "";
      filesList.innerHTML = `<tr><td colspan="6" style="text-align:center; color: var(--text-muted);">Fetching file tree metadata...</td></tr>`;
      return;
    }
    const prioRank = { high: 3, normal: 2, low: 1, skip: 0 };
    const sortedFiles = sortDetailsRows(files, detailsSortState.files, (f, key) => {
      if (key === "priority") return prioRank[f.priority || (f.selected === false ? "skip" : "normal")] ?? 1;
      if (key === "name") return f.name || "";
      if (key === "length") return f.length || 0;
      if (key === "pieces") return (Number(f.verifiedPieces || 0) * 1_000_000) + Number(f.totalPieces || 0);
      if (key === "progress") return f.progress || 0;
      return "";
    });

    const structKey = `${t.infoHash}:${detailsSortState.files.key}:${detailsSortState.files.dir}:${sortedFiles.length}:${sortedFiles.map((f) => `${f.index}:${f.priority || (f.selected === false ? "skip" : "normal")}`).join(",")}`;
    const focusedOnPriority = document.activeElement?.classList?.contains("file-priority-select");
    if (filesList.dataset.structKey === structKey) {
      const fills = filesList.querySelectorAll(".progress-fill");
      const texts = filesList.querySelectorAll(".progress-text");
      const pieceCells = filesList.querySelectorAll(".file-pieces-cell");
      for (let i = 0; i < sortedFiles.length; i += 1) {
        const f = sortedFiles[i];
        const pct = `${f.progress}%`;
        if (fills[i] && fills[i].style.width !== pct) fills[i].style.width = pct;
        if (texts[i] && texts[i].textContent !== pct) texts[i].textContent = pct;
        if (pieceCells[i]) {
          const pieceState = getFilePieceRenderInfo(f);
          if (pieceCells[i].dataset.pieceKey !== pieceState.key) {
            pieceCells[i].dataset.pieceKey = pieceState.key;
            pieceCells[i].title = pieceState.tooltip;
            pieceCells[i].innerHTML = pieceState.innerHtml;
          }
        }
      }
    } else if (!focusedOnPriority) {
      filesList.dataset.structKey = structKey;
      filesList.innerHTML = sortedFiles
        .map((f) => {
          const prio = f.priority || (f.selected === false ? "skip" : "normal");
          const streamBtn = f.isMedia
            ? `<button class="btn btn-primary btn-stream-file" data-index="${f.index}" data-name="${escapeHtml(f.name)}" style="padding: 2px 8px; font-size: 11px;">&#x25B6; Stream</button>`
            : `<span style="color: var(--text-muted); font-size: 11px;">-</span>`;
          const pieceState = getFilePieceRenderInfo(f);

          return `
            <tr>
              <td style="text-align:center;">
                <select class="file-priority-select file-priority-${prio}" data-index="${f.index}" title="File download priority">
                  <option value="high"${prio === "high" ? " selected" : ""}>High</option>
                  <option value="normal"${prio === "normal" ? " selected" : ""}>Normal</option>
                  <option value="low"${prio === "low" ? " selected" : ""}>Low</option>
                  <option value="skip"${prio === "skip" ? " selected" : ""}>Skip</option>
                </select>
              </td>
              <td title="${escapeHtml(f.path || f.name)}">${escapeHtml(f.name)}</td>
              <td>${formatBytes(f.length)}</td>
              <td>
                <div class="file-pieces-cell" data-piece-key="${escapeHtml(pieceState.key)}" title="${escapeHtml(pieceState.tooltip)}">
                  ${pieceState.innerHtml}
                </div>
              </td>
              <td>
                <div class="progress-bar-container">
                  <div class="progress-track">
                    <div class="progress-fill" style="width: ${f.progress}%"></div>
                  </div>
                  <span class="progress-text">${f.progress}%</span>
                </div>
              </td>
              <td style="text-align: center;">${streamBtn}</td>
            </tr>
          `;
        })
        .join("");
    }
    return;
  }

  if (activeTab === "peers") {
    const peerRows = peers.map((p) => ({
      ...p,
      stateLabel: p.choked ? (p.interested ? "Choked / Interested" : "Idle") : "Downloading"
    }));
    const sortedPeers = sortDetailsRows(peerRows, detailsSortState.peers, (p, key) => {
      if (key === "addr") return p.addr || "";
      if (key === "type") return p.type || "";
      if (key === "downloadSpeed") return p.downloadSpeed || 0;
      if (key === "uploadSpeed") return p.uploadSpeed || 0;
      if (key === "state") return p.stateLabel || "";
      return "";
    });
    const html =
      sortedPeers.length === 0
        ? `<tr><td colspan="5" style="text-align:center; color: var(--text-muted);">No active peers connected</td></tr>`
        : sortedPeers
            .map((p) => {
              return `
                <tr>
                  <td class="mono">${escapeHtml(p.addr)}</td>
                  <td>${escapeHtml(p.type)}</td>
                  <td class="speed-down">${formatSpeed(p.downloadSpeed)}</td>
                  <td class="speed-up">${formatSpeed(p.uploadSpeed)}</td>
                  <td>${p.stateLabel}</td>
                </tr>
              `;
            })
            .join("");
    if (peersList.dataset.lastHtml !== html) {
      peersList.dataset.lastHtml = html;
      peersList.innerHTML = html;
    }
    return;
  }

  if (activeTab === "trackers") {
    const lanLabel = lastNetworkSnapshot?.lanDiscoveryActive
      ? "Local Network Discovery (BEP-14 Multicast + Broadcast — Active)"
      : "Local Network Discovery (BEP-14 Multicast + Broadcast)";
    const trackerEntries = [
      { source: lanLabel, protocol: "UDP :6771 (LAN)" },
      { source: "Mainline DHT (BEP 5) & Peer Exchange (PEX)", protocol: "UDP / Swarm" },
      ...trackers.map((url) => ({
        source: url,
        protocol: url.startsWith("udp:") ? "UDP" : url.startsWith("https:") ? "HTTPS" : url.startsWith("ws") ? "WebSocket" : "HTTP"
      }))
    ];
    const sortedTrackers = sortDetailsRows(trackerEntries, detailsSortState.trackers, (row, key) =>
      key === "protocol" ? row.protocol : row.source
    );
    const html = sortedTrackers
      .map((row) => `<tr><td class="mono">${escapeHtml(row.source)}</td><td>${escapeHtml(row.protocol)}</td></tr>`)
      .join("");
    if (trackersList.dataset.lastHtml !== html) {
      trackersList.dataset.lastHtml = html;
      trackersList.innerHTML = html;
    }
  }
}

function getFilePieceRenderInfo(f) {
  const total = Number(f.totalPieces || 0);
  const verified = Number(f.verifiedPieces || 0);
  const active = Number(f.activePieces || 0);
  const strip = Array.isArray(f.pieceStrip) ? f.pieceStrip : [];
  if (total <= 0) {
    return {
      key: "none",
      tooltip: "Waiting for piece metadata",
      innerHtml: `<span style="color: var(--text-muted); font-size: 11px;">-</span>`
    };
  }
  const rangeLabel = f.startPiece === f.endPiece ? `#${f.startPiece}` : `#${f.startPiece}–#${f.endPiece}`;
  const missing = Math.max(0, total - verified - active);
  const tooltip = `Pieces ${rangeLabel}: ${verified}/${total} verified` +
    (active > 0 ? `, ${active} downloading` : "") +
    (missing > 0 ? `, ${missing} missing` : "");
  const stripHtml = strip.length > 0
    ? `<div class="file-piece-strip">${strip.map((s) => `<span class="file-piece-seg piece-${s}"></span>`).join("")}</div>`
    : "";
  const key = `${verified}:${active}:${total}:${f.startPiece}-${f.endPiece}:${strip.join("")}`;
  const innerHtml = `${stripHtml}<div class="file-pieces-meta"><span>${verified} / ${total}</span><span class="file-pieces-range">${rangeLabel}</span></div>`;
  return { key, tooltip, innerHtml };
}

function updatePeersLanHint() {
  if (!peersLanInfo) return;
  const port = lastNetworkSnapshot?.torrentPort || 0;
  const lanActive = Boolean(lastNetworkSnapshot?.lanDiscoveryActive);
  const firstNic = (lastNetworkSnapshot?.interfaces || []).find((i) => !i.isVirtual && i.ipv4)
    || (lastNetworkSnapshot?.interfaces || []).find((i) => i.ipv4);
  if (port > 0 && firstNic?.ipv4) {
    peersLanInfo.textContent = `LAN Endpoint: ${firstNic.ipv4}:${port} • Local Discovery: ${lanActive ? "On" : "Starting"}`;
  } else if (port > 0) {
    peersLanInfo.textContent = `Listen Port: ${port} • Local Discovery: ${lanActive ? "On" : "Starting"}`;
  } else {
    peersLanInfo.textContent = `Local Discovery (BEP-14): ${lanActive ? "Active" : "Starting"}`;
  }
}

if (btnAddPeer && manualPeerInput) {
  const submitManualPeer = async () => {
    if (!selectedHash) return;
    const peer = manualPeerInput.value.trim();
    if (!peer) return;
    btnAddPeer.disabled = true;
    try {
      const res = await fetch(`/api/torrents/${selectedHash}/peers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ peer })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        manualPeerInput.value = "";
        flashStatus(`Connecting to peer ${peer}...`);
        fetchTorrents();
      } else {
        flashStatus(data.error || "Could not add peer");
      }
    } finally {
      btnAddPeer.disabled = !selectedHash;
    }
  };
  btnAddPeer.addEventListener("click", submitManualPeer);
  manualPeerInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitManualPeer();
    }
  });
}

function renderPiecesSummaryAndMap(t) {
  if (!piecesSummary || !pieceMapGrid) return;
  if (!t) {
    piecesSummary.textContent = "Select a torrent to view file & piece progress";
    pieceMapGrid.dataset.renderKey = "";
    pieceMapGrid.innerHTML = "";
    return;
  }
  const map = t.pieceMap || [];
  if (map.length === 0 || !t.totalPieces) {
    piecesSummary.textContent = "Waiting for torrent metadata...";
    pieceMapGrid.dataset.renderKey = "";
    pieceMapGrid.innerHTML = "";
    return;
  }
  const pct = Math.round((t.verifiedPieces / t.totalPieces) * 100);
  const pieceSizeLabel = t.pieceLength ? ` (${formatBytes(t.pieceLength)} / piece)` : "";
  piecesSummary.textContent = `Pieces: ${t.verifiedPieces} / ${t.totalPieces} verified (${pct}%)${pieceSizeLabel}`;

  if (!pieceMapExpanded) return;
  const key = `${t.infoHash}:${t.verifiedPieces}:${map.join("")}`;
  if (pieceMapGrid.dataset.renderKey === key) return;
  pieceMapGrid.dataset.renderKey = key;
  pieceMapGrid.innerHTML = map.map((state) => `<div class="piece-cell piece-${state}"></div>`).join("");
}

if (btnTogglePieceMap) {
  btnTogglePieceMap.addEventListener("click", () => {
    pieceMapExpanded = !pieceMapExpanded;
    if (pieceMapGrid) {
      pieceMapGrid.style.display = pieceMapExpanded ? "grid" : "none";
    }
    btnTogglePieceMap.innerHTML = pieceMapExpanded ? "Piece Map &#x25B4;" : "Piece Map &#x25BE;";
    btnTogglePieceMap.classList.toggle("active", pieceMapExpanded);
    if (pieceMapExpanded) {
      const primary = torrents.find((t) => t.infoHash === selectedHash) || getSelectedTorrentsList()[0] || null;
      renderPiecesSummaryAndMap(primary);
    }
  });
}

function recordSpeedSample(list, network) {
  const down = (list || []).reduce((acc, t) => acc + (t.downloadSpeed || 0), 0);
  const up = (list || []).reduce((acc, t) => acc + (t.uploadSpeed || 0), 0);
  const nics = (network?.interfaces || [])
    .filter((nic) => nic.activeInPool || nic.downloadSpeed > 0)
    .slice(0, NIC_CHART_COLORS.length)
    .map((nic) => ({ name: nic.name, down: nic.downloadSpeed || 0 }));

  speedHistory.push({ down, up, nics });
  if (speedHistory.length > MAX_SPEED_HISTORY) {
    speedHistory.shift();
  }
  if (activeTab === "speed" && uiPrefs.showDetailsPanel !== false) {
    renderSpeedChart();
  }
}

function renderSpeedChart() {
  if (!speedChartCanvas) return;
  const rect = speedChartCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(rect.width);
  const h = Math.round(rect.height);
  if (speedChartCanvas.width !== w * dpr || speedChartCanvas.height !== h * dpr) {
    speedChartCanvas.width = w * dpr;
    speedChartCanvas.height = h * dpr;
  }

  const ctx = speedChartCanvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const styles = getComputedStyle(document.documentElement);
  const borderColor = styles.getPropertyValue("--border-color").trim() || "#383c48";
  const textMuted = styles.getPropertyValue("--text-muted").trim() || "#6b7280";
  const green = styles.getPropertyValue("--accent-green").trim() || "#2ecc71";
  const blue = styles.getPropertyValue("--accent-blue").trim() || "#3498db";

  const latest = speedHistory[speedHistory.length - 1] || { down: 0, up: 0, nics: [] };
  if (speedLegendEl) {
    const nicLegends =
      latest.nics.length > 1
        ? latest.nics
            .map((nic, idx) => {
              const color = NIC_CHART_COLORS[idx % NIC_CHART_COLORS.length];
              return `<span><i class="legend-line" style="background: ${color};"></i> ${escapeHtml(nic.name)}: <strong>${formatSpeed(nic.down)}</strong></span>`;
            })
            .join("")
        : "";
    speedLegendEl.innerHTML =
      `<span><i class="legend-line" style="background: ${green};"></i> Down: <strong>${formatSpeed(latest.down)}</strong></span>` +
      `<span><i class="legend-line" style="background: ${blue};"></i> Up: <strong>${formatSpeed(latest.up)}</strong></span>` +
      nicLegends;
  }

  const padL = 62;
  const padR = 10;
  const padT = 10;
  const padB = 14;
  const plotW = Math.max(10, w - padL - padR);
  const plotH = Math.max(10, h - padT - padB);

  let maxVal = 1024;
  for (const s of speedHistory) {
    if (s.down > maxVal) maxVal = s.down;
    if (s.up > maxVal) maxVal = s.up;
    for (const nic of s.nics) {
      if (nic.down > maxVal) maxVal = nic.down;
    }
  }
  maxVal *= 1.15;

  ctx.strokeStyle = borderColor;
  ctx.fillStyle = textMuted;
  ctx.font = "10px monospace";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 1;

  for (let i = 0; i <= 2; i += 1) {
    const ratio = i / 2;
    const y = padT + plotH * ratio;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    const labelVal = maxVal * (1 - ratio);
    ctx.fillText(formatSpeed(labelVal), 4, y);
  }

  if (speedHistory.length === 0) return;

  const drawSeries = (getValue, color, fillAlpha = 0, dashed = false) => {
    const n = speedHistory.length;
    const startOffset = MAX_SPEED_HISTORY - n;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 1.25 : 2;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    let firstX = padL;
    let lastX = padL;
    for (let i = 0; i < n; i += 1) {
      const x = padL + ((startOffset + i) / (MAX_SPEED_HISTORY - 1)) * plotW;
      const val = Math.max(0, getValue(speedHistory[i]) || 0);
      const y = padT + plotH - (val / maxVal) * plotH;
      if (i === 0) {
        firstX = x;
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
      lastX = x;
    }
    ctx.stroke();

    if (fillAlpha > 0 && n > 1) {
      ctx.lineTo(lastX, padT + plotH);
      ctx.lineTo(firstX, padT + plotH);
      ctx.closePath();
      ctx.globalAlpha = fillAlpha;
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();
  };

  drawSeries((s) => s.down, green, 0.14, false);
  drawSeries((s) => s.up, blue, 0, false);

  if (latest.nics.length > 1) {
    latest.nics.forEach((nic, idx) => {
      const color = NIC_CHART_COLORS[idx % NIC_CHART_COLORS.length];
      drawSeries(
        (s) => s.nics.find((item) => item.name === nic.name)?.down || 0,
        color,
        0,
        true
      );
    });
  }
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Column Sorting & Header Context Menu
if (torrentTableHead) {
  torrentTableHead.addEventListener("click", (e) => {
    const th = e.target.closest("th.sortable");
    if (!th) return;
    const key = th.dataset.sort;
    if (sortKey === key) {
      sortDir = sortDir === "asc" ? "desc" : "asc";
    } else {
      sortKey = key;
      sortDir = ["name", "status", "tag", "tracker"].includes(key) ? "asc" : "desc";
    }
    render();
  });

  torrentTableHead.addEventListener("contextmenu", (e) => {
    if (!columnMenu) return;
    e.preventDefault();
    const cols = normalizeColumnsConfig(uiPrefs.columns);
    columnMenu.innerHTML = cols
      .map((c) => {
        const def = COLUMNS_DEF[c.id];
        if (!def) return "";
        const disabled = c.id === "name" ? " disabled" : "";
        const checked = c.visible ? " checked" : "";
        return `<label class="column-menu-item"><input type="checkbox" class="col-toggle-cb" data-col="${c.id}"${checked}${disabled}> ${escapeHtml(def.label)}</label>`;
      })
      .join("");
    const x = Math.min(e.clientX, window.innerWidth - 190);
    const y = Math.min(e.clientY, window.innerHeight - 310);
    columnMenu.style.left = `${x}px`;
    columnMenu.style.top = `${y}px`;
    columnMenu.classList.add("active");
  });
}

if (columnMenu) {
  columnMenu.addEventListener("change", (e) => {
    const cb = e.target.closest(".col-toggle-cb");
    if (!cb) return;
    const colId = cb.dataset.col;
    const cols = normalizeColumnsConfig(uiPrefs.columns).map((c) =>
      c.id === colId && colId !== "name" ? { ...c, visible: cb.checked } : c
    );
    applyUiPrefs({ columns: cols });
    saveUiPrefsToServer({ columns: cols });
    render();
  });
}

async function saveUiPrefsToServer(partialUi) {
  try {
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ui: partialUi })
    });
  } catch {}
}

// Multi-Select Row Selection (Click, Ctrl+Click, Shift+Click) & Context Menu
torrentList.addEventListener("click", (e) => {
  const row = e.target.closest("tr");
  if (!row) return;
  const hash = row.dataset.hash;

  if (e.shiftKey && anchorHash) {
    const ordered = getFilteredTorrents().map((t) => t.infoHash);
    const aIdx = ordered.indexOf(anchorHash);
    const bIdx = ordered.indexOf(hash);
    if (aIdx !== -1 && bIdx !== -1) {
      const [start, end] = aIdx <= bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
      if (!e.ctrlKey && !e.metaKey) selectedHashes.clear();
      for (let i = start; i <= end; i += 1) {
        selectedHashes.add(ordered[i]);
      }
      selectedHash = hash;
      render();
      return;
    }
  }

  if (e.ctrlKey || e.metaKey) {
    if (selectedHashes.has(hash)) {
      selectedHashes.delete(hash);
      if (selectedHash === hash) {
        selectedHash = selectedHashes.size > 0 ? [...selectedHashes][0] : null;
      }
    } else {
      selectedHashes.add(hash);
      selectedHash = hash;
    }
    anchorHash = hash;
  } else {
    selectedHashes = new Set([hash]);
    selectedHash = hash;
    anchorHash = hash;
  }
  render();
});

torrentList.addEventListener("dblclick", (e) => {
  const row = e.target.closest("tr");
  if (!row) return;
  fetch(`/api/torrents/${row.dataset.hash}/open-folder`, { method: "POST" });
});

torrentList.addEventListener("contextmenu", (e) => {
  const row = e.target.closest("tr");
  if (!row) return;
  e.preventDefault();
  const hash = row.dataset.hash;
  if (!selectedHashes.has(hash)) {
    selectedHashes = new Set([hash]);
    selectedHash = hash;
    anchorHash = hash;
    render();
  }

  const selectedList = getSelectedTorrentsList();
  const primary = torrents.find((t) => t.infoHash === hash) || selectedList[0];
  if (!primary) return;

  const canResume = selectedList.some((t) => t.status === "paused" || t.status === "stopped" || t.status === "queued");
  const canPause = selectedList.some((t) => t.status !== "paused" && t.status !== "stopped");
  const canStop = selectedList.some((t) => t.status !== "stopped");
  const canRecheck = selectedList.some((t) => t.status !== "checking" && t.status !== "connecting");
  const canMoveQueue = selectedList.length === 1 && primary.status === "queued";

  contextMenu.querySelector('[data-action="resume"]').disabled = !canResume;
  contextMenu.querySelector('[data-action="pause"]').disabled = !canPause;
  const ctxStopBtn = contextMenu.querySelector('[data-action="stop"]');
  if (ctxStopBtn) ctxStopBtn.disabled = !canStop;
  contextMenu.querySelector('[data-action="recheck"]').disabled = !canRecheck;
  const queueParent = contextMenu.querySelector('[data-ctx-queue-parent="true"]');
  if (queueParent) queueParent.disabled = !canMoveQueue;
  ["queue-top", "queue-up", "queue-down", "queue-bottom"].forEach((act) => {
    const el = contextMenu.querySelector(`[data-action="${act}"]`);
    if (el) el.disabled = !canMoveQueue;
  });

  const activePrio = selectedList.length === 1
    ? (["high", "low"].includes(primary.priority) ? primary.priority : "normal")
    : null;
  contextMenu.querySelectorAll("[data-prio-check]").forEach((el) => {
    el.textContent = activePrio && el.dataset.prioCheck === activePrio ? "\u2713" : "";
  });

  const curDownLim = selectedList.length === 1 ? (primary.downloadLimit > 0 ? primary.downloadLimit : -1) : null;
  const curUpLim = selectedList.length === 1 ? (primary.uploadLimit > 0 ? primary.uploadLimit : -1) : null;
  contextMenu.querySelectorAll('[data-ctx-limit-menu="down"] .ctx-item[data-kbps]').forEach((btn) => {
    const checkEl = btn.querySelector(".ctx-check");
    if (checkEl) checkEl.textContent = curDownLim !== null && parseInt(btn.dataset.kbps, 10) === curDownLim ? "\u2713" : "";
  });
  contextMenu.querySelectorAll('[data-ctx-limit-menu="up"] .ctx-item[data-kbps]').forEach((btn) => {
    const checkEl = btn.querySelector(".ctx-check");
    if (checkEl) checkEl.textContent = curUpLim !== null && parseInt(btn.dataset.kbps, 10) === curUpLim ? "\u2713" : "";
  });

  contextMenu.querySelectorAll(".ctx-submenu-wrap.open").forEach((w) => w.classList.remove("open"));
  contextMenu.querySelectorAll(".ctx-submenu").forEach((sub) => {
    sub.classList.remove("flip-left", "flip-up");
  });

  contextMenu.style.left = "0px";
  contextMenu.style.top = "0px";
  contextMenu.classList.add("active");
  const menuRect = contextMenu.getBoundingClientRect();
  const x = Math.max(4, Math.min(e.clientX, window.innerWidth - menuRect.width - 6));
  const y = Math.max(4, Math.min(e.clientY, window.innerHeight - menuRect.height - 6));
  contextMenu.style.left = `${x}px`;
  contextMenu.style.top = `${y}px`;
});

function positionContextSubmenu(wrapEl) {
  const sub = wrapEl?.querySelector(":scope > .ctx-submenu");
  if (!sub) return;
  sub.classList.remove("flip-left", "flip-up");
  const parentRect = wrapEl.getBoundingClientRect();
  const prevDisplay = sub.style.display;
  sub.style.display = "block";
  const subRect = sub.getBoundingClientRect();
  sub.style.display = prevDisplay;
  if (parentRect.right + subRect.width + 8 > window.innerWidth) {
    sub.classList.add("flip-left");
  }
  if (parentRect.top + subRect.height + 8 > window.innerHeight) {
    sub.classList.add("flip-up");
  }
}

contextMenu.addEventListener("mouseover", (e) => {
  const wrap = e.target.closest(".ctx-submenu-wrap");
  if (!wrap) return;
  positionContextSubmenu(wrap);
});

window.addEventListener("click", (e) => {
  if (!e.target.closest("#context-menu")) {
    contextMenu.classList.remove("active");
    contextMenu.querySelectorAll(".ctx-submenu-wrap.open").forEach((w) => w.classList.remove("open"));
  }
  if (columnMenu && !e.target.closest("#column-menu")) {
    columnMenu.classList.remove("active");
  }
});

async function runBulkAction(hashes, fn) {
  await Promise.all(hashes.map(fn));
  fetchTorrents();
}

contextMenu.addEventListener("click", async (e) => {
  const subTrigger = e.target.closest(".ctx-has-sub");
  if (subTrigger) {
    e.stopPropagation();
    const wrap = subTrigger.closest(".ctx-submenu-wrap");
    if (!wrap || subTrigger.disabled) return;
    positionContextSubmenu(wrap);
    wrap.classList.toggle("open");
    return;
  }

  const item = e.target.closest(".ctx-item");
  if (!item || item.disabled) return;
  const selectedList = getSelectedTorrentsList();
  if (selectedList.length === 0) return;
  const primary = torrents.find((t) => t.infoHash === selectedHash) || selectedList[0];
  const action = item.dataset.action;
  contextMenu.classList.remove("active");
  contextMenu.querySelectorAll(".ctx-submenu-wrap.open").forEach((w) => w.classList.remove("open"));

  if (action === "resume") {
    const targets = selectedList.filter((t) => t.status === "paused" || t.status === "stopped" || t.status === "queued").map((t) => t.infoHash);
    await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/resume`, { method: "POST" }));
  } else if (action === "pause") {
    const targets = selectedList.filter((t) => t.status !== "paused" && t.status !== "stopped").map((t) => t.infoHash);
    await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/pause`, { method: "POST" }));
  } else if (action === "stop") {
    const targets = selectedList.filter((t) => t.status !== "stopped").map((t) => t.infoHash);
    await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/stop`, { method: "POST" }));
    flashStatus(targets.length > 1 ? `Stopped ${targets.length} torrents` : "Torrent stopped (peers disconnected)");
  } else if (action === "recheck") {
    const targets = selectedList
      .filter((t) => t.status !== "checking" && t.status !== "connecting")
      .map((t) => t.infoHash);
    await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/recheck`, { method: "POST" }));
    flashStatus("Verifying torrent files...");
  } else if (action === "sequential") {
    btnSequential.click();
  } else if (action === "limits") {
    openLimitsModal(selectedList.map((t) => t.infoHash));
  } else if (action === "limit-down" || action === "limit-up") {
    const kbps = parseInt(item.dataset.kbps, 10);
    const body = action === "limit-down" ? { downloadLimit: kbps } : { uploadLimit: kbps };
    await runBulkAction(
      selectedList.map((t) => t.infoHash),
      (h) =>
        fetch(`/api/torrents/${h}/limits`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        })
    );
    const label = kbps > 0 ? formatLimitKbps(kbps) : "Unlimited";
    flashStatus(`${action === "limit-down" ? "Download" : "Upload"} limit set to ${label}`);
  } else if (action === "set-tag") {
    openTagModal(selectedList.map((t) => t.infoHash));
  } else if (action.startsWith("priority-")) {
    const prio = action.replace("priority-", "");
    await setSelectedTorrentsPriority(prio);
  } else if (action.startsWith("queue-")) {
    const dir = action.replace("queue-", "");
    await fetch(`/api/torrents/${primary.infoHash}/queue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction: dir })
    });
    fetchTorrents();
  } else if (action === "copy-magnet") {
    const uris = selectedList.map((t) => t.magnetURI).filter(Boolean);
    if (uris.length > 0) {
      await navigator.clipboard.writeText(uris.join("\n")).catch(() => {});
      flashStatus(uris.length > 1 ? `Copied ${uris.length} magnet links` : "Magnet link copied to clipboard");
    }
  } else if (action === "open-folder") {
    fetch(`/api/torrents/${primary.infoHash}/open-folder`, { method: "POST" });
  } else if (action === "remove") {
    btnDelete.click();
  }
});

// Category & Tag Sidebar Switchers
document.querySelectorAll("#sidebar-categories li").forEach((li) => {
  li.addEventListener("click", () => {
    activeFilter = li.dataset.filter;
    activeTag = "";
    syncSidebarHighlights();
    render();
  });
});

if (sidebarTagsList) {
  sidebarTagsList.addEventListener("click", (e) => {
    const li = e.target.closest("li[data-tag]");
    if (!li) return;
    activeTag = li.dataset.tag;
    activeFilter = "all";
    syncSidebarHighlights();
    render();
  });
}

// Details Panel Tab Switcher
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeTab = btn.dataset.tab;
    ["general", "files", "peers", "speed", "trackers", "logs"].forEach((id) => {
      const pane = document.getElementById(`tab-${id}`);
      if (pane) pane.style.display = activeTab === id ? "flex" : "none";
    });
    if (activeTab === "speed") {
      renderSpeedChart();
    } else if (activeTab === "logs") {
      renderLogsTab(true);
    } else {
      const primary = torrents.find((t) => t.infoHash === selectedHash) || getSelectedTorrentsList()[0] || null;
      renderDetails(primary);
    }
  });
});

window.addEventListener("resize", () => {
  const sidebarEl = document.getElementById("sidebar");
  const detailsEl = document.getElementById("details-panel");
  if (sidebarEl && uiPrefs.showSidebar !== false) {
    sidebarEl.style.width = `${clampSidebarWidth(uiPrefs.sidebarWidth)}px`;
  }
  if (detailsEl && uiPrefs.showDetailsPanel !== false) {
    detailsEl.style.height = `${clampDetailsHeight(uiPrefs.detailsHeight)}px`;
  }
  if (activeTab === "speed") renderSpeedChart();
  if (activeTab === "general") {
    const primary = torrents.find((t) => t.infoHash === selectedHash) || getSelectedTorrentsList()[0] || null;
    drawInfoPieceBars(primary);
  }
});

// File Priority Selector (High / Normal / Skip)
filesList.addEventListener("change", async (e) => {
  const sel = e.target.closest(".file-priority-select");
  if (!sel || !selectedHash) return;
  const fileIndex = parseInt(sel.dataset.index, 10);
  const priority = sel.value;
  sel.className = `file-priority-select file-priority-${priority}`;
  await fetch(`/api/torrents/${selectedHash}/files/${fileIndex}/priority`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ priority })
  });
  filesList.dataset.structKey = "";
  fetchTorrents();
});

// Copy Magnet from General Tab
btnCopyMagnet.addEventListener("click", async () => {
  const selected = torrents.find((t) => t.infoHash === selectedHash);
  if (selected?.magnetURI) {
    await navigator.clipboard.writeText(selected.magnetURI).catch(() => {});
    flashStatus("Magnet link copied to clipboard");
  }
});

// Search
searchInput.addEventListener("input", (e) => {
  searchQuery = e.target.value;
  render();
});

// Toolbar Bulk Actions
btnResume.addEventListener("click", async () => {
  const targets = getSelectedTorrentsList()
    .filter((t) => t.status === "paused" || t.status === "stopped" || t.status === "queued")
    .map((t) => t.infoHash);
  if (targets.length === 0) return;
  await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/resume`, { method: "POST" }));
});

btnPause.addEventListener("click", async () => {
  const targets = getSelectedTorrentsList()
    .filter((t) => t.status !== "paused" && t.status !== "stopped")
    .map((t) => t.infoHash);
  if (targets.length === 0) return;
  await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/pause`, { method: "POST" }));
});

if (btnStop) {
  btnStop.addEventListener("click", async () => {
    const targets = getSelectedTorrentsList()
      .filter((t) => t.status !== "stopped")
      .map((t) => t.infoHash);
    if (targets.length === 0) return;
    await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/stop`, { method: "POST" }));
    flashStatus(targets.length > 1 ? `Stopped ${targets.length} torrents` : "Torrent stopped (peers disconnected)");
  });
}

btnRecheck.addEventListener("click", async () => {
  const targets = getSelectedTorrentsList()
    .filter((t) => t.status !== "checking" && t.status !== "connecting")
    .map((t) => t.infoHash);
  if (targets.length === 0) return;
  await runBulkAction(targets, (h) => fetch(`/api/torrents/${h}/recheck`, { method: "POST" }));
  flashStatus(targets.length > 1 ? `Verifying ${targets.length} torrents...` : "Verifying files...");
});

btnPauseAll.addEventListener("click", async () => {
  await fetch("/api/pause-all", { method: "POST" });
  flashStatus("Paused all torrents");
  fetchTorrents();
});

if (btnStopAll) {
  btnStopAll.addEventListener("click", async () => {
    await fetch("/api/stop-all", { method: "POST" });
    flashStatus("Stopped all torrents (peers disconnected)");
    fetchTorrents();
  });
}

if (btnResumeAll) {
  btnResumeAll.addEventListener("click", async () => {
    await fetch("/api/resume-all", { method: "POST" });
    flashStatus("Resumed all torrents");
    fetchTorrents();
  });
}

async function moveSelectedQueue(direction) {
  const selectedList = getSelectedTorrentsList();
  const primary = torrents.find((t) => t.infoHash === selectedHash) || selectedList[0];
  if (!primary) return;
  await fetch(`/api/torrents/${primary.infoHash}/queue`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ direction })
  });
  fetchTorrents();
}

if (btnQueueUp) {
  btnQueueUp.addEventListener("click", () => moveSelectedQueue("up"));
}
if (btnQueueDown) {
  btnQueueDown.addEventListener("click", () => moveSelectedQueue("down"));
}

async function setSelectedTorrentsPriority(priority) {
  const selectedList = getSelectedTorrentsList();
  if (selectedList.length === 0) return;
  await runBulkAction(
    selectedList.map((t) => t.infoHash),
    (h) =>
      fetch(`/api/torrents/${h}/priority`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority })
      })
  );
  flashStatus(`Download priority set to ${priority} (${selectedList.length})`);
}

if (toolbarTorrentPriority) {
  toolbarTorrentPriority.addEventListener("change", async (e) => {
    await setSelectedTorrentsPriority(e.target.value);
  });
}

const btnCollapseDetails = document.getElementById("btn-collapse-details");
if (btnCollapseDetails && btnToggleDetails) {
  btnCollapseDetails.addEventListener("click", () => {
    btnToggleDetails.click();
  });
}

// Expandable Sidebar Tree Groups (Torrents / Tags)
function bindTreeToggle(btnId, groupId) {
  const btn = document.getElementById(btnId);
  const group = document.getElementById(groupId);
  if (!btn || !group) return;
  btn.addEventListener("click", () => {
    const collapsed = group.classList.toggle("collapsed");
    btn.setAttribute("aria-expanded", String(!collapsed));
    const caret = btn.querySelector(".tree-caret");
    if (caret) caret.textContent = collapsed ? "\u25B8" : "\u25BE";
  });
}
bindTreeToggle("btn-tree-torrents", "sidebar-torrents-group");
bindTreeToggle("btn-tree-tags", "sidebar-tags-section");

// Classic Desktop Menu Bar (File / Options / Help)
function closeMenubarMenus() {
  document.querySelectorAll("#menubar .menu-item-wrap.open").forEach((wrap) => {
    wrap.classList.remove("open");
    const trigger = wrap.querySelector(".menu-trigger");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  });
}

const menubarEl = document.getElementById("menubar");
if (menubarEl) {
  menubarEl.addEventListener("click", (e) => {
    const trigger = e.target.closest(".menu-trigger");
    if (trigger) {
      e.stopPropagation();
      const wrap = trigger.closest(".menu-item-wrap");
      const wasOpen = wrap.classList.contains("open");
      closeMenubarMenus();
      if (!wasOpen) {
        wrap.classList.add("open");
        trigger.setAttribute("aria-expanded", "true");
      }
      return;
    }

    const entry = e.target.closest(".menu-entry[data-menu-action]");
    if (!entry) return;
    const action = entry.dataset.menuAction;
    closeMenubarMenus();

    if (action === "add-file") {
      document.getElementById("btn-add-file")?.click();
    } else if (action === "add-magnet") {
      document.getElementById("btn-add-magnet")?.click();
    } else if (action === "resume-all") {
      btnResumeAll?.click();
    } else if (action === "pause-all") {
      btnPauseAll?.click();
    } else if (action === "stop-all") {
      btnStopAll?.click();
    } else if (action === "open-downloads") {
      btnOpenDownloads?.click();
    } else if (action === "open-settings") {
      openSettingsModal("general");
    } else if (action === "open-global-limits") {
      openSpeedLimitPopover("down");
    } else if (action === "open-network") {
      openSettingsModal("network");
    } else if (action === "open-schedule") {
      openSettingsModal("schedule");
    } else if (action === "toggle-sidebar") {
      btnToggleSidebar?.click();
    } else if (action === "toggle-details") {
      btnToggleDetails?.click();
    } else if (action === "reset-layout") {
      document.getElementById("btn-reset-layout")?.click();
    } else if (action === "open-logs") {
      if (uiPrefs.showDetailsPanel === false) btnToggleDetails?.click();
      document.getElementById("btn-tab-logs")?.click();
    } else if (action === "check-updates") {
      openSettingsModal("about");
      document.getElementById("btn-check-updates")?.click();
    } else if (action === "open-about") {
      openSettingsModal("about");
    }
  });

  menubarEl.addEventListener("mouseover", (e) => {
    const trigger = e.target.closest(".menu-trigger");
    if (!trigger) return;
    if (menubarEl.querySelector(".menu-item-wrap.open")) {
      const wrap = trigger.closest(".menu-item-wrap");
      if (!wrap.classList.contains("open")) {
        closeMenubarMenus();
        wrap.classList.add("open");
        trigger.setAttribute("aria-expanded", "true");
      }
    }
  });
}

window.addEventListener("click", (e) => {
  if (!e.target.closest("#menubar")) {
    closeMenubarMenus();
  }
});

if (btnToggleSidebar) {
  btnToggleSidebar.addEventListener("click", () => {
    const next = uiPrefs.showSidebar === false;
    applyUiPrefs({ showSidebar: next });
    saveUiPrefsToServer({ showSidebar: next });
  });
}

btnToggleDetails.addEventListener("click", () => {
  const next = uiPrefs.showDetailsPanel === false;
  applyUiPrefs({ showDetailsPanel: next });
  saveUiPrefsToServer({ showDetailsPanel: next });
  if (next) {
    if (activeTab === "speed") {
      renderSpeedChart();
    } else if (activeTab === "logs") {
      renderLogsTab(true);
    } else {
      const primary = torrents.find((t) => t.infoHash === selectedHash) || getSelectedTorrentsList()[0] || null;
      renderDetails(primary);
    }
  }
});

btnOpenFolder.addEventListener("click", () => {
  if (selectedHash) fetch(`/api/torrents/${selectedHash}/open-folder`, { method: "POST" });
});

btnOpenDownloads.addEventListener("click", () => {
  fetch("/api/open-downloads", { method: "POST" });
});

// Helper: Native Windows Folder Picker
async function browseDirectory(inputEl, buttonEl) {
  if (!inputEl || !buttonEl) return;
  const prevText = buttonEl.textContent;
  buttonEl.disabled = true;
  buttonEl.textContent = "Opening...";
  try {
    const res = await fetch("/api/system/browse-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initialDir: inputEl.value.trim() })
    });
    const data = await res.json();
    if (res.ok && !data.cancelled && data.path) {
      inputEl.value = data.path;
    }
  } catch (e) {
    flashStatus("Folder picker error: " + e.message);
  } finally {
    buttonEl.disabled = false;
    buttonEl.textContent = prevText;
  }
}

// Add Torrent Options & Direct Submit Helpers
const modalAddOptions = document.getElementById("modal-add-options");
const addOptionsName = document.getElementById("add-options-name");
const addOptionsMeta = document.getElementById("add-options-meta");
const addOptionsPath = document.getElementById("add-options-path");
const addOptionsTag = document.getElementById("add-options-tag");
const addOptionsPriority = document.getElementById("add-options-priority");
const addOptionsDownLimit = document.getElementById("add-options-down-limit");
const addOptionsDownUnit = document.getElementById("add-options-down-unit");
const addOptionsUpLimit = document.getElementById("add-options-up-limit");
const addOptionsUpUnit = document.getElementById("add-options-up-unit");
const addOptionsPaused = document.getElementById("add-options-paused");
const addOptionsSequential = document.getElementById("add-options-sequential");
const modalAddOptionsTitle = document.getElementById("modal-add-options-title");
const btnAddAllRemaining = document.getElementById("btn-add-all-remaining");
const addOptionsFilesSection = document.getElementById("add-options-files-section");
const addOptionsFilesCount = document.getElementById("add-options-files-count");
const addOptionsSelectedSummary = document.getElementById("add-options-selected-summary");
const addOptionsFilesList = document.getElementById("add-options-files-list");
const addOptionsLoading = document.getElementById("add-options-loading");
const addOptionsMagnetNote = document.getElementById("add-options-magnet-note");
const btnRetryAddPreview = document.getElementById("btn-retry-add-preview");
let addOptionsInspectController = null;

async function submitMagnetDirect(magnetURI, opts = {}) {
  const res = await fetch("/api/torrents/magnet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ magnetURI, ...opts })
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || res.statusText);
  }
  fetchTorrents();
}

async function submitFileDirect(file, opts = {}) {
  const formData = new FormData();
  formData.append("torrentFile", file);
  if (opts.savePath) formData.append("savePath", opts.savePath);
  if (opts.tag) formData.append("tag", opts.tag);
  if (opts.priority) formData.append("priority", opts.priority);
  if (opts.downloadLimit !== undefined) formData.append("downloadLimit", String(opts.downloadLimit));
  if (opts.uploadLimit !== undefined) formData.append("uploadLimit", String(opts.uploadLimit));
  if (opts.paused) formData.append("paused", "true");
  if (opts.sequential) formData.append("sequential", "true");
  if (Array.isArray(opts.deselectedFiles) && opts.deselectedFiles.length > 0) {
    formData.append("deselectedFiles", JSON.stringify(opts.deselectedFiles));
  }
  if (opts.filePriorities && typeof opts.filePriorities === "object" && Object.keys(opts.filePriorities).length > 0) {
    formData.append("filePriorities", JSON.stringify(opts.filePriorities));
  }
  const res = await fetch("/api/torrents/upload", { method: "POST", body: formData });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || res.statusText);
  }
  fetchTorrents();
}

function abortAddOptionsInspect() {
  if (addOptionsInspectController) {
    try { addOptionsInspectController.abort(); } catch {}
    addOptionsInspectController = null;
  }
}

function parseMagnetPreviewHint(magnetURI) {
  const raw = String(magnetURI || "").trim();
  const dnMatch = raw.match(/[?&]dn=([^&]+)/i);
  let name = "Magnet Torrent";
  if (dnMatch && dnMatch[1]) {
    try {
      name = decodeURIComponent(dnMatch[1].replace(/\+/g, " ")) || name;
    } catch {}
  }
  const hashMatch = raw.match(/urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i) || raw.match(/^([a-fA-F0-9]{40})$/);
  const hash = hashMatch ? hashMatch[1].toLowerCase() : "";
  return {
    name,
    meta: hash ? `${hash.slice(0, 12)}... • Magnet URI` : "Magnet URI"
  };
}

function updateAddOptionsSelectionSummary() {
  if (!addOptionsSelectedSummary) return;
  const checkboxes = Array.from(addOptionsFilesList.querySelectorAll(".add-file-checkbox"));
  const totalCount = checkboxes.length;
  let selectedCount = 0;
  let selectedBytes = 0;
  let totalBytes = 0;
  for (const cb of checkboxes) {
    const len = Number(cb.dataset.length) || 0;
    totalBytes += len;
    if (cb.checked) {
      selectedCount += 1;
      selectedBytes += len;
    }
  }
  addOptionsSelectedSummary.textContent = `${selectedCount} / ${totalCount} selected (${formatBytes(selectedBytes)} / ${formatBytes(totalBytes)})`;
}

function renderAddOptionsPreviewInfo(info) {
  addOptionsLoading.style.display = "none";
  addOptionsName.textContent = info.name || "Torrent";
  const metaParts = [];
  if (info.size > 0) metaParts.push(formatBytes(info.size));
  if (info.infoHash) metaParts.push(info.infoHash.slice(0, 12) + "...");
  addOptionsMeta.textContent = metaParts.join(" \u2022 ") || "Magnet URI";

  if (info.hasFileList && Array.isArray(info.files) && info.files.length > 0) {
    addOptionsFilesSection.style.display = "block";
    addOptionsMagnetNote.style.display = "none";
    addOptionsFilesCount.textContent = info.files.length;
    addOptionsFilesList.innerHTML = info.files
      .map(
        (f) => `
          <div class="add-file-row">
            <label class="add-file-name" title="${escapeHtml(f.path || f.name)}">
              <input type="checkbox" class="add-file-checkbox" data-index="${f.index}" data-length="${Number(f.length) || 0}" checked>
              ${escapeHtml(f.name)}
            </label>
            <span class="settings-hint" style="flex-shrink:0;">${formatBytes(f.length)}</span>
            <select class="add-file-priority" data-index="${f.index}" title="File priority before downloading">
              <option value="high">High</option>
              <option value="normal" selected>Normal</option>
              <option value="low">Low</option>
              <option value="skip">Skip</option>
            </select>
          </div>
        `
      )
      .join("");
    updateAddOptionsSelectionSummary();
  } else {
    addOptionsFilesSection.style.display = "none";
    addOptionsMagnetNote.style.display = "flex";
    addOptionsFilesList.innerHTML = "";
    if (addOptionsSelectedSummary) addOptionsSelectedSummary.textContent = "";
  }
}

async function runAddOptionsInspect(targetSource) {
  if (!targetSource) return;
  abortAddOptionsInspect();
  const controller = new AbortController();
  addOptionsInspectController = controller;

  addOptionsLoading.style.display = "flex";
  addOptionsFilesSection.style.display = "none";
  addOptionsMagnetNote.style.display = "none";

  try {
    let inspectRes;
    if (targetSource.type === "magnet") {
      inspectRes = await fetch("/api/torrents/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ magnetURI: targetSource.magnetURI }),
        signal: controller.signal
      });
    } else {
      const formData = new FormData();
      formData.append("torrentFile", targetSource.file);
      inspectRes = await fetch("/api/torrents/inspect", {
        method: "POST",
        body: formData,
        signal: controller.signal
      });
    }

    const info = await inspectRes.json().catch(() => ({}));
    if (controller.signal.aborted || pendingAddSource !== targetSource) return;

    if (!inspectRes.ok) {
      throw new Error(info.error || "Could not read torrent metadata");
    }

    targetSource.info = info;
    renderAddOptionsPreviewInfo(info);
  } catch (e) {
    if (e?.name === "AbortError" || controller.signal.aborted) return;
    if (pendingAddSource !== targetSource) return;
    addOptionsLoading.style.display = "none";
    alert("Failed to inspect torrent: " + e.message);
    if (pendingAddQueue.length > 0) {
      const nextItem = pendingAddQueue.shift();
      await openAddOptionsDialog(nextItem, { keepQueue: true });
    } else {
      modalAddOptions.classList.remove("active");
      pendingAddSource = null;
      pendingAddTotal = 0;
    }
  } finally {
    if (addOptionsInspectController === controller) {
      addOptionsInspectController = null;
    }
  }
}

function updateAddOptionsQueueHeader() {
  const remaining = pendingAddQueue.length;
  const total = Math.max(pendingAddTotal, remaining + 1);
  const currentIdx = total - remaining;
  if (modalAddOptionsTitle) {
    modalAddOptionsTitle.textContent = total > 1
      ? `Add Torrent Options (${currentIdx} / ${total})`
      : "Add Torrent Options";
  }
  if (btnAddAllRemaining) {
    if (remaining > 0) {
      btnAddAllRemaining.style.display = "inline-flex";
      btnAddAllRemaining.textContent = `Start All Remaining (${remaining + 1})`;
    } else {
      btnAddAllRemaining.style.display = "none";
    }
  }
}

async function openAddOptionsQueue(items) {
  if (!Array.isArray(items) || items.length === 0) return;
  pendingAddQueue = items.slice(1);
  pendingAddTotal = items.length;
  await openAddOptionsDialog(items[0], { keepQueue: true });
}

function decodeExternalPromptItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.type === "magnet" && typeof raw.magnetURI === "string" && raw.magnetURI.trim()) {
    return { type: "magnet", magnetURI: raw.magnetURI.trim() };
  }
  if (raw.type === "file" && typeof raw.fileDataBase64 === "string" && raw.fileDataBase64) {
    try {
      const binStr = atob(raw.fileDataBase64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i += 1) {
        bytes[i] = binStr.charCodeAt(i);
      }
      const file = new File([bytes], raw.fileName || "external.torrent", {
        type: "application/x-bittorrent"
      });
      return { type: "file", file };
    } catch {
      return null;
    }
  }
  return null;
}

async function enqueueOrOpenAddOptions(items) {
  if (!Array.isArray(items) || items.length === 0) return;
  if (modalAddOptions?.classList.contains("active") && pendingAddSource) {
    pendingAddQueue.push(...items);
    pendingAddTotal = Math.max(pendingAddTotal, 1) + items.length;
    updateAddOptionsQueueHeader();
    flashStatus(`${items.length} torrent(s) queued for confirmation`);
    return;
  }
  await openAddOptionsQueue(items);
}

async function claimPendingTorrentPrompts() {
  if (isClaimingPendingPrompts) return;
  isClaimingPendingPrompts = true;
  try {
    if (initialSettingsReady) {
      await initialSettingsReady;
    }
    const res = await fetch("/api/torrents/pending-prompts/claim", { method: "POST" });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const rawList = Array.isArray(data.prompts) ? data.prompts : [];
    const items = rawList.map(decodeExternalPromptItem).filter(Boolean);
    if (items.length > 0) {
      await enqueueOrOpenAddOptions(items);
    }
  } catch (e) {
    console.error("Failed to claim external torrent prompts", e);
  } finally {
    isClaimingPendingPrompts = false;
  }
}

async function openAddOptionsDialog({ type, magnetURI, file }, { keepQueue = false } = {}) {
  abortAddOptionsInspect();
  if (!keepQueue) {
    pendingAddQueue = [];
    pendingAddTotal = 1;
  }
  updateAddOptionsQueueHeader();
  const source = { type, magnetURI, file, info: null };
  pendingAddSource = source;

  if (type === "magnet") {
    const hint = parseMagnetPreviewHint(magnetURI);
    addOptionsName.textContent = hint.name;
    addOptionsMeta.textContent = hint.meta;
  } else {
    addOptionsName.textContent = file?.name || "Torrent";
    addOptionsMeta.textContent = file?.size ? formatBytes(file.size) : "";
  }

  addOptionsPath.value = serverSettings.downloadDir || "";
  addOptionsTag.value = "";
  if (addOptionsPriority) addOptionsPriority.value = "normal";
  if (addOptionsDownLimit) addOptionsDownLimit.value = "";
  if (addOptionsDownUnit) addOptionsDownUnit.value = "mb";
  if (addOptionsUpLimit) addOptionsUpLimit.value = "";
  if (addOptionsUpUnit) addOptionsUpUnit.value = "mb";
  addOptionsPaused.checked = false;
  addOptionsSequential.checked = false;
  addOptionsFilesList.innerHTML = "";
  if (addOptionsSelectedSummary) addOptionsSelectedSummary.textContent = "";

  modalAddOptions.classList.add("active");
  await runAddOptionsInspect(source);
}

document.getElementById("btn-browse-add-dir").addEventListener("click", (e) => {
  browseDirectory(addOptionsPath, e.currentTarget);
});

addOptionsFilesList.addEventListener("change", (e) => {
  if (e.target?.classList?.contains("add-file-checkbox")) {
    const row = e.target.closest(".add-file-row");
    const sel = row?.querySelector(".add-file-priority");
    if (sel) {
      sel.value = e.target.checked ? (sel.value === "skip" ? "normal" : sel.value) : "skip";
    }
    updateAddOptionsSelectionSummary();
  } else if (e.target?.classList?.contains("add-file-priority")) {
    const row = e.target.closest(".add-file-row");
    const cb = row?.querySelector(".add-file-checkbox");
    if (cb) {
      cb.checked = e.target.value !== "skip";
    }
    updateAddOptionsSelectionSummary();
  }
});

if (btnRetryAddPreview) {
  btnRetryAddPreview.addEventListener("click", () => {
    if (pendingAddSource) {
      runAddOptionsInspect(pendingAddSource);
    }
  });
}

document.getElementById("btn-add-files-all").addEventListener("click", () => {
  addOptionsFilesList.querySelectorAll(".add-file-checkbox").forEach((cb) => {
    cb.checked = true;
  });
  addOptionsFilesList.querySelectorAll(".add-file-priority").forEach((sel) => {
    if (sel.value === "skip") sel.value = "normal";
  });
  updateAddOptionsSelectionSummary();
});

document.getElementById("btn-add-files-none").addEventListener("click", () => {
  addOptionsFilesList.querySelectorAll(".add-file-checkbox").forEach((cb) => {
    cb.checked = false;
  });
  addOptionsFilesList.querySelectorAll(".add-file-priority").forEach((sel) => {
    sel.value = "skip";
  });
  updateAddOptionsSelectionSummary();
});

function closeAddOptionsModal() {
  abortAddOptionsInspect();
  modalAddOptions.classList.remove("active");
  pendingAddSource = null;
  pendingAddQueue = [];
  pendingAddTotal = 0;
}

document.getElementById("modal-add-options-close").addEventListener("click", closeAddOptionsModal);
document.getElementById("modal-add-options-cancel").addEventListener("click", closeAddOptionsModal);

function collectAddOptionsPayload(includeFileSelections = true) {
  const rawPath = addOptionsPath.value.trim();
  const downLimit = readLimitInputKbps(addOptionsDownLimit, addOptionsDownUnit);
  const upLimit = readLimitInputKbps(addOptionsUpLimit, addOptionsUpUnit);
  const opts = {
    savePath: rawPath === (serverSettings.downloadDir || "") ? "" : rawPath,
    tag: addOptionsTag.value.trim(),
    priority: addOptionsPriority?.value || "normal",
    ...(downLimit > 0 ? { downloadLimit: downLimit } : {}),
    ...(upLimit > 0 ? { uploadLimit: upLimit } : {}),
    paused: addOptionsPaused.checked,
    sequential: addOptionsSequential.checked
  };
  if (includeFileSelections) {
    const deselectedFiles = [];
    const filePriorities = {};
    addOptionsFilesList.querySelectorAll(".add-file-checkbox").forEach((cb) => {
      const idx = parseInt(cb.dataset.index, 10);
      if (!Number.isInteger(idx)) return;
      const row = cb.closest(".add-file-row");
      const prioSel = row?.querySelector(".add-file-priority");
      const prio = cb.checked ? (prioSel?.value || "normal") : "skip";
      if (!cb.checked || prio === "skip") {
        deselectedFiles.push(idx);
      } else if (prio === "high" || prio === "low") {
        filePriorities[idx] = prio;
      }
    });
    opts.deselectedFiles = deselectedFiles;
    if (Object.keys(filePriorities).length > 0) {
      opts.filePriorities = filePriorities;
    }
  }
  return opts;
}

document.getElementById("modal-add-options-submit").addEventListener("click", async (e) => {
  if (!pendingAddSource) return;
  const source = pendingAddSource;
  abortAddOptionsInspect();
  const submitBtn = e.currentTarget;
  submitBtn.disabled = true;

  const opts = collectAddOptionsPayload(true);

  try {
    if (source.type === "magnet") {
      await submitMagnetDirect(source.magnetURI, opts);
    } else {
      await submitFileDirect(source.file, opts);
    }
    if (pendingAddQueue.length > 0) {
      const nextItem = pendingAddQueue.shift();
      flashStatus(`Torrent added (${pendingAddQueue.length + 1} remaining)`);
      await openAddOptionsDialog(nextItem, { keepQueue: true });
    } else {
      closeAddOptionsModal();
      flashStatus("Torrent added");
    }
  } catch (err) {
    alert("Failed to add torrent: " + err.message);
  } finally {
    submitBtn.disabled = false;
  }
});

if (btnAddAllRemaining) {
  btnAddAllRemaining.addEventListener("click", async () => {
    if (!pendingAddSource) return;
    const current = pendingAddSource;
    const rest = [...pendingAddQueue];
    abortAddOptionsInspect();
    btnAddAllRemaining.disabled = true;
    const submitBtn = document.getElementById("modal-add-options-submit");
    if (submitBtn) submitBtn.disabled = true;

    const currentOpts = collectAddOptionsPayload(true);
    const sharedOpts = collectAddOptionsPayload(false);
    closeAddOptionsModal();

    let added = 0;
    const errors = [];
    const batch = [{ item: current, opts: currentOpts }, ...rest.map((item) => ({ item, opts: sharedOpts }))];
    await Promise.all(
      batch.map(async ({ item, opts }) => {
        try {
          if (item.type === "magnet") {
            await submitMagnetDirect(item.magnetURI, opts);
          } else {
            await submitFileDirect(item.file, opts);
          }
          added += 1;
        } catch (err) {
          errors.push(err.message);
        }
      })
    );
    btnAddAllRemaining.disabled = false;
    if (submitBtn) submitBtn.disabled = false;
    if (errors.length > 0) {
      alert(`Added ${added} torrent(s). Some failed:\n${errors.join("\n")}`);
    } else {
      flashStatus(`Added ${added} torrents`);
    }
  });
}

// Per-Torrent Speed Limits Modal
const modalLimits = document.getElementById("modal-limits");
const limitsModalName = document.getElementById("limits-modal-name");
const limitsModalDown = document.getElementById("limits-modal-down");
const limitsModalDownUnit = document.getElementById("limits-modal-down-unit");
const limitsModalUp = document.getElementById("limits-modal-up");
const limitsModalUpUnit = document.getElementById("limits-modal-up-unit");

function syncModalLimitPresetHighlights() {
  const downKbps = readLimitInputKbps(limitsModalDown, limitsModalDownUnit);
  const upKbps = readLimitInputKbps(limitsModalUp, limitsModalUpUnit);
  document.querySelectorAll('#modal-limits .modal-limit-preset[data-target="down"]').forEach((btn) => {
    btn.classList.toggle("active", parseInt(btn.dataset.kbps, 10) === downKbps);
  });
  document.querySelectorAll('#modal-limits .modal-limit-preset[data-target="up"]').forEach((btn) => {
    btn.classList.toggle("active", parseInt(btn.dataset.kbps, 10) === upKbps);
  });
}

function openLimitsModal(hashesOrOne) {
  const list = Array.isArray(hashesOrOne) ? hashesOrOne : [hashesOrOne];
  if (list.length === 0) return;
  limitsModalHashes = list;
  if (list.length === 1) {
    const t = torrents.find((item) => item.infoHash === list[0]);
    limitsModalName.textContent = t?.name || "torrent";
    setLimitFieldFromKbps(t?.downloadLimit ?? -1, limitsModalDown, limitsModalDownUnit, "mb");
    setLimitFieldFromKbps(t?.uploadLimit ?? -1, limitsModalUp, limitsModalUpUnit, "mb");
  } else {
    limitsModalName.textContent = `${list.length} selected torrents`;
    setLimitFieldFromKbps(-1, limitsModalDown, limitsModalDownUnit, "mb");
    setLimitFieldFromKbps(-1, limitsModalUp, limitsModalUpUnit, "mb");
  }
  syncModalLimitPresetHighlights();
  modalLimits.classList.add("active");
  limitsModalDown.focus();
  limitsModalDown.select();
}

async function applyLimitsModalValues(downloadLimit, uploadLimit) {
  if (limitsModalHashes.length === 0) return;
  const targets = [...limitsModalHashes];
  limitsModalHashes = [];
  modalLimits.classList.remove("active");
  await runBulkAction(targets, (hash) =>
    fetch(`/api/torrents/${hash}/limits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ downloadLimit, uploadLimit })
    })
  );
  const dText = downloadLimit > 0 ? formatLimitKbps(downloadLimit) : "\u221E";
  const uText = uploadLimit > 0 ? formatLimitKbps(uploadLimit) : "\u221E";
  flashStatus(`Torrent limits: \u2193 ${dText} / \u2191 ${uText}`);
}

if (btnEditDetailLimits) {
  btnEditDetailLimits.addEventListener("click", () => {
    const selectedList = getSelectedTorrentsList();
    if (selectedList.length > 0) {
      openLimitsModal(selectedList.map((t) => t.infoHash));
    } else if (selectedHash) {
      openLimitsModal([selectedHash]);
    }
  });
}

document.getElementById("modal-limits-close")?.addEventListener("click", () => {
  modalLimits.classList.remove("active");
  limitsModalHashes = [];
});
document.getElementById("modal-limits-cancel")?.addEventListener("click", () => {
  modalLimits.classList.remove("active");
  limitsModalHashes = [];
});
document.getElementById("modal-limits-reset")?.addEventListener("click", () => applyLimitsModalValues(-1, -1));
document.getElementById("modal-limits-save")?.addEventListener("click", () => {
  const down = readLimitInputKbps(limitsModalDown, limitsModalDownUnit);
  const up = readLimitInputKbps(limitsModalUp, limitsModalUpUnit);
  applyLimitsModalValues(down, up);
});
modalLimits?.addEventListener("click", (e) => {
  const btn = e.target.closest(".modal-limit-preset");
  if (!btn) return;
  const kbps = parseInt(btn.dataset.kbps, 10);
  if (btn.dataset.target === "down") {
    setLimitFieldFromKbps(kbps, limitsModalDown, limitsModalDownUnit, "mb");
  } else if (btn.dataset.target === "up") {
    setLimitFieldFromKbps(kbps, limitsModalUp, limitsModalUpUnit, "mb");
  }
  syncModalLimitPresetHighlights();
});
[limitsModalDown, limitsModalDownUnit, limitsModalUp, limitsModalUpUnit].forEach((el) => {
  el?.addEventListener("input", syncModalLimitPresetHighlights);
  el?.addEventListener("change", syncModalLimitPresetHighlights);
});

// Global Speed Limit Status Bar Popover
const speedLimitPopover = document.getElementById("speed-limit-popover");
const statusDownLimitBtn = document.getElementById("status-down-limit-btn");
const statusUpLimitBtn = document.getElementById("status-up-limit-btn");
const popoverDownLimit = document.getElementById("popover-down-limit");
const popoverDownUnit = document.getElementById("popover-down-unit");
const popoverUpLimit = document.getElementById("popover-up-limit");
const popoverUpUnit = document.getElementById("popover-up-unit");
const popoverScheduleNote = document.getElementById("popover-schedule-note");

function populateSpeedLimitInputs() {
  setLimitFieldFromKbps(effectiveLimits.maxDownloadSpeed, popoverDownLimit, popoverDownUnit, "mb");
  setLimitFieldFromKbps(effectiveLimits.maxUploadSpeed, popoverUpLimit, popoverUpUnit, "mb");

  const syncPresetHighlight = (target, currentKbps) => {
    speedLimitPopover?.querySelectorAll(`.speed-presets[data-target="${target}"] .speed-preset-btn`).forEach((btn) => {
      const presetKbps = parseInt(btn.dataset.kbps, 10);
      btn.classList.toggle("active", presetKbps === (currentKbps > 0 ? currentKbps : -1));
    });
  };
  syncPresetHighlight("down", effectiveLimits.maxDownloadSpeed);
  syncPresetHighlight("up", effectiveLimits.maxUploadSpeed);

  if (popoverScheduleNote) {
    popoverScheduleNote.textContent = effectiveLimits.schedulerActive
      ? "Bandwidth Scheduler alt window active right now"
      : "Supports MB/s, KB/s, or Mbps";
  }
}

function openSpeedLimitPopover(focusSide = "down") {
  if (!speedLimitPopover) return;
  populateSpeedLimitInputs();
  speedLimitPopover.classList.add("active");
  if (focusSide === "up" && popoverUpLimit) {
    popoverUpLimit.focus();
    popoverUpLimit.select();
  } else if (popoverDownLimit) {
    popoverDownLimit.focus();
    popoverDownLimit.select();
  }
}

function closeSpeedLimitPopover() {
  speedLimitPopover?.classList.remove("active");
}

async function saveGlobalSpeedLimits({ maxDownloadSpeed, maxUploadSpeed }) {
  const payload = {};
  if (maxDownloadSpeed !== undefined) payload.maxDownloadSpeed = maxDownloadSpeed;
  if (maxUploadSpeed !== undefined) payload.maxUploadSpeed = maxUploadSpeed;
  const res = await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (res.ok) {
    serverSettings = await res.json();
    applyGlobalLimitsState({
      maxDownloadSpeed: serverSettings.maxDownloadSpeed ?? -1,
      maxUploadSpeed: serverSettings.maxUploadSpeed ?? -1,
      activeDownloadLimit: serverSettings.schedulerActive
        ? (serverSettings.scheduler?.altDownloadSpeed ?? -1)
        : (serverSettings.maxDownloadSpeed ?? -1),
      activeUploadLimit: serverSettings.schedulerActive
        ? (serverSettings.scheduler?.altUploadSpeed ?? -1)
        : (serverSettings.maxUploadSpeed ?? -1),
      schedulerActive: Boolean(serverSettings.schedulerActive)
    });
    populateSpeedLimitInputs();
    const dStr = effectiveLimits.maxDownloadSpeed > 0 ? formatLimitKbps(effectiveLimits.maxDownloadSpeed) : "\u221E";
    const uStr = effectiveLimits.maxUploadSpeed > 0 ? formatLimitKbps(effectiveLimits.maxUploadSpeed) : "\u221E";
    flashStatus(`Global limits: \u2193 ${dStr} / \u2191 ${uStr}`);
  }
}

const bindStatusLimitTrigger = (btnEl, side) => {
  if (!btnEl) return;
  btnEl.addEventListener("click", (e) => {
    e.stopPropagation();
    if (speedLimitPopover?.classList.contains("active")) {
      closeSpeedLimitPopover();
    } else {
      openSpeedLimitPopover(side);
    }
  });
  btnEl.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openSpeedLimitPopover(side);
  });
};
bindStatusLimitTrigger(statusDownLimitBtn, "down");
bindStatusLimitTrigger(statusUpLimitBtn, "up");

document.getElementById("speed-popover-close")?.addEventListener("click", closeSpeedLimitPopover);
document.getElementById("btn-popover-limits-apply")?.addEventListener("click", async () => {
  const maxDownloadSpeed = readLimitInputKbps(popoverDownLimit, popoverDownUnit);
  const maxUploadSpeed = readLimitInputKbps(popoverUpLimit, popoverUpUnit);
  await saveGlobalSpeedLimits({ maxDownloadSpeed, maxUploadSpeed });
  closeSpeedLimitPopover();
});

speedLimitPopover?.addEventListener("click", async (e) => {
  const presetBtn = e.target.closest(".speed-preset-btn");
  if (!presetBtn) return;
  const group = presetBtn.closest(".speed-presets")?.dataset.target;
  const kbps = parseInt(presetBtn.dataset.kbps, 10);
  if (group === "down") {
    await saveGlobalSpeedLimits({ maxDownloadSpeed: kbps });
  } else if (group === "up") {
    await saveGlobalSpeedLimits({ maxUploadSpeed: kbps });
  }
});

window.addEventListener("click", (e) => {
  if (speedLimitPopover?.classList.contains("active") && !e.target.closest("#speed-limit-popover") && !e.target.closest(".status-speed-btn")) {
    closeSpeedLimitPopover();
  }
});

// Set Tag Modal (supports single or multi-select)
const modalTag = document.getElementById("modal-tag");
const tagModalName = document.getElementById("tag-modal-name");
const tagModalInput = document.getElementById("tag-modal-input");

function openTagModal(hashesOrOne) {
  const list = Array.isArray(hashesOrOne) ? hashesOrOne : [hashesOrOne];
  if (list.length === 0) return;
  tagModalHashes = list;
  if (list.length === 1) {
    const t = torrents.find((item) => item.infoHash === list[0]);
    tagModalName.textContent = t?.name || "torrent";
    tagModalInput.value = t?.tag || "";
  } else {
    tagModalName.textContent = `${list.length} selected torrents`;
    tagModalInput.value = "";
  }
  modalTag.classList.add("active");
  tagModalInput.focus();
  tagModalInput.select();
}

async function applyTagModalValue(tagValue) {
  if (tagModalHashes.length === 0) return;
  const targets = [...tagModalHashes];
  tagModalHashes = [];
  modalTag.classList.remove("active");
  await runBulkAction(targets, (hash) =>
    fetch(`/api/torrents/${hash}/tag`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag: tagValue })
    })
  );
  flashStatus(tagValue ? `Tag set: ${tagValue}` : "Tag cleared");
}

document.getElementById("modal-tag-close").addEventListener("click", () => {
  modalTag.classList.remove("active");
  tagModalHashes = [];
});
document.getElementById("modal-tag-clear").addEventListener("click", () => applyTagModalValue(""));
document.getElementById("modal-tag-save").addEventListener("click", () => applyTagModalValue(tagModalInput.value.trim()));

// Modals: Add Magnet
document.getElementById("btn-add-magnet").addEventListener("click", () => {
  magnetInput.value = "";
  modalMagnet.classList.add("active");
  magnetInput.focus();
});

document.getElementById("modal-magnet-close").addEventListener("click", () => {
  modalMagnet.classList.remove("active");
});
document.getElementById("modal-magnet-cancel").addEventListener("click", () => {
  modalMagnet.classList.remove("active");
});

document.getElementById("modal-magnet-submit").addEventListener("click", async () => {
  const entries = magnetInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (entries.length === 0) return;
  modalMagnet.classList.remove("active");
  if (serverSettings.showAddDialog !== false) {
    await openAddOptionsQueue(entries.map((magnetURI) => ({ type: "magnet", magnetURI })));
    return;
  }
  const errors = [];
  await Promise.all(
    entries.map((magnetURI) =>
      submitMagnetDirect(magnetURI).catch((e) => errors.push(e.message))
    )
  );
  if (errors.length > 0) {
    alert("Failed to add magnet link(s): " + errors.join("\n"));
  } else {
    flashStatus(entries.length > 1 ? `Added ${entries.length} torrents` : "Torrent added");
  }
});

// File Upload (supports selecting multiple .torrent files at once)
document.getElementById("btn-add-file").addEventListener("click", () => {
  fileInput.value = "";
  fileInput.click();
});

fileInput.addEventListener("change", async () => {
  if (!fileInput.files || fileInput.files.length === 0) return;
  const files = Array.from(fileInput.files);
  if (serverSettings.showAddDialog !== false) {
    await openAddOptionsQueue(files.map((file) => ({ type: "file", file })));
    return;
  }
  const errors = [];
  await Promise.all(files.map((file) => submitFileDirect(file).catch((e) => errors.push(e.message))));
  if (errors.length > 0) {
    alert("Failed to upload torrent file(s): " + errors.join("\n"));
  } else {
    flashStatus(files.length > 1 ? `Added ${files.length} torrents` : "Torrent added");
  }
});

// Drag & Drop (supports dropping multiple .torrent files)
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  if (!e.dataTransfer.files || e.dataTransfer.files.length === 0) return;
  const torrentFiles = Array.from(e.dataTransfer.files).filter((f) => f.name.endsWith(".torrent"));
  if (torrentFiles.length === 0) return;
  if (serverSettings.showAddDialog !== false) {
    await openAddOptionsQueue(torrentFiles.map((file) => ({ type: "file", file })));
    return;
  }
  await Promise.all(
    torrentFiles.map((file) => submitFileDirect(file).catch((err) => alert("Failed to add torrent: " + err.message)))
  );
});

// Delete Modal (supports single or multi-select)
btnDelete.addEventListener("click", () => {
  const selectedList = getSelectedTorrentsList();
  if (selectedList.length === 0) return;
  pendingDeleteHashes = selectedList.map((t) => t.infoHash);
  deleteTorrentName.textContent =
    selectedList.length === 1 ? selectedList[0].name : `${selectedList.length} selected torrents`;
  deleteFilesCheckbox.checked = false;
  modalDelete.classList.add("active");
});

document.getElementById("modal-delete-close").addEventListener("click", () => {
  modalDelete.classList.remove("active");
  pendingDeleteHashes = [];
});
document.getElementById("modal-delete-cancel").addEventListener("click", () => {
  modalDelete.classList.remove("active");
  pendingDeleteHashes = [];
});

document.getElementById("modal-delete-submit").addEventListener("click", async () => {
  if (pendingDeleteHashes.length === 0) return;
  const targets = [...pendingDeleteHashes];
  const deleteFiles = deleteFilesCheckbox.checked;
  pendingDeleteHashes = [];
  modalDelete.classList.remove("active");
  try {
    await Promise.all(
      targets.map(async (hash) => {
        const res = await fetch(`/api/torrents/${hash}?deleteFiles=${deleteFiles}`, { method: "DELETE" });
        if (res.ok) {
          selectedHashes.delete(hash);
          if (selectedHash === hash) selectedHash = null;
        }
      })
    );
    fetchTorrents();
  } catch (e) {
    alert("Failed to remove torrent: " + e.message);
  }
});

// Tabbed Settings Modal
const modalSettings = document.getElementById("modal-settings");
const settingsDownloadDir = document.getElementById("settings-download-dir");
const settingsShowAddDialog = document.getElementById("settings-show-add-dialog");
const settingsAutoTagSubfolder = document.getElementById("settings-auto-tag-subfolder");
const settingsIncompleteDirEnabled = document.getElementById("settings-incomplete-dir-enabled");
const settingsIncompleteDir = document.getElementById("settings-incomplete-dir");
const settingsWatchFolderEnabled = document.getElementById("settings-watch-folder-enabled");
const settingsWatchFolderPath = document.getElementById("settings-watch-folder-path");
const settingsWatchFolderAction = document.getElementById("settings-watch-folder-action");
const settingsWatchFolderTag = document.getElementById("settings-watch-folder-tag");
const settingsLoggingEnabled = document.getElementById("settings-logging-enabled");
const settingsLoggingLevel = document.getElementById("settings-logging-level");
const settingsLogsPath = document.getElementById("settings-logs-path");
const settingsDownSpeed = document.getElementById("settings-down-speed");
const settingsDownUnit = document.getElementById("settings-down-unit");
const settingsUpSpeed = document.getElementById("settings-up-speed");
const settingsUpUnit = document.getElementById("settings-up-unit");
const settingsMaxConns = document.getElementById("settings-max-conns");
const settingsMaxActiveDownloads = document.getElementById("settings-max-active-downloads");
const settingsSeedRatioLimit = document.getElementById("settings-seed-ratio-limit");
const settingsSchedulerEnabled = document.getElementById("settings-scheduler-enabled");
const settingsSchedulerStart = document.getElementById("settings-scheduler-start");
const settingsSchedulerEnd = document.getElementById("settings-scheduler-end");
const settingsSchedulerDown = document.getElementById("settings-scheduler-down");
const settingsSchedulerUp = document.getElementById("settings-scheduler-up");
const settingsSchedulerDaysEl = document.getElementById("settings-scheduler-days");
const settingsMultiNetwork = document.getElementById("settings-multi-network");
const settingsAutoStopSeeding = document.getElementById("settings-auto-stop-seeding");
const settingsNotificationsEnabled = document.getElementById("settings-notifications-enabled");
const settingsPreventSleep = document.getElementById("settings-prevent-sleep");
const settingsOnCompleteAction = document.getElementById("settings-on-complete-action");
const settingsInterfacesList = document.getElementById("settings-interfaces-list");
const settingsColumnsList = document.getElementById("settings-columns-list");
const uiThemeSelect = document.getElementById("ui-theme");
const uiThemeResolvedHint = document.getElementById("ui-theme-resolved-hint");
const uiDensitySelect = document.getElementById("ui-density");
const uiSpeedUnitSelect = document.getElementById("ui-speed-unit");
const uiShowSidebarCheck = document.getElementById("ui-show-sidebar");
const uiShowDetailsCheck = document.getElementById("ui-show-details");
const btnResetLayout = document.getElementById("btn-reset-layout");
const settingsAutoCheckUpdates = document.getElementById("settings-auto-check-updates");
const statusUpdatePill = document.getElementById("status-update-pill");
const statusUpdateBadge = document.getElementById("status-update-badge");
const updateBanner = document.getElementById("update-banner");
const updateBannerMsg = document.getElementById("update-banner-msg");
const btnUpdateAction = document.getElementById("btn-update-action");
const btnUpdateDetails = document.getElementById("btn-update-details");
const btnUpdateDismiss = document.getElementById("btn-update-dismiss");
const updateCurrentVersionEl = document.getElementById("update-current-version");
const updateStatusSubEl = document.getElementById("update-status-sub");
const updateStatusTitleEl = document.getElementById("update-status-title");
const updateAssetInfoEl = document.getElementById("update-asset-info");
const btnCheckUpdates = document.getElementById("btn-check-updates");
const btnUpdateInstallAction = document.getElementById("btn-update-install-action");
const updateProgressWrap = document.getElementById("update-progress-wrap");
const updateProgressFill = document.getElementById("update-progress-fill");
const updateProgressText = document.getElementById("update-progress-text");
const updateReleaseNotesEl = document.getElementById("update-release-notes");
let latestUpdateState = null;
let updateBannerDismissedVersion = "";
let defaultDownloadDir = "downloads";

function applyUpdateState(state) {
  if (!state || typeof state !== "object") return;
  const prevStatus = latestUpdateState?.status;
  latestUpdateState = state;
  const curVer = state.currentVersion ? `v${state.currentVersion}` : "MicroTorrent";
  const newVer = state.latestVersion ? `v${state.latestVersion}` : "";

  if (updateCurrentVersionEl) {
    updateCurrentVersionEl.textContent = `Current Version: ${curVer}`;
  }

  if (statusUpdateBadge) {
    if (state.status === "downloaded") {
      statusUpdateBadge.textContent = `Install ${newVer}`;
      statusUpdateBadge.style.color = "var(--accent-green)";
    } else if (state.status === "downloading") {
      statusUpdateBadge.textContent = `Updating ${state.downloadProgress || 0}%`;
      statusUpdateBadge.style.color = "var(--accent-blue)";
    } else if (state.status === "available") {
      statusUpdateBadge.textContent = `Update ${newVer}`;
      statusUpdateBadge.style.color = "var(--accent-blue)";
    } else {
      statusUpdateBadge.textContent = curVer;
      statusUpdateBadge.style.color = "var(--text-secondary)";
    }
  }

  if (updateBanner && updateBannerMsg && btnUpdateAction) {
    const showBanner =
      ["available", "downloading", "downloaded"].includes(state.status) &&
      updateBannerDismissedVersion !== state.latestVersion;
    updateBanner.style.display = showBanner ? "flex" : "none";
    if (state.status === "downloaded") {
      updateBannerMsg.textContent = `MicroTorrent ${newVer} is ready to install.`;
      btnUpdateAction.textContent = "Install & Restart";
      btnUpdateAction.disabled = false;
    } else if (state.status === "downloading") {
      updateBannerMsg.textContent = `Downloading MicroTorrent ${newVer} (${state.downloadProgress || 0}%)...`;
      btnUpdateAction.textContent = `Downloading ${state.downloadProgress || 0}%`;
      btnUpdateAction.disabled = true;
    } else if (state.status === "available") {
      updateBannerMsg.textContent = `MicroTorrent ${newVer} is available on GitHub!`;
      btnUpdateAction.textContent = state.assetUrl ? "Download Update" : "View Details";
      btnUpdateAction.disabled = false;
    }
  }

  if (updateStatusTitleEl && updateAssetInfoEl && btnUpdateInstallAction) {
    const sizeText = state.assetSize ? ` (${formatBytes(state.assetSize)})` : "";
    if (state.status === "checking") {
      updateStatusTitleEl.textContent = "Checking GitHub Releases...";
      updateAssetInfoEl.textContent = "";
      btnUpdateInstallAction.style.display = "none";
    } else if (state.status === "up-to-date") {
      updateStatusTitleEl.textContent = `You are on the latest version (${curVer})`;
      updateAssetInfoEl.textContent = state.checkedAt ? `Last checked ${new Date(state.checkedAt).toLocaleTimeString()}` : "";
      btnUpdateInstallAction.style.display = "none";
    } else if (state.status === "available") {
      updateStatusTitleEl.textContent = `Update available: ${state.releaseName || newVer}`;
      updateAssetInfoEl.textContent = state.assetName ? `Installer: ${state.assetName}${sizeText}` : "No matching binary asset attached to this release.";
      btnUpdateInstallAction.style.display = state.assetUrl ? "inline-flex" : "none";
      btnUpdateInstallAction.textContent = "Download Update";
      btnUpdateInstallAction.disabled = false;
    } else if (state.status === "downloading") {
      updateStatusTitleEl.textContent = `Downloading ${newVer}...`;
      updateAssetInfoEl.textContent = `${formatBytes(state.downloadedBytes || 0)} / ${formatBytes(state.totalBytes || state.assetSize || 0)}`;
      btnUpdateInstallAction.style.display = "inline-flex";
      btnUpdateInstallAction.textContent = `Downloading (${state.downloadProgress || 0}%)`;
      btnUpdateInstallAction.disabled = true;
    } else if (state.status === "downloaded") {
      updateStatusTitleEl.textContent = `Update ${newVer} downloaded and verified`;
      updateAssetInfoEl.textContent = state.assetName ? `Ready: ${state.assetName}${sizeText}` : "Ready to install";
      btnUpdateInstallAction.style.display = "inline-flex";
      btnUpdateInstallAction.textContent = "Install & Restart";
      btnUpdateInstallAction.disabled = false;
    } else if (state.status === "installing") {
      updateStatusTitleEl.textContent = `Launching ${newVer} installer...`;
      updateAssetInfoEl.textContent = "MicroTorrent will close shortly to complete installation.";
      btnUpdateInstallAction.style.display = "inline-flex";
      btnUpdateInstallAction.textContent = "Installing...";
      btnUpdateInstallAction.disabled = true;
    } else if (state.status === "error") {
      updateStatusTitleEl.textContent = "Update check/download error";
      updateAssetInfoEl.textContent = state.error || "Could not reach GitHub Releases.";
      btnUpdateInstallAction.style.display = state.assetUrl ? "inline-flex" : "none";
      btnUpdateInstallAction.textContent = "Retry Download";
      btnUpdateInstallAction.disabled = false;
    } else {
      updateStatusTitleEl.textContent = `Current version: ${curVer}`;
      updateAssetInfoEl.textContent = "Click Check for Updates to check GitHub Releases.";
      btnUpdateInstallAction.style.display = "none";
    }
  }

  if (updateProgressWrap && updateProgressFill && updateProgressText) {
    const showProg = state.status === "downloading" || state.status === "downloaded";
    updateProgressWrap.style.display = showProg ? "block" : "none";
    const pct = state.status === "downloaded" ? 100 : (state.downloadProgress || 0);
    updateProgressFill.style.width = `${pct}%`;
    updateProgressText.textContent = `${pct}%`;
  }

  if (updateReleaseNotesEl) {
    if (state.releaseNotes) {
      updateReleaseNotesEl.style.display = "block";
      updateReleaseNotesEl.textContent = state.releaseNotes;
    } else {
      updateReleaseNotesEl.style.display = "none";
      updateReleaseNotesEl.textContent = "";
    }
  }

  if (btnCheckUpdates) {
    btnCheckUpdates.disabled = state.status === "checking" || state.status === "downloading" || state.status === "installing";
  }

  if (prevStatus !== "downloaded" && state.status === "downloaded") {
    flashStatus(`Update ${newVer} ready to install`);
  }
}

async function fetchInitialUpdateStatus() {
  try {
    const res = await fetch("/api/updates/status");
    if (res.ok) applyUpdateState(await res.json());
  } catch {}
}

async function triggerUpdateCheck() {
  if (btnCheckUpdates) btnCheckUpdates.disabled = true;
  applyUpdateState({ ...(latestUpdateState || {}), status: "checking", error: "" });
  try {
    const res = await fetch("/api/updates/check", { method: "POST" });
    if (res.ok) {
      const state = await res.json();
      updateBannerDismissedVersion = "";
      applyUpdateState(state);
      if (state.status === "up-to-date") {
        flashStatus(`MicroTorrent v${state.currentVersion} is up to date`);
      } else if (state.status === "available") {
        flashStatus(`Update v${state.latestVersion} available`);
      }
    }
  } catch (e) {
    flashStatus(`Update check failed: ${e.message}`);
  }
}

async function triggerUpdateDownloadOrInstall() {
  const status = latestUpdateState?.status;
  if (status === "downloaded") {
    applyUpdateState({ ...latestUpdateState, status: "installing" });
    try {
      const res = await fetch("/api/updates/install", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (data.state) applyUpdateState(data.state);
      if (!res.ok) flashStatus(data.error || "Install failed");
    } catch (e) {
      flashStatus(`Install failed: ${e.message}`);
    }
    return;
  }

  if (!latestUpdateState?.assetUrl) {
    openSettingsModal("updates");
    return;
  }

  try {
    const res = await fetch("/api/updates/download", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (data.state) applyUpdateState(data.state);
    if (!res.ok) flashStatus(data.error || "Download failed");
  } catch (e) {
    flashStatus(`Download failed: ${e.message}`);
  }
}

function renderSettingsColumnsList() {
  if (!settingsColumnsList) return;
  settingsColumnsList.innerHTML = draftColumnsConfig
    .map((col, idx) => {
      const def = COLUMNS_DEF[col.id];
      if (!def) return "";
      const disableCheck = col.id === "name" ? " disabled" : "";
      const disableUp = idx === 0 ? " disabled" : "";
      const disableDown = idx === draftColumnsConfig.length - 1 ? " disabled" : "";
      return `
        <div class="column-config-row" data-idx="${idx}">
          <label class="column-config-left">
            <input type="checkbox" class="draft-col-visible" data-idx="${idx}"${col.visible ? " checked" : ""}${disableCheck}>
            <span>${escapeHtml(def.label)}</span>
          </label>
          <div style="display:flex; gap: 4px;">
            <button type="button" class="btn draft-col-move" data-idx="${idx}" data-dir="-1" style="padding: 1px 7px; font-size: 11px;"${disableUp}>&#x25B2;</button>
            <button type="button" class="btn draft-col-move" data-idx="${idx}" data-dir="1" style="padding: 1px 7px; font-size: 11px;"${disableDown}>&#x25BC;</button>
          </div>
        </div>
      `;
    })
    .join("");
}

if (settingsColumnsList) {
  settingsColumnsList.addEventListener("change", (e) => {
    const cb = e.target.closest(".draft-col-visible");
    if (!cb) return;
    const idx = parseInt(cb.dataset.idx, 10);
    if (draftColumnsConfig[idx] && draftColumnsConfig[idx].id !== "name") {
      draftColumnsConfig[idx].visible = cb.checked;
    }
  });

  settingsColumnsList.addEventListener("click", (e) => {
    const btn = e.target.closest(".draft-col-move");
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    const dir = parseInt(btn.dataset.dir, 10);
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= draftColumnsConfig.length) return;
    const temp = draftColumnsConfig[idx];
    draftColumnsConfig[idx] = draftColumnsConfig[targetIdx];
    draftColumnsConfig[targetIdx] = temp;
    renderSettingsColumnsList();
  });
}

document.getElementById("btn-reset-columns").addEventListener("click", () => {
  draftColumnsConfig = getDefaultColumnsConfig();
  renderSettingsColumnsList();
});

function switchSettingsTab(tabName) {
  document.querySelectorAll(".settings-tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.stab === tabName);
  });
  document.querySelectorAll(".settings-pane").forEach((pane) => {
    pane.style.display = pane.id === `stab-${tabName}` ? "block" : "none";
  });
}

document.querySelectorAll(".settings-tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchSettingsTab(btn.dataset.stab));
});

async function loadInterfacesChecklist(selectedNames) {
  try {
    const res = await fetch("/api/network/interfaces");
    const network = await res.json();
    const interfaces = network.interfaces || [];
    const selectedSet = new Set(
      Array.isArray(selectedNames) ? selectedNames : (network.selectedInterfaces || [])
    );

    if (interfaces.length === 0) {
      settingsInterfacesList.innerHTML = `<div class="settings-hint">No active external network interfaces found.</div>`;
      return;
    }

    settingsInterfacesList.innerHTML = interfaces
      .map((nic) => {
        const isAutoSelected = selectedSet.size === 0 && Boolean(nic.activeInPool);
        const checked = selectedSet.has(nic.name) || isAutoSelected ? "checked" : "";
        const ipText = nic.ipv4 || nic.ipv6 || "No IP";
        const connText = `${nic.activeConnections} active`;
        const activeTag = nic.activeInPool
          ? ` <span class="interface-kind" style="color: var(--accent-green);">${isAutoSelected ? "Default" : "Active"}</span>`
          : "";
        return `
          <label class="interface-row">
            <div class="interface-left">
              <input type="checkbox" class="nic-checkbox" value="${escapeHtml(nic.name)}" ${checked}>
              <div>
                <div class="interface-name">${escapeHtml(nic.name)} <span class="interface-kind">${escapeHtml(nic.kind)}</span>${activeTag}</div>
                <div class="settings-hint mono">${escapeHtml(ipText)}</div>
              </div>
            </div>
            <div class="interface-meta">
              <div>&#x2193; ${formatSpeed(nic.downloadSpeed)} / &#x2191; ${formatSpeed(nic.uploadSpeed)}</div>
              <div>${connText}</div>
            </div>
          </label>
        `;
      })
      .join("");
  } catch (e) {
    settingsInterfacesList.innerHTML = `<div class="settings-hint">Could not enumerate interfaces: ${escapeHtml(e.message)}</div>`;
  }
}

async function openSettingsModal(initialTab = "general") {
  try {
    const res = await fetch("/api/settings");
    const data = await res.json();
    serverSettings = data;
    if (data.defaultDownloadDir) {
      defaultDownloadDir = data.defaultDownloadDir;
    }
    settingsDownloadDir.value = data.downloadDir || "";
    settingsShowAddDialog.checked = data.showAddDialog !== false;
    settingsAutoTagSubfolder.checked = Boolean(data.autoTagSubfolder);
    settingsIncompleteDirEnabled.checked = Boolean(data.incompleteDirEnabled);
    settingsIncompleteDir.value = data.incompleteDir || "";
    settingsWatchFolderEnabled.checked = Boolean(data.watchFolderEnabled);
    settingsWatchFolderPath.value = data.watchFolderPath || "";
    settingsWatchFolderAction.value = data.watchFolderAction || "rename";
    settingsWatchFolderTag.value = data.watchFolderTag || "";
    setLimitFieldFromKbps(data.maxDownloadSpeed ?? -1, settingsDownSpeed, settingsDownUnit, "mb");
    setLimitFieldFromKbps(data.maxUploadSpeed ?? -1, settingsUpSpeed, settingsUpUnit, "mb");
    settingsMaxConns.value = data.maxConns ?? 120;
    settingsMaxActiveDownloads.value = data.maxActiveDownloads ?? 0;
    settingsSeedRatioLimit.value = data.seedRatioLimit ?? -1;

    const sched = data.scheduler || {};
    settingsSchedulerEnabled.checked = Boolean(sched.enabled);
    settingsSchedulerStart.value = sched.startTime || "09:00";
    settingsSchedulerEnd.value = sched.endTime || "18:00";
    settingsSchedulerDown.value = sched.altDownloadSpeed ?? 2048;
    settingsSchedulerUp.value = sched.altUploadSpeed ?? 512;
    const schedDays = new Set(Array.isArray(sched.days) ? sched.days : [0, 1, 2, 3, 4, 5, 6]);
    settingsSchedulerDaysEl.querySelectorAll("input[type='checkbox']").forEach((cb) => {
      cb.checked = schedDays.has(parseInt(cb.value, 10));
    });

    settingsMultiNetwork.checked = Boolean(data.multiNetworkEnabled);
    if (settingsLoggingEnabled) {
      settingsLoggingEnabled.checked = Boolean(data.loggingEnabled);
    }
    if (settingsLoggingLevel) {
      settingsLoggingLevel.value = data.loggingLevel || "INFO";
    }
    if (settingsLogsPath) {
      settingsLogsPath.textContent = data.logFile ? `File: ${data.logFile}` : "";
    }
    if (settingsAutoStopSeeding) {
      settingsAutoStopSeeding.checked = Boolean(data.autoStopOnComplete);
    }
    settingsNotificationsEnabled.checked = data.notificationsEnabled !== false;
    if (settingsAutoCheckUpdates) {
      settingsAutoCheckUpdates.checked = data.autoCheckUpdates !== false;
    }
    if (settingsPreventSleep) {
      settingsPreventSleep.value = data.preventSleep || "downloading";
    }
    settingsOnCompleteAction.value = data.onCompleteAction || "none";

    const ui = data.ui || uiPrefs;
    uiThemeSelect.value = ui.theme || "system";
    updateThemeHintText(uiThemeSelect.value);
    uiDensitySelect.value = ui.density || "comfortable";
    uiSpeedUnitSelect.value = ui.speedUnit || "bytes";
    uiShowSidebarCheck.checked = ui.showSidebar !== false;
    uiShowDetailsCheck.checked = ui.showDetailsPanel !== false;
    draftColumnsConfig = normalizeColumnsConfig(ui.columns || uiPrefs.columns).map((c) => ({ ...c }));
    renderSettingsColumnsList();

    await loadInterfacesChecklist(data.selectedInterfaces || []);
    if (latestUpdateState) applyUpdateState(latestUpdateState);
    else fetchInitialUpdateStatus();
    switchSettingsTab(initialTab);
    modalSettings.classList.add("active");
  } catch (e) {
    alert("Failed to load settings: " + e.message);
  }
}

if (uiThemeSelect) {
  uiThemeSelect.addEventListener("change", () => {
    updateThemeHintText(uiThemeSelect.value);
  });
}
if (btnResetLayout) {
  btnResetLayout.addEventListener("click", () => {
    const resetPatch = {
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      detailsHeight: DEFAULT_DETAILS_HEIGHT,
      showSidebar: true,
      showDetailsPanel: true
    };
    if (uiShowSidebarCheck) uiShowSidebarCheck.checked = true;
    if (uiShowDetailsCheck) uiShowDetailsCheck.checked = true;
    applyUiPrefs(resetPatch);
    saveUiPrefsToServer(resetPatch);
    flashStatus("Panel sizes reset to default");
  });
}

document.getElementById("btn-settings").addEventListener("click", () => openSettingsModal("general"));
if (statusLogsPill) {
  statusLogsPill.addEventListener("click", () => {
    if (uiPrefs.showDetailsPanel === false) {
      applyUiPrefs({ showDetailsPanel: true });
      saveUiPrefsToServer({ showDetailsPanel: true });
    }
    if (btnTabLogs) btnTabLogs.click();
  });
}
document.getElementById("status-network-pill").addEventListener("click", () => openSettingsModal("network"));
if (statusSchedulerPill) {
  statusSchedulerPill.addEventListener("click", () => openSettingsModal("bandwidth"));
}
if (statusCompletePill) {
  statusCompletePill.addEventListener("click", () => openSettingsModal("automation"));
}
if (statusSleepPill) {
  statusSleepPill.addEventListener("click", () => openSettingsModal("automation"));
}
if (statusUpdatePill) {
  statusUpdatePill.addEventListener("click", () => openSettingsModal("updates"));
}
if (btnCheckUpdates) {
  btnCheckUpdates.addEventListener("click", triggerUpdateCheck);
}
if (btnUpdateAction) {
  btnUpdateAction.addEventListener("click", triggerUpdateDownloadOrInstall);
}
if (btnUpdateInstallAction) {
  btnUpdateInstallAction.addEventListener("click", triggerUpdateDownloadOrInstall);
}
if (btnUpdateDetails) {
  btnUpdateDetails.addEventListener("click", () => openSettingsModal("updates"));
}
if (btnUpdateDismiss) {
  btnUpdateDismiss.addEventListener("click", () => {
    updateBannerDismissedVersion = latestUpdateState?.latestVersion || "";
    if (updateBanner) updateBanner.style.display = "none";
  });
}
if (btnPowerCancel) {
  btnPowerCancel.addEventListener("click", async () => {
    await fetch("/api/automation/power-action/cancel", { method: "POST" }).catch(() => {});
    renderPowerCountdownBanner(null);
    flashStatus("Scheduled power action cancelled");
  });
}
if (btnPowerNow) {
  btnPowerNow.addEventListener("click", async () => {
    btnPowerNow.disabled = true;
    await fetch("/api/automation/power-action/now", { method: "POST" }).catch(() => {});
    renderPowerCountdownBanner(null);
    btnPowerNow.disabled = false;
  });
}

document.getElementById("btn-browse-download-dir").addEventListener("click", (e) => {
  browseDirectory(settingsDownloadDir, e.currentTarget);
});
document.getElementById("btn-browse-incomplete-dir").addEventListener("click", (e) => {
  browseDirectory(settingsIncompleteDir, e.currentTarget);
});
document.getElementById("btn-browse-watch-dir").addEventListener("click", (e) => {
  browseDirectory(settingsWatchFolderPath, e.currentTarget);
});

document.getElementById("btn-refresh-interfaces").addEventListener("click", async () => {
  const checked = Array.from(document.querySelectorAll(".nic-checkbox:checked")).map((el) => el.value);
  await loadInterfacesChecklist(checked);
});

document.getElementById("btn-max-bandwidth-preset").addEventListener("click", () => {
  setLimitFieldFromKbps(-1, settingsDownSpeed, settingsDownUnit, "mb");
  setLimitFieldFromKbps(-1, settingsUpSpeed, settingsUpUnit, "mb");
  settingsMaxConns.value = 250;
  settingsMultiNetwork.checked = true;
  flashStatus("Applied Max Bandwidth preset (click Save Settings)");
});

document.getElementById("modal-settings-close").addEventListener("click", () => {
  modalSettings.classList.remove("active");
});
document.getElementById("modal-settings-cancel").addEventListener("click", () => {
  modalSettings.classList.remove("active");
});

document.getElementById("btn-reset-download-dir").addEventListener("click", () => {
  settingsDownloadDir.value = defaultDownloadDir;
});

document.getElementById("modal-settings-save").addEventListener("click", async () => {
  const downloadDir = settingsDownloadDir.value.trim();
  const parsedConns = parseInt(settingsMaxConns.value, 10);
  const parsedQueue = parseInt(settingsMaxActiveDownloads.value, 10);
  const parsedRatio = parseFloat(settingsSeedRatioLimit.value);
  const parsedSchedDown = parseInt(settingsSchedulerDown.value, 10);
  const parsedSchedUp = parseInt(settingsSchedulerUp.value, 10);

  const maxDownloadSpeed = readLimitInputKbps(settingsDownSpeed, settingsDownUnit);
  const maxUploadSpeed = readLimitInputKbps(settingsUpSpeed, settingsUpUnit);
  const maxConns = Number.isNaN(parsedConns) ? 120 : Math.max(10, Math.min(500, parsedConns));
  const maxActiveDownloads = Number.isNaN(parsedQueue) ? 0 : Math.max(0, parsedQueue);
  const seedRatioLimit = Number.isNaN(parsedRatio) || parsedRatio < 0 ? -1 : parsedRatio;

  const multiNetworkEnabled = settingsMultiNetwork.checked;
  const selectedInterfaces = Array.from(document.querySelectorAll(".nic-checkbox:checked")).map((el) => el.value);
  const showAddDialog = settingsShowAddDialog.checked;
  const autoTagSubfolder = settingsAutoTagSubfolder.checked;
  const incompleteDirEnabled = settingsIncompleteDirEnabled.checked;
  const incompleteDir = settingsIncompleteDir.value.trim();
  const watchFolderEnabled = settingsWatchFolderEnabled.checked;
  const watchFolderPath = settingsWatchFolderPath.value.trim();
  const watchFolderAction = settingsWatchFolderAction.value || "rename";
  const watchFolderTag = settingsWatchFolderTag.value.trim();
  const loggingEnabledPayload = settingsLoggingEnabled ? settingsLoggingEnabled.checked : loggingEnabled;
  const loggingLevelPayload = settingsLoggingLevel ? settingsLoggingLevel.value : loggingLevel;
  const notificationsEnabled = settingsNotificationsEnabled.checked;
  const autoCheckUpdates = settingsAutoCheckUpdates ? settingsAutoCheckUpdates.checked : true;
  const autoStopOnComplete = settingsAutoStopSeeding ? settingsAutoStopSeeding.checked : false;
  const preventSleep = settingsPreventSleep ? settingsPreventSleep.value : "downloading";
  const onCompleteAction = settingsOnCompleteAction.value || "none";

  const scheduler = {
    enabled: settingsSchedulerEnabled.checked,
    startTime: settingsSchedulerStart.value || "09:00",
    endTime: settingsSchedulerEnd.value || "18:00",
    altDownloadSpeed: Number.isNaN(parsedSchedDown) ? 2048 : parsedSchedDown,
    altUploadSpeed: Number.isNaN(parsedSchedUp) ? 512 : parsedSchedUp,
    days: Array.from(settingsSchedulerDaysEl.querySelectorAll("input[type='checkbox']:checked")).map((cb) =>
      parseInt(cb.value, 10)
    )
  };

  const ui = {
    theme: uiThemeSelect.value || "system",
    themeCustomized: true,
    density: uiDensitySelect.value,
    speedUnit: uiSpeedUnitSelect.value,
    showSidebar: uiShowSidebarCheck.checked,
    showDetailsPanel: uiShowDetailsCheck.checked,
    sidebarWidth: clampSidebarWidth(uiPrefs.sidebarWidth),
    detailsHeight: clampDetailsHeight(uiPrefs.detailsHeight),
    columns: normalizeColumnsConfig(draftColumnsConfig)
  };

  try {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        downloadDir,
        showAddDialog,
        autoTagSubfolder,
        incompleteDirEnabled,
        incompleteDir,
        watchFolderEnabled,
        watchFolderPath,
        watchFolderAction,
        watchFolderTag,
        maxDownloadSpeed,
        maxUploadSpeed,
        maxConns,
        maxActiveDownloads,
        seedRatioLimit,
        autoStopOnComplete,
        scheduler,
        multiNetworkEnabled,
        selectedInterfaces,
        loggingEnabled: loggingEnabledPayload,
        loggingLevel: loggingLevelPayload,
        notificationsEnabled,
        autoCheckUpdates,
        preventSleep,
        onCompleteAction,
        ui
      })
    });
    if (res.ok) {
      serverSettings = await res.json();
      applyUiPrefs(ui);
      applyGlobalLimitsState({
        maxDownloadSpeed: serverSettings.maxDownloadSpeed ?? -1,
        maxUploadSpeed: serverSettings.maxUploadSpeed ?? -1,
        activeDownloadLimit: serverSettings.schedulerActive
          ? (serverSettings.scheduler?.altDownloadSpeed ?? -1)
          : (serverSettings.maxDownloadSpeed ?? -1),
        activeUploadLimit: serverSettings.schedulerActive
          ? (serverSettings.scheduler?.altUploadSpeed ?? -1)
          : (serverSettings.maxUploadSpeed ?? -1),
        schedulerActive: Boolean(serverSettings.schedulerActive)
      });
      applyLoggingState(serverSettings);
      renderLogsTab(false);
      updateSchedulerIndicator(Boolean(serverSettings.schedulerActive));
      updateOnCompleteIndicator(serverSettings.onCompleteAction || "none");
      updatePreventSleepIndicator(serverSettings.preventSleep || "downloading", Boolean(serverSettings.sleepPrevented));
      modalSettings.classList.remove("active");
      render();
      fetchNetwork();
      flashStatus("Settings saved");
    } else {
      const data = await res.json().catch(() => ({}));
      alert("Failed to save settings: " + (data.error || res.statusText));
    }
  } catch (e) {
    alert("Error saving settings: " + e.message);
  }
});

// Bulk Sequential Download Toggle
btnSequential.addEventListener("click", async () => {
  const selectedList = getSelectedTorrentsList();
  if (selectedList.length === 0) return;

  const nextSequential = selectedList.some((t) => !t.sequential);
  try {
    await runBulkAction(
      selectedList.map((t) => t.infoHash),
      (hash) =>
        fetch(`/api/torrents/${hash}/sequential`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: nextSequential })
        })
    );
  } catch (e) {
    console.error("Sequential toggle failed:", e);
  }
});

// Stream Media Player
const modalPlayer = document.getElementById("modal-player");
const playerTitle = document.getElementById("player-title");
const playerVideo = document.getElementById("player-video");
const playerAudio = document.getElementById("player-audio");
const playerLoading = document.getElementById("player-loading");
const modalPlayerClose = document.getElementById("modal-player-close");
const modalPlayerCloseBtn = document.getElementById("modal-player-close-btn");

function closeMediaPlayer() {
  playerVideo.pause();
  playerVideo.removeAttribute("src");
  playerVideo.load();
  playerAudio.pause();
  playerAudio.removeAttribute("src");
  playerAudio.load();
  modalPlayer.classList.remove("active");
}

modalPlayerClose.addEventListener("click", closeMediaPlayer);
modalPlayerCloseBtn.addEventListener("click", closeMediaPlayer);

filesList.addEventListener("click", async (e) => {
  const btn = e.target.closest(".btn-stream-file");
  if (!btn || !selectedHash) return;

  const fileIndex = btn.dataset.index;
  const fileName = btn.dataset.name;
  const ext = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  const isAudio = [".mp3", ".wav", ".flac", ".ogg"].includes(ext);

  playerTitle.innerHTML = `&#x25B6; Streaming: ${escapeHtml(fileName)}`;
  playerLoading.style.display = "block";
  modalPlayer.classList.add("active");

  fetch(`/api/torrents/${selectedHash}/sequential`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: true })
  });

  const streamUrl = `/api/torrents/${selectedHash}/stream/${fileIndex}`;

  if (isAudio) {
    playerVideo.style.display = "none";
    playerAudio.style.display = "block";
    playerAudio.src = streamUrl;
    playerAudio.oncanplay = () => { playerLoading.style.display = "none"; };
    playerAudio.play().catch(() => {});
  } else {
    playerAudio.style.display = "none";
    playerVideo.style.display = "block";
    playerVideo.src = streamUrl;
    playerVideo.oncanplay = () => { playerLoading.style.display = "none"; };
    playerVideo.play().catch(() => {});
  }
});

// Keyboard Shortcuts
window.addEventListener("keydown", (e) => {
  const inInput = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);

  if (e.key === "Escape") {
    closeMenubarMenus();
    closeSpeedLimitPopover();
    contextMenu.classList.remove("active");
    if (columnMenu) columnMenu.classList.remove("active");
    modalMagnet.classList.remove("active");
    closeAddOptionsModal();
    modalLimits?.classList.remove("active");
    limitsModalHashes = [];
    modalTag.classList.remove("active");
    tagModalHashes = [];
    modalDelete.classList.remove("active");
    pendingDeleteHashes = [];
    modalSettings.classList.remove("active");
    if (modalPlayer.classList.contains("active")) closeMediaPlayer();
    return;
  }

  if (e.key === "Enter" && modalTag.classList.contains("active") && document.activeElement === tagModalInput) {
    e.preventDefault();
    applyTagModalValue(tagModalInput.value.trim());
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }

  if (inInput) return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
    e.preventDefault();
    const visible = getFilteredTorrents();
    selectedHashes = new Set(visible.map((t) => t.infoHash));
    selectedHash = visible[0]?.infoHash || null;
    anchorHash = selectedHash;
    render();
    return;
  }

  if (e.key === " " && selectedHashes.size > 0) {
    e.preventDefault();
    const list = getSelectedTorrentsList();
    if (list.some((t) => t.status === "paused" || t.status === "queued")) btnResume.click();
    else if (list.length > 0) btnPause.click();
  } else if (e.key === "Delete" && selectedHashes.size > 0) {
    btnDelete.click();
  }
});

function bindSplitResizer({
  resizerEl,
  bodyClass,
  getStartSize,
  computeNextSize,
  applyLiveSize,
  persistSize,
  defaultSize,
  keyDecrease,
  keyIncrease
}) {
  if (!resizerEl) return;

  resizerEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startPos = { x: e.clientX, y: e.clientY };
    const startSize = getStartSize();
    let latestSize = startSize;

    resizerEl.classList.add("active");
    document.body.classList.add(bodyClass);
    resizerEl.setPointerCapture?.(e.pointerId);

    const onMove = (moveEvent) => {
      latestSize = computeNextSize(startSize, startPos, moveEvent);
      applyLiveSize(latestSize);
    };

    const onEnd = () => {
      resizerEl.classList.remove("active");
      document.body.classList.remove(bodyClass);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      persistSize(latestSize);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });

  resizerEl.addEventListener("dblclick", () => {
    applyLiveSize(defaultSize);
    persistSize(defaultSize);
  });

  resizerEl.addEventListener("keydown", (e) => {
    if (e.key !== keyDecrease && e.key !== keyIncrease) return;
    e.preventDefault();
    const delta = e.key === keyIncrease ? 16 : -16;
    const nextSize = computeNextSize(getStartSize(), { x: 0, y: 0 }, { x: delta, y: -delta, isStep: true });
    applyLiveSize(nextSize);
    persistSize(nextSize);
  });
}

function initPanelResizers() {
  const sidebarEl = document.getElementById("sidebar");
  const detailsEl = document.getElementById("details-panel");

  bindSplitResizer({
    resizerEl: sidebarResizer,
    bodyClass: "is-resizing-col",
    getStartSize: () => (sidebarEl ? Math.round(sidebarEl.getBoundingClientRect().width) : DEFAULT_SIDEBAR_WIDTH),
    computeNextSize: (start, startPos, ev) => {
      const dx = ev.isStep ? ev.x : ev.clientX - startPos.x;
      return clampSidebarWidth(start + dx);
    },
    applyLiveSize: (w) => {
      if (sidebarEl) sidebarEl.style.width = `${w}px`;
    },
    persistSize: (w) => {
      applyUiPrefs({ sidebarWidth: w });
      saveUiPrefsToServer({ sidebarWidth: w });
    },
    defaultSize: DEFAULT_SIDEBAR_WIDTH,
    keyDecrease: "ArrowLeft",
    keyIncrease: "ArrowRight"
  });

  bindSplitResizer({
    resizerEl: detailsResizer,
    bodyClass: "is-resizing-row",
    getStartSize: () => (detailsEl ? Math.round(detailsEl.getBoundingClientRect().height) : DEFAULT_DETAILS_HEIGHT),
    computeNextSize: (start, startPos, ev) => {
      const dy = ev.isStep ? ev.y : ev.clientY - startPos.y;
      return clampDetailsHeight(start - dy);
    },
    applyLiveSize: (h) => {
      if (detailsEl) detailsEl.style.height = `${h}px`;
      if (activeTab === "speed") renderSpeedChart();
    },
    persistSize: (h) => {
      applyUiPrefs({ detailsHeight: h });
      saveUiPrefsToServer({ detailsHeight: h });
    },
    defaultSize: DEFAULT_DETAILS_HEIGHT,
    keyDecrease: "ArrowDown",
    keyIncrease: "ArrowUp"
  });
}

if (systemThemeMedia) {
  const handleSystemThemeChange = () => {
    if (!uiPrefs.theme || uiPrefs.theme === "system") {
      applyUiPrefs({});
      if (activeTab === "speed" && uiPrefs.showDetailsPanel !== false) {
        renderSpeedChart();
      }
    }
  };
  if (typeof systemThemeMedia.addEventListener === "function") {
    systemThemeMedia.addEventListener("change", handleSystemThemeChange);
  } else if (typeof systemThemeMedia.addListener === "function") {
    systemThemeMedia.addListener(handleSystemThemeChange);
  }
}

// Init
initPanelResizers();
if (typeof ResizeObserver === "function") {
  const tableContainerEl = torrentTable?.closest(".table-container");
  if (tableContainerEl) {
    const ro = new ResizeObserver(() => syncTableColumnLayout());
    ro.observe(tableContainerEl);
  }
}
window.addEventListener("resize", syncTableColumnLayout);
applyUiPrefs(uiPrefs);
fetchInitialSettings().then(() => {
  claimPendingTorrentPrompts();
});
fetchInitialUpdateStatus();
fetchInitialLogs();
fetchTorrents();
fetchNetwork();
setupWebSocket();
