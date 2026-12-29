import * as path from "node:path";

/** 归类规则：按扩展名 / 目录名把文件分成人类可读的类别 */
const EXT_CATEGORY: Record<string, string> = {
  // 安装包 / 压缩包
  ".exe": "安装包", ".msi": "安装包", ".apk": "安装包",
  ".zip": "压缩包", ".rar": "压缩包", ".7z": "压缩包", ".tar": "压缩包",
  ".gz": "压缩包", ".bz2": "压缩包", ".xz": "压缩包", ".iso": "镜像",
  // 视频 / 音频 / 图片
  ".mp4": "视频", ".mkv": "视频", ".mov": "视频", ".avi": "视频",
  ".flv": "视频", ".webm": "视频", ".wmv": "视频", ".tsv": "视频",
  ".mp3": "音频", ".wav": "音频", ".flac": "音频", ".aac": "音频", ".m4a": "音频",
  ".jpg": "图片", ".jpeg": "图片", ".png": "图片", ".gif": "图片",
  ".webp": "图片", ".bmp": "图片", ".heic": "图片", ".svg": "图片", ".ico": "图片",
  // 文档
  ".pdf": "文档", ".doc": "文档", ".docx": "文档", ".xls": "文档",
  ".xlsx": "文档", ".ppt": "文档", ".pptx": "文档", ".txt": "文档",
  ".md": "文档", ".csv": "文档", ".epub": "文档",
  // 代码
  ".js": "代码", ".ts": "代码", ".tsx": "代码", ".jsx": "代码",
  ".py": "代码", ".go": "代码", ".rs": "代码", ".java": "代码",
  ".c": "代码", ".cpp": "代码", ".h": "代码", ".cs": "代码", ".rb": "代码",
  ".sh": "代码", ".ps1": "代码", ".bat": "代码", ".sql": "代码",
  ".json": "代码", ".yaml": "代码", ".yml": "代码", ".toml": "代码", ".xml": "代码",
  // 字体 / 临时
  ".ttf": "字体", ".otf": "字体", ".woff": "字体", ".woff2": "字体",
  ".tmp": "临时文件", ".temp": "临时文件", ".log": "日志", ".bak": "备份",
  ".old": "备份",
};

/** 目录名直接归类（D 盘常见内容） */
const DIR_CATEGORY: Array<[RegExp, string]> = [
  [/cache|缓存|temp|tmp/i, "缓存垃圾"],
  [/backup|备份/i, "备份"],
  [/video|videos|视频|gamevideos/i, "视频"],
  [/photo|照片|image|图片|素材/i, "图片素材"],
  [/music|musiccache|音乐/i, "音频"],
  [/download|下载/i, "下载"],
  [/node_modules|__pycache__|\.git$/i, "开发产物"],
];

export function categoryOf(filePath: string): string {
  const base = path.basename(filePath);
  const ext = path.extname(base).toLowerCase();
  for (const [re, cat] of DIR_CATEGORY) {
    if (re.test(base)) return cat;
  }
  if (base === "Key.txt") return "敏感文件";
  if (ext && EXT_CATEGORY[ext]) return EXT_CATEGORY[ext];
  if (!ext && /\.git$/i.test(filePath)) return "开发产物";
  return ext ? "其他" : "无扩展名";
}

export function isSensitive(filePath: string): boolean {
  return /(^|[\\/])Key\.txt$|\.env$|id_rsa|\.pem$|password|密码/i.test(filePath);
}
