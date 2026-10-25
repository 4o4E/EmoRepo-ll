"use strict";

const { clipboard } = require("electron");
const { execFile } = require("node:child_process");
const { accessSync, constants } = require("node:fs");
const { pathToFileURL } = require("node:url");

// Windows 使用标准文件列表，确保资源管理器和 QQ 都能读取原文件。
// 路径通过标准输入传递 Base64，不作为 PowerShell 代码解释，并保留 Unicode 字符。
const WINDOWS_COPY_FILE = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$path = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))",
  "$files = New-Object System.Collections.Specialized.StringCollection",
  "[void]$files.Add($path)",
  "[Windows.Forms.Clipboard]::SetFileDropList($files)",
].join("; ");

// 复制仓库原文件而非解码后的图片，保留 GIF 动画及其他格式的原始内容。
async function copyFileToClipboard(path) {
  accessSync(path, constants.R_OK);
  if (process.platform === "win32") {
    await new Promise((resolve, reject) => {
      const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", WINDOWS_COPY_FILE],
        { windowsHide: true }, (error) => error ? reject(error) : resolve());
      child.stdin.on("error", reject);
      child.stdin.end(Buffer.from(path, "utf16le").toString("base64"));
    });
  } else {
    clipboard.writeBuffer("text/uri-list", Buffer.from(`${pathToFileURL(path).href}\r\n`));
  }
}

module.exports = { copyFileToClipboard };
