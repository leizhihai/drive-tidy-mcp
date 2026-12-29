// 送回收站的命令行入口：node scripts/recycle-run.mjs <路径> [--execute]
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const dist = path.resolve(import.meta.dirname, "../dist");
const { sendToRecycleBin } = await import(pathToFileURL(path.join(dist, "recycle.js")).href);

const target = process.argv[2];
const execute = process.argv.includes("--execute");
if (!target) {
  console.error("用法: node scripts/recycle-run.mjs <路径> [--execute]");
  process.exit(2);
}
const resolved = path.resolve(target);

if (!execute) {
  console.log("dry-run（未执行）将移入回收站:", resolved);
  process.exit(0);
}

const r = await sendToRecycleBin([resolved]);
console.log("已移入回收站:", r.moved.length);
for (const m of r.moved) console.log("  ✓", m);
for (const f of r.failed) console.log("  ✗", f.path, "->", f.error);
process.exit(r.failed.length ? 1 : 0);
