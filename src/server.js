import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import { WebSocketServer } from "ws";
import { browseForFolder as defaultBrowseForFolder } from "./platformHelpers.js";
import { validateMagnetURI } from "./security.js";
import { UpdateManager } from "./updater.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PKG_INFO = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(APP_ROOT, "package.json"), "utf8"));
  } catch {
    return {};
  }
})();
const APP_VERSION = PKG_INFO.version || "1.1.6";
const APP_REPO = PKG_INFO.homepage || "Kiran-Shetty/MicroTorrent";
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 }
});

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function extractHostWithoutPort(rawHost) {
  if (!rawHost || typeof rawHost !== "string") return "";
  const trimmed = rawHost.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const endIdx = trimmed.indexOf("]");
    return endIdx !== -1 ? trimmed.slice(0, endIdx + 1) : trimmed;
  }
  const colonIdx = trimmed.indexOf(":");
  return colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed;
}

export function createServer(torrentManager, port = 3456, onOpenWindowRequest = null, logger = null, platformHooks = {}) {
  const appLogger = logger || torrentManager?.logger || null;
  const browseForFolder = typeof platformHooks?.browseForFolder === "function"
    ? platformHooks.browseForFolder
    : defaultBrowseForFolder;
  const updateManager = platformHooks?.updateManager instanceof UpdateManager
    ? platformHooks.updateManager
    : new UpdateManager({
        currentVersion: APP_VERSION,
        repoSlug: APP_REPO,
        logger: appLogger,
        onBeforeInstall: async () => {
          torrentManager?.saveSession?.();
          await torrentManager?.stopAll?.().catch(() => {});
        }
      });
  const authToken = typeof platformHooks?.authToken === "string" && platformHooks.authToken.length > 0
    ? platformHooks.authToken
    : "";
  const isAuthorized = (req) => {
    if (!authToken) return true;
    const provided = req?.headers?.["x-microtorrent-token"];
    if (typeof provided !== "string" || provided.length !== authToken.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(authToken));
    } catch {
      return false;
    }
  };

  const app = express();
  app.disable("x-powered-by");
  const server = http.createServer(app);

  const isLocalHostHeader = (req) => {
    const hostHeader = req?.headers?.host;
    if (!hostHeader) return false;
    return LOCAL_HOSTNAMES.has(extractHostWithoutPort(hostHeader));
  };

  const isTrustedOrigin = (req) => {
    const fetchSite = String(req?.headers?.["sec-fetch-site"] || "").toLowerCase();
    if (fetchSite === "cross-site") return false;
    const origin = req?.headers?.origin;
    if (!origin) return true;
    try {
      const parsed = new URL(origin);
      if (!LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase())) return false;
      const boundPort = server.address()?.port;
      if (boundPort && parsed.port && Number(parsed.port) !== boundPort) return false;
      return true;
    } catch {
      return false;
    }
  };

  const pendingIncomingPrompts = [];
  let nextPromptId = 1;

  const broadcastPendingPrompts = () => {
    if (pendingIncomingPrompts.length === 0 || wss.clients.size === 0) return;
    const msg = JSON.stringify({
      type: "pending-prompts",
      count: pendingIncomingPrompts.length
    });
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(msg);
      }
    }
  };

  const enqueuePromptRecord = (record) => {
    pendingIncomingPrompts.push(record);
    if (pendingIncomingPrompts.length > 50) {
      pendingIncomingPrompts.shift();
    }
    broadcastPendingPrompts();
    return record.id;
  };

  const queueExternalTorrentPrompt = (source, extra = {}) => {
    if (!source) return false;

    if (Buffer.isBuffer(source)) {
      if (source.length === 0 || source.length > 20 * 1024 * 1024) return false;
      const fileName = typeof extra.fileName === "string" && extra.fileName.trim()
        ? path.basename(extra.fileName.trim())
        : "external.torrent";
      enqueuePromptRecord({
        id: nextPromptId++,
        type: "file",
        fileName,
        fileSize: source.length,
        fileDataBase64: source.toString("base64")
      });
      return true;
    }

    if (typeof source !== "string") return false;
    const trimmed = source.trim();
    if (!trimmed) return false;

    if (validateMagnetURI(trimmed)) {
      const magnetURI = /^magnet:/i.test(trimmed) ? trimmed : `magnet:?xt=urn:btih:${trimmed}`;
      enqueuePromptRecord({
        id: nextPromptId++,
        type: "magnet",
        magnetURI
      });
      return true;
    }

    if (trimmed.toLowerCase().endsWith(".torrent") && fs.existsSync(trimmed)) {
      try {
        const stat = fs.statSync(trimmed);
        if (!stat.isFile() || stat.size <= 0 || stat.size > 20 * 1024 * 1024) return false;
        const buffer = fs.readFileSync(trimmed);
        enqueuePromptRecord({
          id: nextPromptId++,
          type: "file",
          fileName: path.basename(trimmed),
          fileSize: buffer.length,
          fileDataBase64: buffer.toString("base64")
        });
        return true;
      } catch {
        return false;
      }
    }

    return false;
  };

  const wss = new WebSocketServer({
    server,
    verifyClient: ({ req }) => isAuthorized(req) && isLocalHostHeader(req) && isTrustedOrigin(req)
  });

  app.use((req, res, next) => {
    if (!isLocalHostHeader(req) || !isAuthorized(req)) {
      return res.status(403).type("text/plain").send("Forbidden: MicroTorrent local access denied.");
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !isTrustedOrigin(req)) {
      return res.status(403).json({ error: "Forbidden cross-origin request." });
    }
    const activePort = server.address()?.port || port;
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self' ws://127.0.0.1:${activePort} ws://localhost:${activePort}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(path.resolve(APP_ROOT, "public")));

  if (appLogger) {
    app.use((req, res, next) => {
      const start = Date.now();
      res.on("finish", () => {
        if (!appLogger.enabled) return;
        const isSkip = req.path === "/api/logs" || (req.method === "GET" && (req.path === "/api/torrents" || req.path === "/api/ping"));
        if ((!isSkip && req.path.startsWith("/api/")) || res.statusCode >= 400) {
          const level = res.statusCode >= 500
            ? "ERROR"
            : res.statusCode >= 400
              ? "WARN"
              : req.method === "GET"
                ? "DEBUG"
                : "INFO";
          appLogger.log(level, "HTTP", `${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`);
        }
      });
      next();
    });
  }

  const getLogStatePayload = () => ({
    devMode: Boolean(appLogger?.enabled),
    loggingEnabled: Boolean(appLogger?.enabled),
    loggingLevel: appLogger?.level || "INFO",
    logFile: appLogger?.logFile || ""
  });

  app.get("/api/ping", (req, res) => {
    res.json({ ok: true, version: APP_VERSION, ...getLogStatePayload() });
  });

  app.get("/api/logs", (req, res) => {
    const state = getLogStatePayload();
    res.json({
      ...state,
      logs: state.loggingEnabled ? appLogger.getEntries() : []
    });
  });

  app.delete("/api/logs", (req, res) => {
    if (appLogger) {
      appLogger.clear();
    }
    res.json({ ok: true });
  });

  app.post("/api/open-window", (req, res) => {
    if (typeof onOpenWindowRequest === "function") {
      onOpenWindowRequest();
    }
    res.json({ ok: true });
  });

  // API Endpoints
  app.get("/api/torrents", (req, res) => {
    res.json(torrentManager.getAllTorrents());
  });

  app.get("/api/torrents/:infoHash", async (req, res) => {
    try {
      const t = await torrentManager.getTorrent(req.params.infoHash);
      if (!t) return res.status(404).json({ error: "Torrent not found" });
      res.json(t);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/torrents/prompt", upload.single("torrentFile"), (req, res) => {
    try {
      let queued = false;
      if (req.file && req.file.buffer) {
        queued = queueExternalTorrentPrompt(req.file.buffer, {
          fileName: req.file.originalname || "external.torrent"
        });
      } else if (req.body?.magnetURI) {
        queued = queueExternalTorrentPrompt(String(req.body.magnetURI));
      } else {
        return res.status(400).json({ ok: false, error: "Missing magnetURI or torrentFile" });
      }
      if (!queued) {
        return res.status(400).json({ ok: false, error: "Invalid torrent prompt source" });
      }
      if (typeof onOpenWindowRequest === "function") {
        onOpenWindowRequest();
      }
      res.json({ ok: true, pendingCount: pendingIncomingPrompts.length });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/pending-prompts/claim", (req, res) => {
    const prompts = pendingIncomingPrompts.splice(0, pendingIncomingPrompts.length);
    res.json({ prompts });
  });

  app.post("/api/torrents/inspect", upload.single("torrentFile"), async (req, res) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };
    res.on("close", onClose);
    try {
      const source = req.file?.buffer || req.body?.magnetURI;
      if (!source) return res.status(400).json({ error: "Missing torrent source" });
      const rawTimeout = Number(req.body?.timeoutMs);
      const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 1000 && rawTimeout <= 60000
        ? rawTimeout
        : undefined;
      const info = await torrentManager.inspectTorrentSource(source, {
        signal: controller.signal,
        ...(timeoutMs ? { timeoutMs } : {})
      });
      if (!res.writableEnded) {
        res.json(info);
      }
    } catch (e) {
      if (e?.name === "AbortError" || controller.signal.aborted) {
        if (!res.writableEnded) res.status(499).json({ error: "Preview cancelled" });
        return;
      }
      if (!res.writableEnded) {
        res.status(400).json({ error: e.message });
      }
    } finally {
      res.removeListener("close", onClose);
    }
  });

  app.post("/api/torrents/magnet", async (req, res) => {
    const { magnetURI, savePath, tag, priority, downloadLimit, uploadLimit, paused, sequential, deselectedFiles, filePriorities } = req.body || {};
    if (!magnetURI) return res.status(400).json({ error: "Missing magnetURI" });
    try {
      const torrent = await torrentManager.addTorrent(magnetURI, {
        savePath,
        tag,
        priority,
        downloadLimit,
        uploadLimit,
        paused: Boolean(paused),
        sequential: Boolean(sequential),
        deselectedFiles: Array.isArray(deselectedFiles) ? deselectedFiles : undefined,
        filePriorities: filePriorities && typeof filePriorities === "object" ? filePriorities : undefined
      });
      if (typeof onOpenWindowRequest === "function") {
        onOpenWindowRequest();
      }
      res.json(torrent);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post("/api/torrents/upload", upload.single("torrentFile"), async (req, res) => {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: "No torrent file provided" });
    }
    try {
      let deselectedFiles;
      if (typeof req.body?.deselectedFiles === "string" && req.body.deselectedFiles.trim()) {
        try {
          const parsed = JSON.parse(req.body.deselectedFiles);
          if (Array.isArray(parsed)) deselectedFiles = parsed;
        } catch {}
      } else if (Array.isArray(req.body?.deselectedFiles)) {
        deselectedFiles = req.body.deselectedFiles;
      }

      let filePriorities;
      if (typeof req.body?.filePriorities === "string" && req.body.filePriorities.trim()) {
        try {
          const parsed = JSON.parse(req.body.filePriorities);
          if (parsed && typeof parsed === "object") filePriorities = parsed;
        } catch {}
      } else if (req.body?.filePriorities && typeof req.body.filePriorities === "object") {
        filePriorities = req.body.filePriorities;
      }

      const torrent = await torrentManager.addTorrent(req.file.buffer, {
        savePath: req.body?.savePath || undefined,
        tag: req.body?.tag || undefined,
        priority: req.body?.priority || undefined,
        downloadLimit: req.body?.downloadLimit,
        uploadLimit: req.body?.uploadLimit,
        paused: req.body?.paused === "true" || req.body?.paused === true,
        sequential: req.body?.sequential === "true" || req.body?.sequential === true,
        deselectedFiles,
        filePriorities
      });
      if (typeof onOpenWindowRequest === "function") {
        onOpenWindowRequest();
      }
      res.json(torrent);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/limits", async (req, res) => {
    try {
      const { downloadLimit, uploadLimit } = req.body || {};
      const ok = await torrentManager.setTorrentLimits(req.params.infoHash, { downloadLimit, uploadLimit });
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok, ...torrentManager.getTorrentLimits(req.params.infoHash) });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/priority", async (req, res) => {
    try {
      const priority = req.body?.priority || "normal";
      const ok = await torrentManager.setTorrentPriority(req.params.infoHash, priority);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok, priority: torrentManager.getTorrentPriority(req.params.infoHash) });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/tag", async (req, res) => {
    try {
      const ok = await torrentManager.setTorrentTag(req.params.infoHash, req.body?.tag || "");
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/pause", async (req, res) => {
    try {
      const ok = await torrentManager.pauseTorrent(req.params.infoHash);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/stop", async (req, res) => {
    try {
      const ok = await torrentManager.stopTorrent(req.params.infoHash);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/resume", async (req, res) => {
    try {
      const ok = await torrentManager.resumeTorrent(req.params.infoHash);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/sequential", async (req, res) => {
    try {
      const { enabled } = req.body;
      const ok = await torrentManager.setSequential(req.params.infoHash, enabled !== false);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok, sequential: torrentManager.isSequential(req.params.infoHash) });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/recheck", async (req, res) => {
    try {
      const ok = await torrentManager.recheckTorrent(req.params.infoHash);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found or metadata not ready" });
      res.json({ ok });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/files/:fileIndex/select", async (req, res) => {
    try {
      const fileIndex = parseInt(req.params.fileIndex, 10);
      if (!Number.isInteger(fileIndex) || fileIndex < 0) {
        return res.status(400).json({ ok: false, error: "Invalid file index" });
      }
      const selected = req.body?.selected !== false;
      const ok = await torrentManager.setFileSelection(req.params.infoHash, fileIndex, selected);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent or file not found" });
      res.json({ ok, selected });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/files/:fileIndex/priority", async (req, res) => {
    try {
      const fileIndex = parseInt(req.params.fileIndex, 10);
      if (!Number.isInteger(fileIndex) || fileIndex < 0) {
        return res.status(400).json({ ok: false, error: "Invalid file index" });
      }
      const priority = req.body?.priority || "normal";
      const ok = await torrentManager.setFilePriority(req.params.infoHash, fileIndex, priority);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent or file not found" });
      res.json({ ok, priority });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/peers", async (req, res) => {
    try {
      const result = await torrentManager.addPeerToTorrent(req.params.infoHash, req.body?.peer);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/queue", async (req, res) => {
    try {
      const direction = req.body?.direction;
      if (!["top", "up", "down", "bottom"].includes(direction)) {
        return res.status(400).json({ ok: false, error: "Invalid queue direction" });
      }
      const result = await torrentManager.moveQueue(req.params.infoHash, direction);
      if (!result) return res.status(404).json({ ok: false, error: "Queued torrent not found" });
      res.json(result);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.get("/api/torrents/:infoHash/stream/:fileIndex", async (req, res) => {
    try {
      const fileIndex = parseInt(req.params.fileIndex, 10);
      if (!Number.isInteger(fileIndex) || fileIndex < 0) {
        return res.status(400).json({ error: "Invalid file index" });
      }
      const rangeHeader = req.headers.range;

      const fileStream = await torrentManager.getFileStream(req.params.infoHash, fileIndex, rangeHeader);
      if (!fileStream) {
        return res.status(404).json({ error: "File or torrent not found" });
      }

      const { stream, start, end, total, mimeType, isRange } = fileStream;

      if (isRange) {
        const chunksize = end - start + 1;
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Accept-Ranges": "bytes",
          "Content-Length": chunksize,
          "Content-Type": mimeType
        });
      } else {
        res.writeHead(200, {
          "Accept-Ranges": "bytes",
          "Content-Length": total,
          "Content-Type": mimeType
        });
      }

      req.on("close", () => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      });

      stream.on("error", (err) => {
        if (appLogger) {
          appLogger.error("Stream", err.message, { alwaysConsole: true });
        } else {
          console.error("[Stream Error]", err.message);
        }
        if (!res.headersSent) {
          res.status(500).end();
        } else if (!res.destroyed) {
          res.destroy();
        }
      });

      stream.pipe(res);
    } catch (e) {
      if (!res.headersSent) {
        res.status(500).json({ error: e.message });
      }
    }
  });

  app.post("/api/pause-all", async (req, res) => {
    try {
      await torrentManager.pauseAll();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/stop-all", async (req, res) => {
    try {
      await torrentManager.stopAll();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/resume-all", async (req, res) => {
    try {
      await torrentManager.resumeAll();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.get("/api/network/interfaces", (req, res) => {
    try {
      res.json(torrentManager.getNetworkSnapshot());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/settings", (req, res) => {
    res.json(torrentManager.getSettings());
  });

  app.post("/api/settings", (req, res) => {
    try {
      torrentManager.setSettings(req.body || {});
      const updated = torrentManager.getSettings();
      if (typeof platformHooks?.onUiThemeChange === "function" && req.body?.ui && typeof req.body.ui.theme === "string") {
        platformHooks.onUiThemeChange(updated.ui?.theme || "system");
      }
      res.json(updated);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post("/api/automation/power-action/cancel", (req, res) => {
    const cancelled = torrentManager.cancelPendingCompleteAction();
    res.json({ ok: true, cancelled });
  });

  app.post("/api/automation/power-action/now", async (req, res) => {
    try {
      const executed = await torrentManager.executePendingCompleteActionNow();
      res.json({ ok: true, executed });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.get("/api/updates/status", (req, res) => {
    res.json(updateManager.getState());
  });

  app.post("/api/updates/check", async (req, res) => {
    const state = await updateManager.checkForUpdates();
    res.json(state);
  });

  app.post("/api/updates/download", async (req, res) => {
    try {
      const cur = updateManager.getState();
      if (!cur.assetUrl) {
        await updateManager.checkForUpdates();
      }
      const next = updateManager.getState();
      if (!next.assetUrl) {
        return res.status(404).json({ ok: false, error: next.error || "No release installer asset found for this platform", state: next });
      }
      updateManager.downloadUpdate().catch(() => {});
      res.json({ ok: true, state: updateManager.getState() });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message, state: updateManager.getState() });
    }
  });

  app.post("/api/updates/install", async (req, res) => {
    try {
      const state = await updateManager.installUpdate();
      res.json({ ok: true, state });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message, state: updateManager.getState() });
    }
  });

  app.delete("/api/torrents/:infoHash", async (req, res) => {
    try {
      const deleteFiles = req.query.deleteFiles === "true";
      const ok = await torrentManager.removeTorrent(req.params.infoHash, deleteFiles);
      if (!ok) return res.status(404).json({ ok: false, error: "Torrent not found" });
      res.json({ ok });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/torrents/:infoHash/open-folder", async (req, res) => {
    try {
      await torrentManager.openFolder(req.params.infoHash);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/open-downloads", async (req, res) => {
    try {
      await torrentManager.openFolder();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/system/browse-folder", async (req, res) => {
    try {
      const result = await browseForFolder(req.body?.initialDir || torrentManager.downloadDir);
      res.json(result);
    } catch (e) {
      res.status(500).json({ cancelled: true, error: e.message });
    }
  });

  // WebSocket Live Broadcasting
  let lastBroadcastLogId = 0;
  let lastBroadcastLogSig = "";
  let lastBroadcastUpdateSig = "";

  wss.on("connection", (ws) => {
    if (ws.readyState === 1) {
      const entries = appLogger?.enabled ? appLogger.getEntries() : [];
      if (entries.length > 0) {
        lastBroadcastLogId = Math.max(lastBroadcastLogId, entries[entries.length - 1].id);
      }
      ws.send(JSON.stringify({
        type: "logs-init",
        ...getLogStatePayload(),
        logs: entries,
        updateState: updateManager.getState(),
        limits: torrentManager.getEffectiveLimits(),
        preventSleep: torrentManager.settings.preventSleep || "downloading",
        sleepPrevented: torrentManager.isSleepPrevented(),
        pendingPromptCount: pendingIncomingPrompts.length
      }));
    }
  });

  const broadcast = () => {
    if (wss.clients.size === 0) return;
    let newLogs;
    if (appLogger?.enabled) {
      const delta = appLogger.getEntries(lastBroadcastLogId);
      if (delta.length > 0) {
        lastBroadcastLogId = delta[delta.length - 1].id;
        newLogs = delta;
      }
    }
    const logState = getLogStatePayload();
    const logSig = `${logState.loggingEnabled}:${logState.loggingLevel}:${logState.logFile}`;
    const updState = updateManager.getState();
    const updSig = `${updState.status}:${updState.latestVersion}:${updState.downloadProgress}:${updState.error}`;
    const payload = {
      type: "update",
      torrents: torrentManager.getAllTorrents(),
      network: torrentManager.getNetworkSnapshot(),
      schedulerActive: torrentManager.isSchedulerActive(),
      limits: torrentManager.getEffectiveLimits(),
      onCompleteAction: torrentManager.settings.onCompleteAction || "none",
      preventSleep: torrentManager.settings.preventSleep || "downloading",
      sleepPrevented: torrentManager.isSleepPrevented(),
      pendingPowerAction: torrentManager.getPendingPowerAction()
    };
    if (logSig !== lastBroadcastLogSig) {
      lastBroadcastLogSig = logSig;
      payload.loggingState = logState;
    }
    if (updSig !== lastBroadcastUpdateSig) {
      lastBroadcastUpdateSig = updSig;
      payload.updateState = updState;
    }
    if (newLogs) payload.newLogs = newLogs;

    const data = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(data);
      }
    }
  };

  const ticker = setInterval(broadcast, 1000);

  server.on("close", () => {
    clearInterval(ticker);
    wss.close();
  });

  app.use((err, req, res, next) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE" || err.type === "entity.too.large") {
      return res.status(413).json({ error: "Payload or .torrent file exceeds allowed size limit." });
    }
    if (err instanceof SyntaxError && err.status === 400) {
      return res.status(400).json({ error: "Malformed JSON request body." });
    }
    return res.status(err.status || 500).json({ error: err.message || "Internal server error." });
  });

  return { app, server, wss, port, queueExternalTorrentPrompt };
}
