import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function applyDependencyPatches(baseDir = ROOT) {
  const targetPatch = (relPath, replacer) => {
    const fullPath = path.join(baseDir, relPath);
    if (!fs.existsSync(fullPath)) return false;
    const original = fs.readFileSync(fullPath, "utf8");
    const updated = replacer(original);
    if (updated !== original) {
      fs.writeFileSync(fullPath, updated, "utf8");
      return true;
    }
    return false;
  };

  const patchedUint8 = targetPatch("node_modules/uint8-util/dist/src/node.js", (src) => {
    const target = "export const arr2hex = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('hex');";
    const replacement = "export const arr2hex = (data) => typeof data === 'string' ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('hex');";
    return src.includes(target) ? src.replace(target, replacement) : src;
  });

  const patchedTorrent = targetPatch("node_modules/webtorrent/lib/torrent.js", (src) => {
    const target = "this._debugId = arr2hex(parsedTorrent.infoHash).substring(0, 7)";
    const replacement = "this._debugId = (typeof parsedTorrent.infoHash === 'string' ? parsedTorrent.infoHash : arr2hex(parsedTorrent.infoHash)).substring(0, 7)";
    return src.includes(target) ? src.replaceAll(target, replacement) : src;
  });

  return { patchedUint8, patchedTorrent };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = applyDependencyPatches(ROOT);
  if (res.patchedUint8) console.log("[postinstall] patched node_modules/uint8-util/dist/src/node.js");
  if (res.patchedTorrent) console.log("[postinstall] patched node_modules/webtorrent/lib/torrent.js");
}
