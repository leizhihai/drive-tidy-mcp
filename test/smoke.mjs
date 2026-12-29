// 冒烟测试：直接调用 scan / dedupe 核心逻辑
import * as path from "node:path";

const root = process.argv[2] ?? "test/fixture";
const dist = process.argv[3] ?? "dist";

const toUrl = (p) => new URL(`file:///${p.replace(/\\/g, "/")}`);
const { scanDirectory } = await import(toUrl(path.resolve(dist, "scan.js")).href);
const { findDuplicates } = await import(toUrl(path.resolve(dist, "dedupe.js")).href);

const r = await scanDirectory(root, { maxDepth: 5, topEntries: 50 });
console.log(`SCAN: ${r.scannedFiles} files, ${r.totalBytes} bytes, dirs=${r.scannedDirs}`);
console.log("CATS:", JSON.stringify(r.categories, null, 2));
if (r.errors.length) console.log("ERRORS:", r.errors);

const d = await findDuplicates([root], { minSize: 10 });
console.log(`DUP: scanned=${d.scanned} groups=${d.groups.length} limitHit=${d.skippedByLimit}`);
let pass = true;
for (const g of d.groups) {
  const short = (f) => path.basename(f);
  console.log(`  keep=${short(g.files[0])} dups=[${g.files.slice(1).map(short).join(", ")}] size=${g.size}`);
}
if (d.groups.length !== 2) {
  console.log("FAIL: expected exactly 2 duplicate groups (a/b.txt + big1.bin copy)");
  pass = false;
}
if (r.scannedFiles !== 6) {
  console.log(`FAIL: expected 6 files in fixture, got ${r.scannedFiles}`);
  pass = false;
}
console.log(pass ? "SMOKE PASS" : "SMOKE FAIL");
process.exit(pass ? 0 : 1);
