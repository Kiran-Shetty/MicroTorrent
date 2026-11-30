import dgram from "node:dgram";
import crypto from "node:crypto";
import net from "node:net";
import { computeBroadcastIpv4 } from "./networkManager.js";

export const LSD_MULTICAST_HOST = "239.192.152.143";
export const LSD_PORT = 6771;

export function buildLsdAnnounce({ infoHash, port, cookie, host = `${LSD_MULTICAST_HOST}:${LSD_PORT}` }) {
  const cleanHash = String(infoHash || "").trim().toLowerCase();
  const numPort = Number(port);
  if (!/^[0-9a-f]{40}$/.test(cleanHash) || !Number.isInteger(numPort) || numPort < 1 || numPort > 65535) {
    return null;
  }
  return (
    `BT-SEARCH * HTTP/1.1\r\n` +
    `Host: ${host}\r\n` +
    `Port: ${numPort}\r\n` +
    `Infohash: ${cleanHash}\r\n` +
    `cookie: ${cookie}\r\n\r\n`
  );
}

export function parseLsdAnnounce(raw) {
  const text = typeof raw === "string" ? raw : Buffer.isBuffer(raw) ? raw.toString("utf8") : "";
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  if (!lines[0] || !lines[0].trim().toUpperCase().startsWith("BT-SEARCH ")) {
    return null;
  }

  let host = "";
  let port = 0;
  let cookie = "";
  const infoHashes = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (key === "host") {
      host = val;
    } else if (key === "port") {
      const parsedPort = Number.parseInt(val, 10);
      if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
        port = parsedPort;
      }
    } else if (key === "infohash") {
      if (/^[0-9a-fA-F]{40}$/.test(val)) {
        infoHashes.push(val.toLowerCase());
      }
    } else if (key === "cookie") {
      cookie = val;
    }
  }

  if (!port || infoHashes.length === 0) return null;
  if (host && !host.includes(LSD_MULTICAST_HOST) && !host.toLowerCase().includes("ff15::efc0:988f")) {
    return null;
  }

  return { port, infoHashes, cookie };
}

/**
 * Multi-adapter BEP-14 Local Service Discovery announcer & listener.
 * Replaces WebTorrent's single-socket 5-minute bittorrent-lsd so peers on
 * local Wi-Fi / Ethernet networks find each other within seconds.
 */
export class LanDiscovery {
  constructor(options = {}) {
    this.networkManager = options.networkManager || null;
    this.logger = options.logger || null;
    this.getClientPort = typeof options.getClientPort === "function" ? options.getClientPort : () => 0;
    this.getActiveHashes = typeof options.getActiveHashes === "function" ? options.getActiveHashes : () => [];
    this.onPeerDiscovered = typeof options.onPeerDiscovered === "function" ? options.onPeerDiscovered : null;

    this.lsdPort = Number.isInteger(options.lsdPort) && options.lsdPort >= 0 ? options.lsdPort : LSD_PORT;
    this.multicastHost = options.multicastHost || LSD_MULTICAST_HOST;
    this.cookie = options.cookie || `microtorrent-lsd-${crypto.randomBytes(8).toString("hex")}`;
    this.announceIntervalMs = Number(options.announceIntervalMs) || 25_000;

    this.socket = null;
    this.listening = false;
    this.destroyed = false;
    this._receiveEnabled = false;
    this._joinedAdapters = new Set();
    this._recentPeers = new Map();
    this._intervalTimer = null;
    this._burstTimers = new Set();
  }

  start() {
    if (this.destroyed || this.socket) return;
    this._bindSocket(this.lsdPort, true);
  }

  _bindSocket(port, allowFallbackToEphemeral) {
    if (this.destroyed) return;
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    this.socket = sock;

    sock.on("message", (msg, rinfo) => this._handleMessage(msg, rinfo));

    sock.on("error", (err) => {
      const code = err?.code || "";
      if (!this.listening && allowFallbackToEphemeral && (code === "EADDRINUSE" || code === "EACCES")) {
        this.logger?.warn("LAN", `UDP port ${port} unavailable (${code}); using send-only LAN announcer`);
        try { sock.close(); } catch {}
        if (this.socket === sock) {
          this.socket = null;
          this._bindSocket(0, false);
        }
        return;
      }
      this.logger?.debug("LAN", `UDP discovery warning: ${err?.message || err}`);
    });

    sock.on("listening", () => {
      if (this.destroyed || this.socket !== sock) return;
      this.listening = true;
      const boundPort = sock.address()?.port || port;
      this._receiveEnabled = boundPort === this.lsdPort && this.lsdPort > 0;

      try { sock.setBroadcast(true); } catch {}
      try { sock.setMulticastTTL(1); } catch {}
      try { sock.setMulticastLoopback(true); } catch {}

      if (this._receiveEnabled) {
        this._refreshMemberships();
      }

      this._scheduleBursts();
      if (!this._intervalTimer) {
        this._intervalTimer = setInterval(() => {
          if (this._receiveEnabled) this._refreshMemberships();
          this.announceAll();
        }, this.announceIntervalMs);
        this._intervalTimer.unref?.();
      }

      this.logger?.info("LAN", `Local Peer Discovery active (udp:${boundPort}, multicast=${this.multicastHost}:${this.lsdPort})`);
    });

    try {
      sock.bind(port);
    } catch (err) {
      if (allowFallbackToEphemeral) {
        try { sock.close(); } catch {}
        this.socket = null;
        this._bindSocket(0, false);
      }
    }
  }

  _getLanAdapters() {
    if (!this.networkManager) return [];
    const all = this.networkManager.refreshInterfaces(false).filter((a) => Boolean(a.ipv4));
    const physical = all.filter((a) => !a.isVirtual);
    return physical.length > 0 ? physical : all;
  }

  _refreshMemberships() {
    if (!this.socket || !this.listening || !this._receiveEnabled) return;
    const adapters = this._getLanAdapters();
    if (adapters.length === 0) {
      if (!this._joinedAdapters.has("default")) {
        try {
          this.socket.addMembership(this.multicastHost);
          this._joinedAdapters.add("default");
        } catch {}
      }
      return;
    }

    for (const adapter of adapters) {
      if (this._joinedAdapters.has(adapter.ipv4)) continue;
      try {
        this.socket.addMembership(this.multicastHost, adapter.ipv4);
        this._joinedAdapters.add(adapter.ipv4);
      } catch {}
    }
  }

  _scheduleBursts() {
    for (const delay of [250, 2000, 6000]) {
      const t = setTimeout(() => {
        this._burstTimers.delete(t);
        this.announceAll();
      }, delay);
      t.unref?.();
      this._burstTimers.add(t);
    }
  }

  announceTorrent(infoHash) {
    if (this.destroyed || !this.listening || !this.socket || !infoHash) return;
    const torrentPort = this.getClientPort();
    if (!torrentPort || torrentPort <= 0) return;

    const payload = buildLsdAnnounce({
      infoHash,
      port: torrentPort,
      cookie: this.cookie,
      host: `${this.multicastHost}:${this.lsdPort}`
    });
    if (!payload) return;

    const buf = Buffer.from(payload, "utf8");
    const targetPort = this.lsdPort || LSD_PORT;
    const adapters = this._getLanAdapters();

    if (adapters.length === 0) {
      try { this.socket.send(buf, targetPort, this.multicastHost); } catch {}
      return;
    }

    for (const adapter of adapters) {
      try {
        this.socket.setMulticastInterface(adapter.ipv4);
        this.socket.send(buf, targetPort, this.multicastHost);
      } catch {}
      const bcast = computeBroadcastIpv4(adapter.ipv4, adapter.netmask);
      if (bcast) {
        try {
          this.socket.send(buf, targetPort, bcast);
        } catch {}
      }
    }
  }

  announceAll() {
    if (this.destroyed || !this.listening) return;
    const hashes = this.getActiveHashes();
    if (!Array.isArray(hashes) || hashes.length === 0) return;
    for (const infoHash of hashes) {
      this.announceTorrent(infoHash);
    }
  }

  _handleMessage(msg, rinfo) {
    if (this.destroyed || !rinfo?.address) return;
    const parsed = parseLsdAnnounce(msg);
    if (!parsed) return;
    if (parsed.cookie && parsed.cookie === this.cookie) return;

    const remoteAddr = rinfo.address.startsWith("::ffff:") ? rinfo.address.slice(7) : rinfo.address;
    if (net.isIPv4(remoteAddr) === false) return;

    const selfPort = this.getClientPort();
    const localIps = new Set(this._getLanAdapters().map((a) => a.ipv4));
    localIps.add("127.0.0.1");
    if (selfPort > 0 && parsed.port === selfPort && localIps.has(remoteAddr)) {
      return;
    }

    const activeSet = new Set(this.getActiveHashes());
    const now = Date.now();
    for (const hash of parsed.infoHashes) {
      if (!activeSet.has(hash)) continue;
      const peerAddr = `${remoteAddr}:${parsed.port}`;
      const cacheKey = `${hash}:${peerAddr}`;
      const lastSeen = this._recentPeers.get(cacheKey) || 0;
      if (now - lastSeen < 15_000) continue;
      this._recentPeers.set(cacheKey, now);

      if (this._recentPeers.size > 500) {
        for (const [k, ts] of this._recentPeers.entries()) {
          if (now - ts > 60_000) this._recentPeers.delete(k);
        }
      }

      this.onPeerDiscovered?.(hash, peerAddr, "lsd");
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.listening = false;

    for (const t of this._burstTimers) clearTimeout(t);
    this._burstTimers.clear();

    if (this._intervalTimer) {
      clearInterval(this._intervalTimer);
      this._intervalTimer = null;
    }
    if (this.socket) {
      try { this.socket.close(); } catch {}
      this.socket = null;
    }
    this._joinedAdapters.clear();
    this._recentPeers.clear();
  }
}
