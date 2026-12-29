# drive-tidy-mcp

一个用自然语言整理磁盘的 [MCP](https://modelcontextprotocol.io) Server。让 AI 助手帮你**看清**、**找出**、**安全清理**本地硬盘——只进回收站，永不错删。

> 痛点：D 盘堆了 90+ 个顶层文件夹，说不清哪里占空间、哪些是重复备份。手动整理费劲，让 AI 一句话搞定。

## 三个工具

| 工具 | 作用 |
|---|---|
| `scan_directory` | 递归扫描目录，按类别（视频 / 图片 / 安装包 / 压缩包 / 缓存垃圾 / 备份 / 文档 / 代码…）汇总文件数与体积，列出体积最大的文件 |
| `find_duplicates` | 两阶段查重：先按大小 + 首尾 64KB 采样过滤，再对候选做全量 SHA-256。返回重复组，每组第一个是建议保留的 |
| `send_to_recycle_bin` | 把文件/目录移入 **Windows 回收站**（可恢复）。默认 `dry-run` 只预演不执行，传 `execute: true` 才真删；**总大小 > 4GB 还需 `confirmLarge: true`**（回收站配额装不下的部分会被系统永久删除，必须显式确认） |

## 安全设计

- **只进回收站**：删除走 `Microsoft.VisualBasic.FileIO` 的 `SendToRecycleBin`，误删随时还原，永久删除需要你手动清空回收站
- **默认 dry-run**：`send_to_recycle_bin` 不传 `execute: true` 只返回预演清单（含体积统计）
- **大目标强制二次确认**：目标合计 > 4GB 必须再传 `confirmLarge: true`。原因：回收站按盘配额约 5%，**超出配额的文件会被 Windows 直接永久删除**——这是 Windows 的行为，不是本工具能兜底的，所以必须先让你知道
- **拒绝系统路径**：`Windows`、`Program Files`、`$Recycle.Bin`、`System Volume Information` 等直接拒绝
- **扫描有上限**：跳过系统目录和 `node_modules`，`maxFiles` 默认 5 万防止全盘跑死
- **敏感文件提示**：`Key.txt`、`.env`、`id_rsa` 等在扫描结果里标警告

## 安装

```bash
npm install
npm run build
```

### ZCode

`~/.zcode/cli/config.json`：

```json
{
  "mcp": {
    "servers": {
      "drive-tidy": {
        "type": "stdio",
        "command": "node",
        "args": ["/absolute/path/to/drive-tidy-mcp/dist/index.js"]
      }
    }
  }
}
```

### Claude Desktop / 其他 MCP 客户端

```json
{
  "mcpServers": {
    "drive-tidy": {
      "command": "node",
      "args": ["/absolute/path/to/drive-tidy-mcp/dist/index.js"]
    }
  }
}
```

Windows 下 `command` 请用绝对路径（如 `D:\\nodejs\\node.exe`）。

## 试试看

对你的 AI 助手说：

- 「扫一下 D 盘，告诉我什么东西占空间最多」
- 「找出 D:\ 里所有重复的视频，能释放多少空间」
- 「把这几个重复文件送进回收站」（助手会先 dry-run 给你看清单，确认后才执行）

## 开发

```bash
npm run build          # 编译
node test/smoke.mjs    # 核心逻辑冒烟测试
node test/handshake.mjs  # stdio 握手 + tools/list + dry-run 校验
```

## License

MIT
