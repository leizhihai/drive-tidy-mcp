import * as fs from "node:fs/promises";
import * as crypto from "node:crypto";
import * as path from "node:path";

export interface DuplicateGroup {
  hash: string;
  size: number;
  files: string[]; // 完整路径，第一个为“保留候选”（最旧的文件排前）
}

const SAMPLE_BYTES = 64 * 1024;

async function hashPartial(filePath: string): Promise<string | null> {
  try {
    const st = await fs.stat(filePath);
    if (st.size === 0) return null;
    const fh = await fs.open(filePath, "r");
    try {
      const head = Buffer.alloc(Math.min(SAMPLE_BYTES, st.size));
      await fh.read(head, 0, head.length, 0);
      let tail = Buffer.alloc(0);
      if (st.size > SAMPLE_BYTES * 2) {
        tail = Buffer.alloc(SAMPLE_BYTES);
        await fh.read(tail, 0, SAMPLE_BYTES, st.size - SAMPLE_BYTES);
      }
      return crypto.createHash("sha1").update(head).update(tail).digest("hex");
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

async function hashFull(filePath: string): Promise<string | null> {
  try {
    const h = crypto.createHash("sha256");
    const fh = await fs.open(filePath, "r");
    try {
      const buf = Buffer.alloc(1024 * 1024);
      let bytes = 0;
      while (true) {
        const { bytesRead } = await fh.read(buf, 0, buf.length, null);
        if (bytesRead === 0) break;
        h.update(buf.subarray(0, bytesRead));
        bytes += bytesRead;
      }
      return bytes > 0 ? h.digest("hex") : null;
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/**
 * 两阶段去重：先按 (大小, 首尾采样) 分组，再对候选组做全量 SHA-256。
 * 返回完全相同的文件组（每组至少 2 个文件）。
 */
export async function findDuplicates(
  roots: string[],
  opts: { minSize?: number; maxFiles?: number } = {},
): Promise<{ groups: DuplicateGroup[]; scanned: number; candidates: number; skippedByLimit: boolean }> {
  const minSize = opts.minSize ?? 1024;
  const maxFiles = opts.maxFiles ?? 50000;

  // 收集候选：按 size 分桶
  const bySize = new Map<number, string[]>();
  let scanned = 0;
  const errors: string[] = [];

  async function walk(dir: string, depth: number): Promise<void> {
    if (scanned >= maxFiles) return;
    if (depth > 12) return;
    let items;
    try {
      items = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (scanned >= maxFiles) return;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (/^\$recycle\.bin|system volume information|node_modules|\.git$/i.test(item.name)) continue;
        await walk(full, depth + 1);
      } else if (item.isFile()) {
        try {
          const st = await fs.stat(full);
          if (st.size < minSize) continue;
          scanned++;
          const list = bySize.get(st.size);
          if (list) list.push(full);
          else bySize.set(st.size, [full]);
        } catch { /* ignore */ }
      }
    }
  }

  for (const r of roots) await walk(path.resolve(r), 0);

  // 大小唯一 → 不可能重复
  const sizeDup = [...bySize.entries()].filter(([, v]) => v.length > 1);
  const candidates = sizeDup.reduce((n, [, v]) => n + v.length, 0);

  // 采样哈希二次分组
  const bySample = new Map<string, string[]>();
  for (const [, files] of sizeDup) {
    for (const f of files) {
      const h = await hashPartial(f);
      if (!h) continue;
      const key = h;
      const list = bySample.get(key);
      if (list) list.push(f);
      else bySample.set(key, [f]);
    }
  }

  // 全量哈希三次分组
  const byFull = new Map<string, DuplicateGroup[]>();
  for (const [, files] of bySample) {
    if (files.length < 2) continue;
    for (const f of files) {
      const h = await hashFull(f);
      if (!h) continue;
      const st = await fs.stat(f).catch(() => null);
      if (!st) continue;
      const key = `${st.size}:${h}`;
      let groups = byFull.get(key);
      if (!groups) { groups = []; byFull.set(key, groups); }
      let g = groups.find((x) => x.hash === h);
      if (!g) { g = { hash: h, size: st.size, files: [] }; groups.push(g); }
      g.files.push(f);
    }
  }

  const groups: DuplicateGroup[] = [];
  for (const list of byFull.values()) {
    for (const g of list) {
      if (g.files.length < 2) continue;
      // 最旧的排前（保留候选），路径短的优先（根目录文件保留）
      g.files.sort((a, b) => {
        const sa = a.length, sb = b.length;
        if (sa !== sb) return sa - sb;
        return a.localeCompare(b);
      });
      groups.push(g);
    }
  }
  groups.sort((a, b) => (b.size * (b.files.length - 1)) - (a.size * (a.files.length - 1)));
  return {
    groups,
    scanned,
    candidates,
    skippedByLimit: scanned >= maxFiles,
  };
}
