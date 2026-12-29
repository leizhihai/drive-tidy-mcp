#!/usr/bin/env node
/**
 * drive-tidy-mcp — 本地磁盘管家 MCP Server
 *
 * 三个工具：
 *  scan_directory     扫描目录，按类别汇总体积 + 列出最大文件
 *  find_duplicates    两阶段（采样→全量哈希）重复文件检测
 *  send_to_recycle_bin  把文件送进回收站（默认 dry-run，需 execute:true 才真执行）
 *
 * 安全设计：删除只进回收站，可随时恢复；不碰系统目录。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { scanDirectory } from "./scan.js";
import { findDuplicates } from "./dedupe.js";
import { sendToRecycleBin, measureTargets } from "./recycle.js";

/** 超过此体积执行前必须 confirmLarge —— 回收站配额装不下会被 Windows 永久删除（env 仅用于测试） */
const LARGE_TARGET_BYTES =
  Number(process.env.DRIVE_TIDY_LARGE_BYTES ?? 4 * 1024 * 1024 * 1024);

const server = new McpServer({ name: "drive-tidy-mcp", version: "0.1.0" });

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function err(message: string) {
  return { content: [{ type: "text" as const, text: `ERROR: ${message}` }], isError: true as const };
}
function fmtBytes(n: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

server.registerTool(
  "scan_directory",
  {
    title: "扫描目录",
    description:
      "递归扫描一个目录，按类别（视频/图片/安装包/压缩包/缓存垃圾/备份/文档/代码…）汇总文件数和体积，并列出体积最大的文件。用于摸清一块磁盘里东西都去哪了。",
    inputSchema: {
      path: z.string().describe("要扫描的目录绝对路径，如 D:/"),
      maxDepth: z.number().int().min(1).max(20).default(6).describe("最大递归深度"),
      topEntries: z.number().int().min(1).max(1000).default(200).describe("返回多少条最大文件"),
    },
  },
  async ({ path, maxDepth, topEntries }) => {
    try {
      const r = await scanDirectory(path, { maxDepth, topEntries });
      const summary = Object.entries(r.categories)
        .sort((a, b) => b[1].bytes - a[1].bytes)
        .map(([cat, v]) => `${cat}: ${v.count} 个 / ${fmtBytes(v.bytes)}`);
      const top = r.entries.slice(0, 50).map((e) => ({
        size: fmtBytes(e.size),
        category: e.category,
        path: e.path,
        ...(e.sensitive ? { warning: "疑似敏感文件" } : {}),
      }));
      return ok({
        根目录: r.root,
        扫描: `${r.scannedDirs} 个目录 / ${r.scannedFiles} 个文件 / 共 ${fmtBytes(r.totalBytes)}`,
        类别汇总: summary,
        最大文件Top50: top,
        读取失败: r.errors,
      });
    } catch (e) {
      return err((e as Error).message);
    }
  },
);

server.registerTool(
  "find_duplicates",
  {
    title: "查找重复文件",
    description:
      "在指定目录（可多个）里找内容完全相同的文件：先按大小+首尾采样过滤，再对候选做全量 SHA-256。返回重复组，每组第一个文件是建议保留的，其余是可清理的副本。",
    inputSchema: {
      paths: z.array(z.string()).min(1).describe("要检查的目录列表"),
      minSize: z.number().int().min(0).default(1024).describe("忽略小于此字节数的文件"),
      maxFiles: z.number().int().min(100).max(200000).default(50000).describe("最多扫描多少文件（防全盘跑死）"),
    },
  },
  async ({ paths, minSize, maxFiles }) => {
    try {
      const r = await findDuplicates(paths, { minSize, maxFiles });
      const groups = r.groups.slice(0, 100).map((g) => ({
        单个文件: fmtBytes(g.size),
        可释放: fmtBytes(g.size * (g.files.length - 1)),
        保留建议: g.files[0],
        副本: g.files.slice(1),
      }));
      const reclaim = r.groups.reduce((n, g) => n + g.size * (g.files.length - 1), 0);
      return ok({
        扫描文件数: r.scanned,
        重复组数: r.groups.length,
        预计可释放: fmtBytes(reclaim),
        达到扫描上限: r.skippedByLimit ? "是（可调大 maxFiles）" : "否",
        重复组Top100: groups,
      });
    } catch (e) {
      return err((e as Error).message);
    }
  },
);

server.registerTool(
  "send_to_recycle_bin",
  {
    title: "送入回收站",
    description:
      "把指定文件/目录移入 Windows 回收站（可随时恢复，不是永久删除）。默认 dry-run 只预演不执行；确认清单无误后传 execute:true 真正执行。总大小超过 4GB 时必须再传 confirmLarge:true（回收站配额可能装不下，超配额部分会被 Windows 永久删除）。系统目录和空列表会被拒绝。",
    inputSchema: {
      paths: z.array(z.string()).min(1).max(500).describe("要移入回收站的绝对路径列表"),
      execute: z.boolean().default(false).describe("false=只预演（默认）；true=真正执行"),
      confirmLarge: z
        .boolean()
        .default(false)
        .describe("目标总大小 >4GB 时执行的必要确认（回收站配额约 5%/盘，超额会被永久删除）"),
    },
  },
  async ({ paths, execute, confirmLarge }) => {
    try {
      const forbidden = /\\(windows|windowsapps|program files|programdata|\\$recycle\.bin|system volume information)(\\|$)/i;
      const bad = paths.filter((p) => forbidden.test(p) || !/^[a-zA-Z]:[\\/]/.test(p) && !p.startsWith("\\\\"));
      if (bad.length > 0) {
        return err(`拒绝执行：以下路径是系统路径或非绝对路径 → ${bad.slice(0, 5).join(" | ")}`);
      }
      const measure = await measureTargets(paths);
      const large = measure.totalBytes > LARGE_TARGET_BYTES;
      const preview = measure.details.map((d) => ({
        path: d.path,
        大小: fmtBytes(d.bytes),
        类型: d.isDir ? "目录" : "文件",
      }));

      if (!execute) {
        return ok({
          模式: "dry-run（未执行）",
          将移入回收站: preview,
          合计: `${fmtBytes(measure.totalBytes)} / ${measure.fileCount} 个文件`,
          ...(large
            ? {
                "⚠_警告": "目标超过 4GB：回收站配额（约盘容量 5%）可能装不下，装不下的部分会被 Windows 直接永久删除、不可恢复！确认要继续，执行时必须传 confirmLarge:true。",
              }
            : {}),
          提示: "确认无误后，带 execute:true 重新调用才会真正执行。执行后仍可在回收站找回。",
        });
      }
      if (large && !confirmLarge) {
        return err(
          `目标合计 ${fmtBytes(measure.totalBytes)} 超过 4GB 阈值。回收站配额（通常为盘容量 5%~10%）可能装不下，装不下的部分会被永久删除、不可恢复。若确认继续，带 confirmLarge:true 重新调用。`,
        );
      }
      const r = await sendToRecycleBin(paths);
      return ok({
        模式: "已执行",
        成功移入回收站: r.moved,
        失败: r.failed,
        ...(large
          ? { "⚠_提示": "目标较大：回收站若超出配额，超限部分已被 Windows 永久删除，不可还原。" }
          : { 提示: "如需彻底释放空间，清空回收站才生效；误删的可从回收站还原。" }),
      });
    } catch (e) {
      return err((e as Error).message);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("drive-tidy-mcp running on stdio");
}

main().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
