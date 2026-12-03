# Kokoro Novel Reader — Free Offline Text-to-Speech Browser Extension

Kokoro Novel Reader reads web novels aloud from where you right-click. It runs on-device in Helium and compatible Chromium browsers. The sidebar player highlights the current paragraph on the page and scrolls it smoothly into view.

[中文](README.md) · [Download the install ZIP](https://github.com/C4AL/kokoro-novel-reader/releases/latest) · [Concise project index for AI readers](llms.txt)

## Features

- **Read from the clicked word** through the end of the current chapter. The player also accepts selected or pasted text.
- **Control playback from a sidebar** with pause, resume, previous and next paragraph, a progress slider, and playback speed.
- **Follow the original page** with paragraph highlighting and smooth centered scrolling.
- **Use a fixed male voice** with automatic language selection. Mandarin uses Kokoro v1.1-zh. English, Japanese, Korean, French, and other supported languages use Supertonic 3.
- **Listen offline** once you have downloaded the release. Both neural models and the runtime are included. The player buffers upcoming paragraphs and smooths audio boundaries.

## Install

Use Helium or a sidebar-capable Chromium browser with Chromium 132 or later. The extension has been tested in Helium on Windows.

1. Download `kokoro-novel-reader-v1.3.0.zip` from the [latest GitHub Release](https://github.com/C4AL/kokoro-novel-reader/releases/latest) and extract it.
2. Open `chrome://extensions` in your browser and enable **Developer mode**.
3. Choose **Load unpacked** and select the `Kokoro-Novel-Reader` folder containing `manifest.json`.
4. Refresh your novel tab. Right-click the word where narration should start, then choose **Kokoro 从这里朗读** (Read from here). Use the extension icon to open the player.

Use the release's named installation ZIP for the bundled models. The GitHub-generated **Source code** archives are for development. [Chrome's guide to loading an unpacked extension](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## Privacy

The extension reads text locally for narration, highlighting, and scrolling. Current narration text and progress are held in browser session storage, and the speed preference is saved in local extension storage. The extension's content security policy restricts network connections to its own resources.

## Build from source

Python 3.11 or later can build the install ZIP. The build fetches pinned, SHA-256-verified model and runtime files. The project code is in `extension/`, with large dependencies pinned in `assets.lock.json`.

```sh
python scripts/package_release.py
```

Find the ZIP and its checksum in `dist/`. See [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled model and dependency licenses.

If the extension fits your reading workflow, a [GitHub star](https://github.com/C4AL/kokoro-novel-reader) helps you find it again.
