import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** 递归统计目标总字节数（目录 st.size 不含内容，必须自己累加） */
export async function measureTargets(
  targets: string[],
): Promise<{ totalBytes: number; fileCount: number; details: Array<{ path: string; bytes: number; isDir: boolean }> }> {
  const details: Array<{ path: string; bytes: number; isDir: boolean }> = [];
  let totalBytes = 0;
  let fileCount = 0;

  async function walk(p: string): Promise<number> {
    const st = await fs.stat(p).catch(() => null);
    if (!st) return 0;
    if (st.isFile()) {
      fileCount++;
      return st.size;
    }
    if (!st.isDirectory()) return 0;
    let sum = 0;
    const items = await fs.readdir(p, { withFileTypes: true }).catch(() => []);
    for (const item of items) sum += await walk(path.join(p, item.name));
    return sum;
  }

  for (const t of targets) {
    const bytes = await walk(path.resolve(t));
    const st = await fs.stat(t).catch(() => null);
    const isDir = st?.isDirectory() ?? false;
    if (!st) continue;
    details.push({ path: path.resolve(t), bytes, isDir });
    totalBytes += bytes;
  }
  return { totalBytes, fileCount, details };
}

/**
 * 把文件/目录移入 Windows 回收站（可恢复），而不是永久删除。
 * 走 Visual Basic FileIO 的 SendToRecycleBin。
 *
 * 注意：回收站配额有限（按盘约 5%~10%），超配额的移动会被 Windows
 * 直接永久删除 —— 因此调用方必须先 measureTargets 预检体积。
 */
export async function sendToRecycleBin(targets: string[]): Promise<{ moved: string[]; failed: Array<{ path: string; error: string }> }> {
  const moved: string[] = [];
  const failed: Array<{ path: string; error: string }> = [];
  for (const t of targets) {
    try {
      await fs.access(t);
      // 通过 COM 的 Namespace(0xA)=回收站? 不对——用 Shell.Application 的 NameSpace 来源删除会永久删。
      // 正确做法：InvokeVerb("delete") 触发系统确认删除（进回收站）。
      const ps = `Add-Type -AssemblyName Microsoft.VisualBasic;
[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${t.replace(/'/g, "''")}','OnlyErrorDialogs','SendToRecycleBin')`;
      await execFileAsync("powershell.exe", ["-NoProfile", "-Command", ps], { windowsHide: true });
      moved.push(t);
    } catch (e) {
      // 目录走 DeleteDirectory
      try {
        const ps = `Add-Type -AssemblyName Microsoft.VisualBasic;
[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${t.replace(/'/g, "''")}','OnlyErrorDialogs','SendToRecycleBin')`;
        await execFileAsync("powershell.exe", ["-NoProfile", "-Command", ps], { windowsHide: true });
        moved.push(t);
      } catch (e2) {
        failed.push({ path: t, error: (e2 as Error).message.slice(0, 300) });
      }
    }
  }
  return { moved, failed };
}
