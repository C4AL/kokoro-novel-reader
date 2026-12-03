import { clamp, defaults, narrationLanguage, splitPassage } from "./speech.js";

const menus = [
  { id: "kokoro-read-from-here", title: "Kokoro 从这里朗读", contexts: ["all"] },
  { id: "kokoro-read-selection", title: "用 Kokoro 朗读所选文字", contexts: ["selection"] },
];
const sample = "雨刚停。她推开木窗，听见屋檐下一滴一滴的水声。远处有人提着灯，走过那条被月光照亮的小路。";
const badge = { idle: "", loading: "…", playing: "▶", paused: "Ⅱ", stopped: "", finished: "", error: "!" };

let track;
let run;
let sentRunId;
let phase = "idle";
let notice = "";
let revision = Date.now();
let request = 0;
let menuSetup;
let openingPlayer;
const ready = restoreSession();

chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!menus.some(({ id }) => id === info.menuItemId)) return;
  openPanel(tab);
  ready.then(() => info.menuItemId === "kokoro-read-from-here"
    ? readFromHere(tab, info.frameId)
    : readSelection(tab, info.selectionText, info.frameId)).catch(reportFailure);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== "read-selection") return;
  openPanel(tab);
  ready.then(() => readSelection(tab)).catch(reportFailure);
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.to !== "background") return;
  if (message.type === "player-event") {
    ready.then(() => {
      if (run?.id === message.id) acceptPlayerEvent(message);
    }).catch(reportFailure);
    return;
  }
  ready.then(() => handleAction(message)).then(respond, (error) => {
    reportFailure(error);
    respond(view());
  });
  return true;
});

async function restoreSession() {
  try {
    const { readerTrack, readerPosition } = await chrome.storage.session.get(["readerTrack", "readerPosition"]);
    if (!readerTrack?.chunks.length || !readerPosition) return;
    const { index, fraction, device, runId, status, detail, savedRevision } = readerPosition;
    const language = readerTrack.language ?? await narrationLanguage(readerTrack.chunks.slice(0, 18).join(" "));
    track = { ...readerTrack, index, fraction, device, language };
    notice = detail;
    revision = Math.max(revision, savedRevision + 1);
    if (runId && await chrome.offscreen.hasDocument()) {
      run = { id: runId };
      sentRunId = runId;
    }
    phase = !run && (status === "loading" || status === "playing") ? "stopped" : status;
  } catch (error) {
    console.warn("Kokoro 播放状态恢复失败:", error.message);
  }
}

function rememberTrack() {
  const { title, source, chunks, positions, page, rate, language } = track;
  chrome.storage.session.set({ readerTrack: { title, source, chunks, positions, page, rate, language } })
    .catch((error) => console.warn("Kokoro 播放进度:", error.message));
}

function rememberPosition() {
  if (!track) return;
  const { index, fraction, device } = track;
  chrome.storage.session.set({ readerPosition: {
    index, fraction, device, runId: sentRunId ?? null, status: phase, detail: notice, savedRevision: revision,
  } }).catch(() => {});
}

function installMenus() {
  menuSetup ??= Promise.all(menus.map(async ({ id, ...properties }) => {
    try {
      await chrome.contextMenus.update(id, properties);
    } catch {
      await new Promise((resolve, reject) => {
        chrome.contextMenus.create({ id, ...properties }, () => {
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message));
          else resolve();
        });
      });
    }
  })).finally(() => { menuSetup = undefined; });
  return menuSetup;
}

function setup() {
  installMenus().catch((error) => console.error("Kokoro 右键菜单:", error.message));
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.error("Kokoro 侧栏:", error.message));
}

function openPanel(tab) {
  if (Number.isInteger(tab?.windowId)) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function readFromHere(tab, frameId = 0) {
  const ticket = ++request;
  const capture = await requestPage(tab?.id, frameId, { type: "from-here" });
  if (ticket !== request) return;
  if (!capture?.text) {
    notify(capture?.reason === "not-text"
      ? "请在小说正文的文字上右键。"
      : "请刷新小说页面，再在正文位置右键朗读。");
    return;
  }
  const page = { tabId: tab.id, frameId, captureId: capture.captureId };
  await begin(capture.text, {
    title: capture.title || tab?.title, source: "从此处", page, ticket, hint: capture.language,
  });
}

async function requestPage(tabId, frameId, details) {
  if (!Number.isInteger(tabId)) return;
  try {
    return await chrome.tabs.sendMessage(tabId, { to: "capture", ...details }, { frameId });
  } catch {
    return undefined;
  }
}

function followPage(scroll = true) {
  const position = track?.positions?.[track.index];
  if (!track?.page || !position) return;
  const { tabId, frameId, captureId } = track.page;
  requestPage(tabId, frameId, { type: "follow", captureId, ...position, scroll });
}

function clearPage() {
  if (!track?.page) return;
  const { tabId, frameId, captureId } = track.page;
  requestPage(tabId, frameId, { type: "clear", captureId });
}

async function getSelection(tabId, frameId = 0) {
  if (!Number.isInteger(tabId)) return "";
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: () => {
        const field = document.activeElement;
        if ((field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)
            && field.type !== "password" && typeof field.selectionStart === "number"
            && field.selectionEnd > field.selectionStart) {
          return field.value.slice(field.selectionStart, field.selectionEnd).trim();
        }
        return window.getSelection()?.toString().trim() ?? "";
      },
    });
    return result?.result ?? "";
  } catch {
    return "";
  }
}

async function readSelection(tab, selection, frameId = 0) {
  const ticket = ++request;
  const capture = await requestPage(tab?.id, frameId, { type: "selection" });
  const original = selection?.trim();
  const tidy = (value) => value.replace(/\s+/gu, "");
  const matches = capture?.text && (!original || tidy(original) === tidy(capture.text));
  const text = matches ? capture.text : original || await getSelection(tab?.id, frameId);
  if (ticket !== request) return;
  if (!text) {
    notify("请先选中网页文字，或在播放器里粘贴。");
    return;
  }
  const page = matches ? { tabId: tab.id, frameId, captureId: capture.captureId } : null;
  await begin(text, { title: tab?.title, source: "选中文字", page, ticket, hint: capture?.language });
}

async function handleAction(message) {
  switch (message.type) {
    case "state":
      try {
        await installMenus();
      } catch {
        if (phase === "idle") notify("右键菜单暂不可用，可从播放器朗读选区或粘贴文字。");
      }
      break;
    case "selection":
      await readSelection(await activeTab());
      break;
    case "paste":
      await begin(message.text, { title: "粘贴的文字", source: "粘贴" });
      break;
    case "preview":
      await begin(sample, { title: "音色试听", source: "试听" });
      break;
    case "toggle":
      if (phase === "playing") await sendControl("pause");
      else if (phase === "paused" && run) await sendControl("resume");
      else if (track && phase !== "loading") await launch(phase === "finished" ? 0 : track.index);
      break;
    case "stop":
      request++;
      await cancelRun();
      clearPage();
      if (track) {
        track.fraction = 0;
        update("stopped");
      }
      break;
    case "seek":
      await seek(message.index);
      break;
    case "settings":
      await changeSettings(message);
      break;
  }
  return view();
}

async function begin(text, { title, source, page = null, hint, ticket = ++request }) {
  const original = typeof text === "string" ? text.trim() : "";
  if (!original) {
    if (ticket === request) notify("这里没有可以朗读的文字。");
    return;
  }
  const [language, settings] = await Promise.all([
    narrationLanguage(original, hint),
    chrome.storage.local.get(defaults),
  ]);
  if (ticket !== request) return;
  const parts = splitPassage(original, language);
  if (!parts.length) {
    notify("这里没有可以朗读的文字。");
    return;
  }
  clearPage();
  track = {
    title: title?.trim() || (source === "从此处" ? "当前小说" : source),
    source, page, language, index: 0, fraction: 0,
    chunks: parts.map(({ text: chunk }) => chunk),
    positions: parts.map(({ paragraph, offset }) => ({ paragraph, offset })),
    rate: clamp(settings.rate, 0.65, 2, defaults.rate),
    device: "",
  };
  rememberTrack();
  await launch(0);
}

async function seek(index) {
  if (!track || !Number.isInteger(index)) return;
  const target = Math.max(0, Math.min(track.chunks.length - 1, index));
  if (target === track.index && phase === "playing") return;
  request++;
  if (phase === "playing" || phase === "loading") {
    await launch(target);
    return;
  }
  const stopping = cancelRun();
  track.index = target;
  track.fraction = 0;
  update("stopped");
  followPage();
  await stopping;
}

async function changeSettings({ rate }) {
  if (!Number.isFinite(rate)) return;
  const speed = clamp(rate, 0.65, 2, defaults.rate);
  await chrome.storage.local.set({ rate: speed });
  if (!track || track.rate === speed) return;
  track.rate = speed;
  rememberTrack();
  if (phase === "playing" || phase === "loading") {
    await launch(track.index);
  } else if (phase === "paused") {
    const stopping = cancelRun();
    track.fraction = 0;
    update("paused");
    await stopping;
  } else {
    publish();
  }
}

function ensurePlayer() {
  openingPlayer ??= (async () => {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: "player.html",
      reasons: ["AUDIO_PLAYBACK", "WORKERS"],
      justification: "Generate and play offline narration while the user reads in the browser.",
    });
  })().finally(() => { openingPlayer = undefined; });
  return openingPlayer;
}

function sendToPlayer(type, payload) {
  return chrome.runtime.sendMessage({ to: "player", type, ...payload });
}

function cancelRun() {
  const previous = sentRunId;
  sentRunId = undefined;
  run = undefined;
  return previous ? sendToPlayer("stop", { id: previous }).catch(() => {}) : Promise.resolve();
}

async function launch(index) {
  const stopping = cancelRun();
  const job = { id: crypto.randomUUID() };
  run = job;
  track.index = index;
  track.fraction = 0;
  update("loading");
  try {
    await stopping;
    await ensurePlayer();
    if (run !== job) return;
    sentRunId = job.id;
    await sendToPlayer("play", {
      id: job.id, chunks: track.chunks, index,
      language: track.language, paragraphs: track.positions?.map(({ paragraph }) => paragraph),
      rate: track.rate, volume: 1,
    });
  } catch (error) {
    if (run === job) reportFailure(error);
  }
}

async function sendControl(type) {
  if (sentRunId) await sendToPlayer(type, { id: sentRunId });
}

function acceptPlayerEvent({ event, index, fraction, device, message }) {
  if (event === "start") {
    track.index = index;
    track.fraction = 0;
    track.device = device;
    update("playing");
    followPage();
  } else if (event === "buffering") {
    update("loading", "正在补充朗读缓存。");
  } else if (event === "progress") {
    const segmentChanged = track.index !== index;
    track.index = index;
    track.fraction = fraction;
    publish(false, segmentChanged);
    if (segmentChanged) followPage();
  } else if (event === "pause") {
    update("paused");
    followPage(false);
  } else if (event === "resume") {
    update("playing");
    followPage();
  } else if (event === "end") {
    track.index = track.chunks.length - 1;
    track.fraction = 1;
    run = undefined;
    sentRunId = undefined;
    update("finished");
    clearPage();
  } else if (event === "error") {
    reportFailure(new Error(message));
  }
}

function view() {
  return {
    revision, phase, notice,
    title: track?.title ?? "", source: track?.source ?? "",
    index: track?.index ?? 0, fraction: track?.fraction ?? 0,
    total: track?.chunks.length ?? 0, text: track?.chunks[track.index] ?? "",
    rate: track?.rate, device: track?.device, language: track?.language,
  };
}

function publish(changeBadge = true, remember = true) {
  revision++;
  if (changeBadge) chrome.action.setBadgeText({ text: badge[phase] }).catch(() => {});
  if (remember) rememberPosition();
  chrome.runtime.sendMessage({ to: "panel", type: "state", state: view() }).catch(() => {});
}

function update(nextPhase, detail = "") {
  phase = nextPhase;
  notice = detail;
  publish();
}

function notify(detail) {
  notice = detail;
  publish(false, false);
}

function reportFailure(error) {
  cancelRun();
  clearPage();
  update(track ? "error" : "idle", "语音启动失败，可重新播放或点「试听」。");
  console.error("Kokoro 朗读失败:", error instanceof Error ? error.message : error);
}
