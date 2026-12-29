import * as fs from "node:fs/promises";
import type { Dirent } from "node:fs";
import * as path from "node:path";
import { categoryOf, isSensitive } from "./category.js";

export interface ScanEntry {
  path: string;
  category: string;
  size: number;
  mtimeMs: number;
  sensitive?: boolean;
}

export interface ScanResult {
  root: string;
  scannedDirs: number;
  scannedFiles: number;
  totalBytes: number;
  errors: string[];
  categories: Record<string, { count: number; bytes: number }>;
  entries: ScanEntry[]; // 仅保留 top N（按体积）
}

const SKIP_DIRS = new Set([
  "$recycle.bin", "system volume information", "windows",
  "windowsapps", "node_modules", ".git", "__pycache__",
]);

export async function scanDirectory(
  root: string,
  opts: { maxDepth?: number; topEntries?: number } = {},
): Promise<ScanResult> {
  const maxDepth = opts.maxDepth ?? 6;
  const topEntries = opts.topEntries ?? 200;
  const errors: string[] = [];
  const categories: ScanResult["categories"] = {};
  const all: ScanEntry[] = [];
  let scannedDirs = 0;
  let scannedFiles = 0;
  let totalBytes = 0;

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    let items: Dirent[];
    try {
      items = await fs.readdir(dir, { withFileTypes: true });
    } catch (e) {
      errors.push(`${dir}: ${(e as Error).message}`);
      return;
    }
    scannedDirs++;
    for (const item of items) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (SKIP_DIRS.has(item.name.toLowerCase())) continue;
        await walk(full, depth + 1);
      } else if (item.isFile()) {
        try {
          const st = await fs.stat(full);
          if (st.isDirectory()) continue; // symlink 目录跳过
          scannedFiles++;
          totalBytes += st.size;
          const cat = categoryOf(full);
          categories[cat] ??= { count: 0, bytes: 0 };
          categories[cat].count++;
          categories[cat].bytes += st.size;
          all.push({
            path: full,
            category: cat,
            size: st.size,
            mtimeMs: st.mtimeMs,
            sensitive: isSensitive(full) || undefined,
          });
        } catch (e) {
          errors.push(`${full}: ${(e as Error).message}`);
        }
      }
    }
  }

  await walk(path.resolve(root), 0);
  all.sort((a, b) => b.size - a.size);
  return {
    root: path.resolve(root),
    scannedDirs,
    scannedFiles,
    totalBytes,
    errors: errors.slice(0, 20),
    categories,
    entries: all.slice(0, topEntries),
  };
}
