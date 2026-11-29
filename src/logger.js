import fs from "node:fs";
import path from "node:path";

export function detectDevMode(argv = process.argv.slice(2), env = process.env) {
  return Boolean(
    argv.includes("--dev") ||
      env.NODE_ENV === "development" ||
      env.MT_DEV === "1" ||
      env.npm_lifecycle_event === "dev"
  );
}

export const LOG_LEVELS = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3
};

export function normalizeLogLevel(level, fallback = "INFO") {
  const upper = typeof level === "string" ? level.trim().toUpperCase() : "";
  return Object.prototype.hasOwnProperty.call(LOG_LEVELS, upper) ? upper : fallback;
}

/**
 * Bounded configurable application logger: mirrors structured entries to console,
 * retains an in-memory ring buffer for the UI Logs tab, and writes to a rotating file.
 * Supports DEBUG, INFO, WARN, and ERROR threshold levels plus runtime toggle.
 */
export class AppLogger {
  constructor(options = {}) {
    this.devMode = Boolean(options.devMode ?? options.enabled);
    this.enabled = Boolean(options.enabled);
    this.level = normalizeLogLevel(options.level, this.devMode ? "DEBUG" : "INFO");
    this.logDir = options.logDir || "";
    this.logFile = "";
    this.maxBytes = options.maxBytes || 5 * 1024 * 1024;
    this.maxEntries = options.maxEntries || 500;
    this.mirrorToConsole = options.mirrorToConsole !== false;
    this.entries = [];
    this._nextId = 0;
    this._dirReady = false;
    this._syncLogFile();
  }

  _syncLogFile() {
    this.logFile = this.enabled && this.logDir ? path.join(this.logDir, "microtorrent.log") : "";
  }

  configure({ enabled, level, logDir } = {}) {
    if (typeof enabled === "boolean") {
      this.enabled = enabled;
    }
    if (level !== undefined) {
      this.level = normalizeLogLevel(level, this.level);
    }
    if (typeof logDir === "string") {
      this.logDir = logDir;
      this._dirReady = false;
    }
    this._syncLogFile();
    return this.getState();
  }

  shouldLog(level = "INFO") {
    if (!this.enabled) return false;
    const clean = normalizeLogLevel(level, "INFO");
    return LOG_LEVELS[clean] >= LOG_LEVELS[this.level];
  }

  getState() {
    return {
      enabled: this.enabled,
      level: this.level,
      logDir: this.logDir,
      logFile: this.logFile
    };
  }

  _writeToFile(line) {
    if (!this.logFile) return;
    try {
      if (!this._dirReady) {
        fs.mkdirSync(this.logDir, { recursive: true });
        this._dirReady = true;
      }
      if (fs.existsSync(this.logFile)) {
        const size = fs.statSync(this.logFile).size;
        if (size >= this.maxBytes) {
          const backup = `${this.logFile}.1`;
          fs.rmSync(backup, { force: true });
          fs.renameSync(this.logFile, backup);
        }
      }
      fs.appendFileSync(this.logFile, `${line}\n`, "utf8");
    } catch {}
  }

  _writeToConsole(level, text) {
    if (level === "ERROR") console.error(text);
    else if (level === "WARN") console.warn(text);
    else console.log(text);
  }

  log(level, scope, message, { alwaysConsole = false } = {}) {
    const cleanLevel = normalizeLogLevel(level, "INFO");
    const cleanScope = String(scope || "App");
    const cleanMsg = String(message ?? "");

    if (!this.shouldLog(cleanLevel)) {
      if (alwaysConsole) {
        this._writeToConsole(cleanLevel, `[${cleanScope}] ${cleanMsg}`);
      }
      return null;
    }

    const now = new Date();
    const entry = {
      id: ++this._nextId,
      ts: now.toISOString(),
      level: cleanLevel,
      scope: cleanScope,
      message: cleanMsg
    };

    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }

    const timeLabel = now.toISOString().slice(11, 23);
    const consoleLine = `[${timeLabel}] [${cleanLevel}] [${cleanScope}] ${cleanMsg}`;
    if (this.mirrorToConsole) {
      this._writeToConsole(cleanLevel, consoleLine);
    }

    this._writeToFile(`[${entry.ts}] [${cleanLevel}] [${cleanScope}] ${cleanMsg}`);
    return entry;
  }

  debug(scope, message, opts) {
    return this.log("DEBUG", scope, message, opts);
  }

  info(scope, message, opts) {
    return this.log("INFO", scope, message, opts);
  }

  warn(scope, message, opts) {
    return this.log("WARN", scope, message, opts);
  }

  error(scope, message, opts) {
    return this.log("ERROR", scope, message, opts);
  }

  getEntries(sinceId = 0) {
    if (!this.enabled) return [];
    if (!sinceId) return [...this.entries];
    return this.entries.filter((e) => e.id > sinceId);
  }

  clear() {
    this.entries = [];
  }
}
