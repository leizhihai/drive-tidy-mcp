// 命令行调用 drive-tidy 的扫描逻辑（MCP 未连接时也能用）
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const dist = path.resolve(import.meta.dirname, "../dist");
const { scanDirectory } = await import(pathToFileURL(path.join(dist, "scan.js")).href);
const { findDuplicates } = await import(pathToFileURL(path.join(dist, "dedupe.js")).href);

const fmt = (n) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
};

const target = process.argv[2] ?? "D:/";
const mode = process.argv[3] ?? "scan";

if (mode === "scan") {
  console.log(`扫描 ${target} ...`);
  const t0 = Date.now();
  const r = await scanDirectory(target, { maxDepth: 6, topEntries: 100 });
  console.log(`\n用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`根目录: ${r.root}`);
  console.log(`规模: ${r.scannedDirs} 个目录 / ${r.scannedFiles} 个文件 / 共 ${fmt(r.totalBytes)}`);
  console.log(`\n--- 类别汇总（按体积降序）---`);
  for (const [cat, v] of Object.entries(r.categories).sort((a, b) => b[1].bytes - a[1].bytes)) {
    console.log(`${cat.padEnd(8)} ${String(v.count).padStart(6)} 个  ${fmt(v.bytes).padStart(10)}`);
  }
  console.log(`\n--- 最大文件 Top 30 ---`);
  for (const e of r.entries.slice(0, 30)) {
    console.log(`${fmt(e.size).padStart(10)}  [${e.category}]${e.sensitive ? " ⚠敏感" : ""}  ${e.path}`);
  }
  if (r.errors.length) console.log(`\n读取失败 ${r.errors.length} 处:\n` + r.errors.join("\n"));
} else if (mode === "dedupe") {
  console.log(`查重 ${target} ...`);
  const t0 = Date.now();
  const r = await findDuplicates([target], { minSize: 1024 * 64, maxFiles: 30000 });
  const reclaim = r.groups.reduce((n, g) => n + g.size * (g.files.length - 1), 0);
  console.log(`用时 ${((Date.now() - t0) / 1000).toFixed(1)}s | 扫描 ${r.scanned} 文件 | 重复组 ${r.groups.length} | 可释放 ${fmt(reclaim)}`);
  for (const g of r.groups.slice(0, 30)) {
    console.log(`\n${fmt(g.size)} × ${g.files.length} 份（释放 ${fmt(g.size * (g.files.length - 1))}）`);
    console.log(`  保留: ${g.files[0]}`);
    for (const f of g.files.slice(1)) console.log(`  副本: ${f}`);
  }
}
