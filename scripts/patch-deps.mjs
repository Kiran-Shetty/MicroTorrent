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

  const patchedNsisSection = targetPatch("node_modules/app-builder-lib/templates/nsis/installSection.nsh", (src) => {
    let next = src;
    next = next.replace("  SetDetailsPrint none", "  SetDetailsPrint both\n  DetailPrint \"Preparing ${PRODUCT_NAME} installation...\"");
    if (!next.includes("Checking for previous installation...")) {
      next = next.replace(
        "!insertmacro uninstallOldVersion SHELL_CONTEXT",
        "DetailPrint \"Checking for previous installation...\"\n!insertmacro uninstallOldVersion SHELL_CONTEXT"
      );
    }
    if (!next.includes("Extracting ${PRODUCT_NAME} files to")) {
      next = next.replace(
        "!insertmacro installApplicationFiles",
        "DetailPrint \"Extracting ${PRODUCT_NAME} files to $INSTDIR...\"\n!insertmacro installApplicationFiles\nDetailPrint \"Creating shortcuts and registry entries...\""
      );
    }
    if (!next.includes("Registering file and magnet associations...")) {
      next = next.replace(
        "!ifmacrodef registerFileAssociations\n  !insertmacro registerFileAssociations",
        "!ifmacrodef registerFileAssociations\n  DetailPrint \"Registering file and magnet associations...\"\n  !insertmacro registerFileAssociations"
      );
    }
    return next;
  });

  const patchedNsis7z = targetPatch("node_modules/app-builder-lib/templates/nsis/include/extractAppPackage.nsh", (src) => {
    const target = 'Nsis7z::Extract "${FILE}"';
    const replacement = 'Nsis7z::ExtractWithDetails "${FILE}" "Extracting files... %s"';
    return src.includes(target) ? src.replaceAll(target, replacement) : src;
  });

  return { patchedUint8, patchedTorrent, patchedNsisSection, patchedNsis7z };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = applyDependencyPatches(ROOT);
  if (res.patchedUint8) console.log("[postinstall] patched node_modules/uint8-util/dist/src/node.js");
  if (res.patchedTorrent) console.log("[postinstall] patched node_modules/webtorrent/lib/torrent.js");
  if (res.patchedNsisSection) console.log("[postinstall] patched node_modules/app-builder-lib/templates/nsis/installSection.nsh");
  if (res.patchedNsis7z) console.log("[postinstall] patched node_modules/app-builder-lib/templates/nsis/include/extractAppPackage.nsh");
}
