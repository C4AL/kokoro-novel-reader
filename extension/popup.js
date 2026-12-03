import { clamp, defaults } from "./speech.js";

const get = (id) => document.getElementById(id);
const controls = {
  title: get("title"),
  source: get("source"),
  status: get("status"),
  excerpt: get("excerpt"),
  notice: get("notice"),
  position: get("position"),
  currentPosition: get("current-position"),
  total: get("total"),
  previous: get("previous"),
  toggle: get("toggle"),
  next: get("next"),
  stop: get("stop"),
  rate: get("rate"),
  rateValue: get("rate-value"),
  voiceInfo: get("voice-info"),
  passage: get("passage"),
  read: get("read-text"),
  preview: get("preview"),
};

const hint = "在小说正文上右键，选择「Kokoro 从这里朗读」。";
const labels = {
  idle: "等待朗读", loading: "准备语音", playing: "正在朗读",
  paused: "已暂停", stopped: "已停止", finished: "朗读完成", error: "播放出错",
};

let state = { phase: "idle", total: 0, index: 0, revision: -1 };
let dragging = false;

function render(next) {
  if (!next) return;
  if (!Number.isInteger(next.revision)) {
    renderNotice("请在扩展管理页重新加载 Kokoro 小说朗读。");
    return;
  }
  if (next.revision < state.revision) return;
  state = next;
  document.body.dataset.phase = next.phase;
  const available = next.total > 0;
  const running = next.phase === "playing" || next.phase === "paused" || next.phase === "loading";
  controls.title.textContent = next.title || "在正文里开始";
  controls.source.hidden = !next.source;
  controls.source.textContent = next.source;
  controls.status.textContent = labels[next.phase] ?? labels.idle;
  controls.status.title = next.device === "webgpu" ? "显卡加速" : "";
  controls.voiceInfo.textContent = next.language === "zh" ? "普通话男声 · 离线" : "多语种男声 · 离线";
  controls.excerpt.textContent = next.text || hint;
  renderNotice(next.notice);

  if (!dragging) {
    controls.position.max = Math.max(next.total, 1);
    controls.position.value = available ? next.index + next.fraction : 0;
    controls.currentPosition.textContent = "第 " + (available ? next.index + 1 : 0) + " 段";
    controls.position.setAttribute("aria-valuetext", controls.currentPosition.textContent);
  }
  controls.total.textContent = "共 " + next.total + " 段";
  controls.position.disabled = !available;
  controls.toggle.disabled = !available || next.phase === "loading";
  setToggleLabel(next.phase === "playing" ? "暂停" : next.phase === "paused" ? "继续" : "播放");
  controls.previous.disabled = !available || next.index === 0;
  controls.next.disabled = !available || next.index + 1 >= next.total;
  controls.stop.disabled = !running;
}

function renderNotice(text) {
  controls.notice.textContent = text || "";
  controls.notice.hidden = !text;
}

function setToggleLabel(label) {
  controls.toggle.title = label;
  controls.toggle.setAttribute("aria-label", label);
}

async function send(type, payload = {}) {
  try {
    render(await chrome.runtime.sendMessage({ to: "background", type, ...payload }));
  } catch {
    renderNotice("朗读器暂时不可用，请重新打开侧栏。");
  }
}

function updateRate() {
  controls.rateValue.textContent = Number(controls.rate.value).toFixed(2) + "×";
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.to === "panel" && message.type === "state") render(message.state);
});
controls.toggle.addEventListener("click", () => send("toggle"));
controls.stop.addEventListener("click", () => send("stop"));
controls.previous.addEventListener("click", () => send("seek", { index: state.index - 1 }));
controls.next.addEventListener("click", () => send("seek", { index: state.index + 1 }));
controls.position.addEventListener("input", () => {
  dragging = true;
  const index = Math.min(state.total - 1, Math.floor(Number(controls.position.value)));
  controls.currentPosition.textContent = "第 " + (index + 1) + " 段";
  controls.position.setAttribute("aria-valuetext", controls.currentPosition.textContent);
});
controls.position.addEventListener("change", () => {
  dragging = false;
  send("seek", { index: Math.floor(Number(controls.position.value)) });
});
controls.position.addEventListener("blur", () => { dragging = false; });
controls.rate.addEventListener("input", updateRate);
controls.rate.addEventListener("change", () => send("settings", { rate: Number(controls.rate.value) }));
controls.passage.addEventListener("input", () => {
  controls.read.textContent = controls.passage.value.trim() ? "朗读粘贴文字" : "朗读网页选区";
});
controls.read.addEventListener("click", () => {
  const text = controls.passage.value.trim();
  if (text) send("paste", { text });
  else send("selection");
});
controls.preview.addEventListener("click", () => send("preview"));

const settings = await chrome.storage.local.get(defaults);
controls.rate.value = clamp(settings.rate, 0.65, 1.6, defaults.rate);
updateRate();
await send("state");
controls.read.disabled = false;
controls.preview.disabled = false;
