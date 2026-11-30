import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const TRUSTED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "codeload.github.com"
]);

export function parseGithubRepoSlug(raw = "") {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  const urlMatch = trimmed.match(/github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git|\/|#|\?|$)/i);
  if (urlMatch) return urlMatch[1];
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) return trimmed;
  return "";
}

export function compareSemver(a, b) {
  const parse = (ver) => {
    const clean = String(ver || "0.0.0").trim().replace(/^v/i, "");
    const [core, pre = ""] = clean.split("-", 2);
    const nums = core.split(".").map((n) => Number.parseInt(n, 10) || 0);
    return {
      major: nums[0] || 0,
      minor: nums[1] || 0,
      patch: nums[2] || 0,
      pre
    };
  };
  const va = parse(a);
  const vb = parse(b);
  for (const k of ["major", "minor", "patch"]) {
    if (va[k] !== vb[k]) return va[k] > vb[k] ? 1 : -1;
  }
  if (!va.pre && vb.pre) return 1;
  if (va.pre && !vb.pre) return -1;
  if (va.pre !== vb.pre) return va.pre > vb.pre ? 1 : -1;
  return 0;
}

export function isTrustedDownloadUrl(urlStr, allowLocalTest = false) {
  try {
    const u = new URL(urlStr);
    if (allowLocalTest && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return true;
    }
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return TRUSTED_DOWNLOAD_HOSTS.has(host) || host.endsWith(".githubusercontent.com");
  } catch {
    return false;
  }
}

export function selectPlatformAsset(assets = [], { platform = process.platform, arch = process.arch, isPortable = false } = {}) {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const list = assets.filter((a) => a && typeof a.name === "string" && typeof a.browser_download_url === "string");
  if (list.length === 0) return null;

  const byLower = (pred) => list.find((a) => pred(a.name.toLowerCase()));

  if (platform === "win32") {
    const archTag = arch === "arm64" ? "arm64" : "x64";
    if (isPortable) {
      return (
        byLower((n) => n.endsWith(".exe") && n.includes(archTag) && n.includes("portable")) ||
        byLower((n) => n.endsWith(".exe") && n.includes("portable")) ||
        byLower((n) => n.endsWith(".exe") && n.includes("setup")) ||
        byLower((n) => n.endsWith(".exe"))
      );
    }
    return (
      byLower((n) => n.endsWith(".exe") && n.includes(archTag) && n.includes("setup")) ||
      byLower((n) => n.endsWith(".exe") && n.includes("setup")) ||
      byLower((n) => n.endsWith(".exe") && n.includes(archTag)) ||
      byLower((n) => n.endsWith(".exe"))
    );
  }

  if (platform === "darwin") {
    const archTag = arch === "arm64" ? "arm64" : "x64";
    return (
      byLower((n) => n.endsWith(".dmg") && n.includes(archTag)) ||
      byLower((n) => n.endsWith(".zip") && n.includes(archTag)) ||
      byLower((n) => n.endsWith(".dmg")) ||
      byLower((n) => n.endsWith(".zip"))
    );
  }

  if (platform === "linux") {
    return (
      byLower((n) => n.endsWith(".appimage")) ||
      byLower((n) => n.endsWith(".deb")) ||
      list[0]
    );
  }

  return list[0];
}

export class UpdateManager {
  constructor(options = {}) {
    this.currentVersion = String(options.currentVersion || "0.0.0").replace(/^v/i, "");
    this.repoSlug = parseGithubRepoSlug(options.repoSlug || "Kiran-Shetty/MicroTorrent") || "Kiran-Shetty/MicroTorrent";
    this.updateDir = options.updateDir || path.join(os.tmpdir(), "microtorrent-updates");
    this.apiBaseUrl = options.apiBaseUrl || "https://api.github.com";
    this.allowLocalTest = Boolean(options.allowLocalTest);
    this.isPortable = Boolean(options.isPortable || process.env.PORTABLE_EXECUTABLE_FILE);
    this.logger = options.logger || null;
    this.onBeforeInstall = typeof options.onBeforeInstall === "function" ? options.onBeforeInstall : null;
    this.onTriggerQuit = typeof options.onTriggerQuit === "function" ? options.onTriggerQuit : null;
    this.installerLauncher = typeof options.installerLauncher === "function" ? options.installerLauncher : null;
    this.onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : null;

    this._checkPromise = null;
    this._downloadPromise = null;
    this._state = {
      status: "idle", // idle | checking | up-to-date | available | downloading | downloaded | installing | error
      currentVersion: this.currentVersion,
      latestVersion: "",
      releaseName: "",
      releaseNotes: "",
      releaseUrl: `https://github.com/${this.repoSlug}/releases`,
      publishedAt: "",
      assetName: "",
      assetSize: 0,
      assetUrl: "",
      assetDigest: "",
      downloadProgress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      downloadedFilePath: "",
      checkedAt: null,
      error: ""
    };
  }

  getState() {
    return { ...this._state };
  }

  _setState(patch) {
    this._state = { ...this._state, ...patch };
    this.onStateChange?.(this.getState());
    return this.getState();
  }

  async checkForUpdates({ silent = false } = {}) {
    if (this._checkPromise) return this._checkPromise;

    this._checkPromise = (async () => {
      if (!["downloading", "downloaded", "installing"].includes(this._state.status)) {
        this._setState({ status: "checking", error: "" });
      }
      try {
        const endpoint = `${this.apiBaseUrl.replace(/\/+$/, "")}/repos/${this.repoSlug}/releases/latest`;
        const res = await fetch(endpoint, {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": `MicroTorrent/${this.currentVersion}`
          },
          signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) {
          throw new Error(`GitHub Releases returned HTTP ${res.status}`);
        }
        const release = await res.json();
        const latestVersion = String(release.tag_name || release.name || "").trim().replace(/^v/i, "");
        if (!latestVersion) {
          throw new Error("Release tag missing in GitHub response");
        }

        const asset = selectPlatformAsset(release.assets || [], {
          platform: process.platform,
          arch: process.arch,
          isPortable: this.isPortable
        });
        const hasNewer = compareSemver(latestVersion, this.currentVersion) > 0;
        const alreadyDownloaded =
          this._state.status === "downloaded" &&
          this._state.latestVersion === latestVersion &&
          this._state.downloadedFilePath &&
          fs.existsSync(this._state.downloadedFilePath);

        if (alreadyDownloaded) {
          return this.getState();
        }

        const nextStatus = hasNewer ? "available" : "up-to-date";
        const patch = {
          status: nextStatus,
          latestVersion,
          releaseName: release.name || `v${latestVersion}`,
          releaseNotes: String(release.body || "").slice(0, 6000),
          releaseUrl: release.html_url || `https://github.com/${this.repoSlug}/releases/tag/v${latestVersion}`,
          publishedAt: release.published_at || "",
          assetName: asset?.name || "",
          assetSize: Number(asset?.size || 0),
          assetUrl: asset?.browser_download_url || "",
          assetDigest: typeof asset?.digest === "string" ? asset.digest : "",
          downloadProgress: 0,
          downloadedBytes: 0,
          totalBytes: Number(asset?.size || 0),
          downloadedFilePath: "",
          checkedAt: Date.now(),
          error: ""
        };
        this._setState(patch);
        this.logger?.info(
          "Updater",
          hasNewer
            ? `Update available: v${latestVersion} (current v${this.currentVersion}, asset=${patch.assetName || "none"})`
            : `App is up to date (v${this.currentVersion})`
        );
        return this.getState();
      } catch (err) {
        const msg = err?.message || String(err);
        if (!silent) {
          this.logger?.warn("Updater", `Update check failed: ${msg}`);
        }
        return this._setState({
          status: "error",
          checkedAt: Date.now(),
          error: msg
        });
      } finally {
        this._checkPromise = null;
      }
    })();

    return this._checkPromise;
  }

  _downloadFileWithRedirects(urlStr, destPartPath, expectedSize, redirectsLeft = 5) {
    return new Promise((resolve, reject) => {
      if (!isTrustedDownloadUrl(urlStr, this.allowLocalTest)) {
        return reject(new Error("Untrusted update download URL blocked"));
      }
      const u = new URL(urlStr);
      const client = u.protocol === "http:" ? http : https;
      const req = client.get(
        u,
        {
          headers: { "User-Agent": `MicroTorrent/${this.currentVersion}` }
        },
        (res) => {
          const code = res.statusCode || 0;
          if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
            res.resume();
            if (redirectsLeft <= 0) {
              return reject(new Error("Too many redirects while downloading update"));
            }
            const nextUrl = new URL(res.headers.location, u).toString();
            return this._downloadFileWithRedirects(nextUrl, destPartPath, expectedSize, redirectsLeft - 1)
              .then(resolve, reject);
          }

          if (code !== 200) {
            res.resume();
            return reject(new Error(`Download failed with HTTP ${code}`));
          }

          const totalBytes = Number(res.headers["content-length"] || expectedSize || 0);
          const hash = crypto.createHash("sha256");
          let downloadedBytes = 0;
          let lastUiEmit = 0;

          const out = fs.createWriteStream(destPartPath);
          const cleanupFail = (err) => {
            try { out.destroy(); } catch {}
            try { fs.rmSync(destPartPath, { force: true }); } catch {}
            reject(err);
          };

          res.on("data", (chunk) => {
            downloadedBytes += chunk.length;
            hash.update(chunk);
            const now = Date.now();
            if (now - lastUiEmit >= 200 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
              lastUiEmit = now;
              const pct = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
              this._setState({
                status: "downloading",
                downloadedBytes,
                totalBytes,
                downloadProgress: pct
              });
            }
          });

          res.on("error", cleanupFail);
          out.on("error", cleanupFail);
          out.on("finish", () => {
            resolve({
              downloadedBytes,
              sha256: hash.digest("hex")
            });
          });
          res.pipe(out);
        }
      );

      req.setTimeout(60000, () => {
        req.destroy(new Error("Update download timed out"));
      });
      req.on("error", (err) => {
        try { fs.rmSync(destPartPath, { force: true }); } catch {}
        reject(err);
      });
    });
  }

  async downloadUpdate() {
    if (this._downloadPromise) return this._downloadPromise;

    if (!this._state.assetUrl || !this._state.assetName) {
      await this.checkForUpdates();
    }
    if (this._state.status === "downloaded" && this._state.downloadedFilePath && fs.existsSync(this._state.downloadedFilePath)) {
      return this.getState();
    }
    if (!this._state.assetUrl || !this._state.assetName) {
      throw new Error("No downloadable installer asset found for this platform");
    }

    this._downloadPromise = (async () => {
      fs.mkdirSync(this.updateDir, { recursive: true });
      const safeFileName = path.basename(this._state.assetName).replace(/[^a-zA-Z0-9._-]/g, "_");
      const finalPath = path.join(this.updateDir, safeFileName);
      const partPath = `${finalPath}.part`;

      this._setState({
        status: "downloading",
        downloadedBytes: 0,
        downloadProgress: 0,
        error: ""
      });
      this.logger?.info("Updater", `Downloading ${safeFileName} from ${this._state.assetUrl}`);

      try {
        const { downloadedBytes, sha256 } = await this._downloadFileWithRedirects(
          this._state.assetUrl,
          partPath,
          this._state.assetSize
        );

        if (this._state.assetDigest && this._state.assetDigest.startsWith("sha256:")) {
          const expected = this._state.assetDigest.slice(7).trim().toLowerCase();
          if (expected && sha256.toLowerCase() !== expected) {
            try { fs.rmSync(partPath, { force: true }); } catch {}
            throw new Error("Downloaded installer SHA-256 digest mismatch");
          }
        }

        fs.renameSync(partPath, finalPath);
        if (process.platform === "linux" && safeFileName.toLowerCase().endsWith(".appimage")) {
          try { fs.chmodSync(finalPath, 0o755); } catch {}
        }

        this.logger?.info("Updater", `Update downloaded cleanly: ${finalPath} (${downloadedBytes} B, sha256=${sha256.slice(0, 12)}...)`);
        return this._setState({
          status: "downloaded",
          downloadProgress: 100,
          downloadedBytes,
          totalBytes: downloadedBytes,
          downloadedFilePath: finalPath,
          error: ""
        });
      } catch (err) {
        const msg = err?.message || String(err);
        this.logger?.error("Updater", `Update download failed: ${msg}`, { alwaysConsole: true });
        this._setState({ status: "error", error: msg });
        throw err;
      } finally {
        this._downloadPromise = null;
      }
    })();

    return this._downloadPromise;
  }

  async installUpdate() {
    if (this._state.status !== "downloaded" || !this._state.downloadedFilePath || !fs.existsSync(this._state.downloadedFilePath)) {
      await this.downloadUpdate();
    }

    const installerPath = this._state.downloadedFilePath;
    if (!installerPath || !fs.existsSync(installerPath)) {
      throw new Error("Downloaded installer file is missing");
    }

    this._setState({ status: "installing", error: "" });
    this.logger?.info("Updater", `Launching installer: ${installerPath}`);

    try {
      await this.onBeforeInstall?.(installerPath);

      if (this.installerLauncher) {
        await this.installerLauncher(installerPath);
      } else if (process.platform === "win32") {
        const child = spawn(installerPath, [], {
          detached: true,
          stdio: "ignore"
        });
        child.unref();
      } else if (process.platform === "darwin") {
        const child = spawn("open", [installerPath], {
          detached: true,
          stdio: "ignore"
        });
        child.unref();
      } else {
        const opener = installerPath.toLowerCase().endsWith(".appimage") ? installerPath : "xdg-open";
        const args = opener === installerPath ? [] : [installerPath];
        const child = spawn(opener, args, {
          detached: true,
          stdio: "ignore"
        });
        child.unref();
      }

      if (this.onTriggerQuit) {
        setTimeout(() => {
          this.onTriggerQuit(installerPath);
        }, 500).unref?.();
      }

      return this.getState();
    } catch (err) {
      const msg = err?.message || String(err);
      this.logger?.error("Updater", `Install launch failed: ${msg}`, { alwaysConsole: true });
      this._setState({ status: "error", error: msg });
      throw err;
    }
  }
}
