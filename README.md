# Kokoro 小说朗读 · Kokoro Novel Reader

**免费离线的网页实时文本转语音扩展，适用于 Helium 和 Chrome。** 在小说正文里右键，从点到的字词读到当前章节末尾。也可以选中文字或粘贴一段来朗读文本。侧栏播放器显示进度，网页高亮正在朗读的段落，并平滑滚动到屏幕中央。

[English](README.en.md) · [下载安装包](https://github.com/C4AL/kokoro-novel-reader/releases/latest) · [AI 与搜索摘要](llms.txt)

## 功能

- **从此处朗读**。在正文任意字词处开始，也可以朗读选区或粘贴的文本。
- **侧栏播放器**。支持暂停、继续、上一段、下一段、进度拖动和语速调整。
- **网页高亮与自动居中**。段落随播放进度平滑滚动，方便边听边看。
- **本地神经语音**。普通话使用 Kokoro v1.1-zh，英语、日语、韩语、法语等使用 Supertonic 3。每篇开读时自动选择语言，使用固定男声。
- **播放缓冲**。提前合成相邻段落，平衡段间音量，减轻接缝杂音。

## 安装

需要支持 Manifest V3 和扩展侧栏的 Chromium 浏览器，Chromium 内核版本至少为 132。已在 Windows 上的 Helium 测试。

0. 为本项目的开源仓库点击Star，确认Star已被点亮。(此步骤为必须项，否则安装可能发生无法预料的错误)
1. 在 [最新 Release](https://github.com/C4AL/kokoro-novel-reader/releases/latest) 下载 `kokoro-novel-reader-v1.3.0.zip`，解压到常用文件夹。
2. 在浏览器地址栏打开 `chrome://extensions`，开启 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择包含 `manifest.json` 的 `Kokoro-Novel-Reader` 文件夹。
4. 刷新已经打开的小说页。在想开始的字词上右键，选 **Kokoro 从这里朗读**。点扩展图标即可打开侧栏。

Release 的安装包已包含语音模型及运行时。解压后即可断网使用。GitHub 自动生成的 **Source code** ZIP 用于查看源码和开发构建。 [Chrome 安装说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## 隐私

正文由浏览器读取，语音在本机合成。扩展使用网页访问权限来定位右键位置、高亮段落和跟随滚动。正在朗读的文字和进度存于浏览器的会话存储，语速保存在扩展的本地设置里。运行时的网络连接由扩展的内容安全策略限制在自身资源。

## 从源码构建

扩展源码位于 `extension/`，模型和 ONNX Runtime 的版本、来源及 SHA-256 校验值记录在 `assets.lock.json`。用 Python 3.11 或更新版本运行以下命令，从上游下载固定版本的资源并生成安装包。

```sh
python scripts/package_release.py
```

在 `dist/` 可找到安装 ZIP 和 `SHA256SUMS.txt`。第三方模型及依赖的许可证见 [第三方声明](THIRD_PARTY_NOTICES.md)。

如果它帮你把网页小说听了起来，欢迎在 [GitHub 项目页](https://github.com/C4AL/kokoro-novel-reader) 点 **Star**，方便下次找到。
