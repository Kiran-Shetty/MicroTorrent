import path from "node:path";

/**
 * Validates and sanitizes a target file path relative to a base directory,
 * preventing Directory Traversal attacks (e.g. `../../etc/passwd` or `..\Windows\System32`).
 */
export function sanitizeFilePath(baseDir, relativePath) {
  if (!relativePath || typeof relativePath !== "string") {
    throw new Error("Invalid relative file path");
  }

  // Remove null bytes and carriage returns
  let cleaned = relativePath.replace(/[\0\r\n]/g, "");

  // Normalize path separators to current OS
  cleaned = cleaned.replace(/[/\\]+/g, path.sep);

  // Prevent Windows absolute drive paths (e.g. C:\)
  cleaned = cleaned.replace(/^[a-zA-Z]:[/\\]?/, "");

  // Resolve against baseDir
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleaned);

  // Enforce boundary check (case-insensitive on Windows filesystems)
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  const targetCmp = process.platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
  const baseCmp = process.platform === "win32" ? resolvedBase.toLowerCase() : resolvedBase;
  const baseSepCmp = process.platform === "win32" ? baseWithSep.toLowerCase() : baseWithSep;
  if (!targetCmp.startsWith(baseSepCmp) && targetCmp !== baseCmp) {
    // If it attempted to escape, safely sanitize by flattening leading traversal dots
    const safeName = path.basename(cleaned);
    return path.join(resolvedBase, safeName);
  }

  return resolvedTarget;
}

/**
 * Validates that an input string is a legitimate BitTorrent Magnet URI or hex infoHash.
 */
export function validateMagnetURI(uri) {
  if (!uri || typeof uri !== "string") return false;
  const trimmed = uri.trim();

  // Valid standard magnet scheme with BitTorrent info hash (xt=urn:btih:...)
  if (/^magnet:\?xt=urn:btih:[a-zA-Z0-9]{32,64}/i.test(trimmed)) {
    return true;
  }

  // Raw 40-character hex infoHash
  if (/^[a-fA-F0-9]{40}$/.test(trimmed)) {
    return true;
  }

  // Raw 32-character base32 infoHash
  if (/^[a-zA-Z2-7]{32}$/.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Returns true if targetPath resolves directly to the OS drive/filesystem root or a protected OS system directory.
 */
export function isUnsafeSystemPath(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return false;
  const resolved = path.resolve(targetPath);
  const parsed = path.parse(resolved);

  if (process.platform === "win32") {
    const lower = resolved.toLowerCase().replace(/[/\\]+$/, "");
    const winRoot = (process.env.SystemRoot || "C:\\Windows").toLowerCase().replace(/[/\\]+$/, "");
    const sysDrive = (process.env.SystemDrive || path.parse(winRoot).root || "C:\\").toLowerCase().replace(/[/\\]+$/, "");
    if (lower === sysDrive) return true;

    const sysDriveWithSep = `${sysDrive}\\`;
    const sysDirs = [
      winRoot,
      path.join(sysDriveWithSep, "windows").toLowerCase(),
      path.join(sysDriveWithSep, "program files").toLowerCase(),
      path.join(sysDriveWithSep, "program files (x86)").toLowerCase(),
      path.join(sysDriveWithSep, "programdata").toLowerCase()
    ];
    return sysDirs.some((dir) => lower === dir || lower.startsWith(`${dir}\\`));
  }

  if (resolved === parsed.root) return true;

  const normalized = resolved.replace(/\/+$/, "");
  const unixDirs = ["/bin", "/sbin", "/usr", "/etc", "/boot", "/dev", "/proc", "/sys", "/System", "/Library"];
  return unixDirs.some((dir) => normalized === dir || normalized.startsWith(`${dir}/`));
}
