// stdio 握手测试：起 server → initialize → tools/list → call scan_directory
import { spawn } from "node:child_process";
import * as path from "node:path";

const serverPath = path.resolve(process.argv[2] ?? "dist/index.js");
const fixture = path.resolve(process.argv[3] ?? "test/fixture");

const child = spawn(process.execPath, [serverPath], {
  stdio: ["pipe", "pipe", "pipe"],
  // 把大目标阈值压到 1 字节，验证 confirmLarge 拒绝路径（不真执行）
  env: { ...process.env, DRIVE_TIDY_LARGE_BYTES: "1" },
});
let buf = "";
const pending = new Map();
child.stdout.on("data", (d) => {
  buf += d.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      const resolver = pending.get(msg.id);
      if (resolver) { pending.delete(msg.id); resolver(msg); }
    } catch { /* ignore partial */ }
  }
});
child.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));

let seq = 0;
function request(method, params) {
  const id = ++seq;
  const p = new Promise((resolve, reject) => {
    pending.set(id, resolve);
    setTimeout(() => reject(new Error(`timeout on ${method}`)), 8000);
  });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return p;
}
function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

try {
  const init = await request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "0.0.1" },
  });
  console.log("INIT:", init.result.serverInfo);
  notify("notifications/initialized", {});

  const list = await request("tools/list", {});
  const tools = list.result.tools.map((t) => t.name);
  console.log("TOOLS:", tools.join(", "));
  const expected = ["scan_directory", "find_duplicates", "send_to_recycle_bin"];
  const missing = expected.filter((n) => !tools.includes(n));
  if (missing.length) throw new Error(`missing tools: ${missing}`);

  const call = await request("tools/call", {
    name: "scan_directory",
    arguments: { path: fixture, maxDepth: 5, topEntries: 10 },
  });
  const text = call.result.content[0].text;
  const data = JSON.parse(text);
  console.log("SCAN_CALL:", data["扫描"], "| categories:", (data["类别汇总"] || []).join("; "));

  // dry-run 删除：默认 execute=false 不应真删，且要报告体积
  const dry = await request("tools/call", {
    name: "send_to_recycle_bin",
    arguments: { paths: [path.join(fixture, "c.txt")] },
  });
  const dryData = JSON.parse(dry.result.content[0].text);
  if (dryData["模式"] !== "dry-run（未执行）") throw new Error("dry-run not respected");
  if (!dryData["合计"]) throw new Error("dry-run must report total size");
  if (dryData["合计"].indexOf("B") < 0) throw new Error("total size not formatted");
  console.log("DRY_RUN: OK, 合计 =", dryData["合计"], dryData["⚠_警告"] ? "| 有大目标警告" : "");

  // 阈值内 execute=true 会被允许（用 fixture 无法真删成功也没关系，这里只测阈值网关）：
  // 阈值=1 时 execute 无 confirmLarge 必须被拒绝
  const guard = await request("tools/call", {
    name: "send_to_recycle_bin",
    arguments: { paths: [path.join(fixture, "c.txt")], execute: true },
  });
  if (!guard.result.isError || !guard.result.content[0].text.includes("confirmLarge")) {
    throw new Error("large-target guard did not fire");
  }
  console.log("LARGE_GUARD: OK (refused without confirmLarge)");
  // 校验 c.txt 还在（拒绝即未删）
  await import("node:fs/promises").then((fs) => fs.stat(path.join(fixture, "c.txt")));
  console.log("TARGET_INTACT: OK (c.txt still exists)");

  console.log("HANDSHAKE PASS");
  child.kill();
  process.exit(0);
} catch (e) {
  console.error("HANDSHAKE FAIL:", e.message);
  child.kill();
  process.exit(1);
}
