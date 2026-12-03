const requests = new Map();
const workers = { zh: "synth-worker.js", multilingual: "supertonic-worker.js" };
let worker;
let workerScript;
let context;
let current;
let nextRequest = 0;
let idleTimer;

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.to !== "player") return;
  if (message.type === "play") {
    cancel();
    clearTimeout(idleTimer);
    const job = {
      ...message,
      controller: new AbortController(),
      sources: new Set(),
      timeline: [],
      scheduledUntil: 0,
      preparing: true,
      paused: false,
      allScheduled: false,
    };
    current = job;
    job.keepAlive = setInterval(() => emit(job, "tick"), 15_000);
    job.progress = setInterval(() => sendProgress(job), 120);
    play(job).catch((error) => {
      if (current !== job) return;
      emit(job, "error", { message: error.message });
      cancel();
    });
  } else if (current?.id === message.id) {
    if (message.type === "stop") cancel();
    if (message.type === "pause") {
      current.paused = true;
      context?.suspend().catch(() => {});
      emit(current, "pause");
    }
    if (message.type === "resume") {
      current.paused = false;
      context?.resume().catch(() => {});
      emit(current, current.preparing ? "buffering" : "resume");
    }
  }
  respond({ ok: true });
});

function emit(job, event, payload = {}) {
  return chrome.runtime.sendMessage({
    to: "background", type: "player-event", id: job.id, event, ...payload,
  }).catch(() => {});
}

function cancel() {
  const job = current;
  current = undefined;
  if (job) {
    job.controller.abort();
    clearInterval(job.keepAlive);
    clearInterval(job.progress);
    for (const source of job.sources) {
      source.stop();
      source.disconnect();
    }
  }
  if (context?.state === "suspended") context.resume().catch(() => {});
  clearTimeout(idleTimer);
  idleTimer = setTimeout(unload, 60_000);
}

function unload() {
  if (current) return;
  resetWorker(new Error("语音引擎已关闭"));
  context?.close().catch(() => {});
  context = undefined;
}

function resetWorker(error) {
  worker?.terminate();
  worker = undefined;
  workerScript = undefined;
  for (const request of requests.values()) request.finish(error);
}

function requestAudio(text, rate, language, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  const script = language === "zh" ? workers.zh : workers.multilingual;
  if (workerScript !== script) {
    resetWorker(new Error("语音引擎已切换"));
    const activeWorker = new Worker(script, { type: "module" });
    worker = activeWorker;
    workerScript = script;
    activeWorker.onmessage = ({ data }) => {
      requests.get(data.id)?.finish(data.error ? new Error(data.error) : undefined, data);
    };
    activeWorker.onerror = (event) => {
      if (worker === activeWorker) resetWorker(new Error(event.message || "无法启动本地语音引擎"));
    };
  }
  const id = ++nextRequest;
  const target = worker;
  return new Promise((resolve, reject) => {
    function finish(error, data) {
      requests.delete(id);
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(data);
    }
    function abort() {
      if (target === worker) target.postMessage({ id, cancel: true });
      finish(signal.reason);
    }
    requests.set(id, { finish });
    signal.addEventListener("abort", abort, { once: true });
    target.postMessage({ id, text, voice: "zm_009", rate, language });
  });
}

function wait(ms, signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
  });
}

function clipBuffer(pcm, sampleRate, pause) {
  const block = Math.round(sampleRate * 0.01);
  let head = pcm.length;
  let tail = 0;
  let energy = 0;
  let activeSamples = 0;
  let peak = 0;
  for (let from = 0; from < pcm.length; from += block) {
    const to = Math.min(from + block, pcm.length);
    let sum = 0;
    for (let index = from; index < to; index++) {
      const value = pcm[index];
      sum += value * value;
      peak = Math.max(peak, Math.abs(value));
    }
    if (sum / (to - from) < 0.000004) continue;
    head = Math.min(head, from);
    tail = to;
    energy += sum;
    activeSamples += to - from;
  }
  if (!activeSamples || !Number.isFinite(peak)) throw new Error("语音引擎返回了无效音频");

  const start = Math.max(0, head - 3 * block);
  const end = Math.min(pcm.length, tail + 4 * block);
  const count = end - start;
  const rms = Math.sqrt(energy / activeSamples);
  const gain = Math.min(0.92 / peak, Math.max(0.8, Math.min(1.25, 0.12 / rms)));
  const fade = Math.round(sampleRate * 0.007);
  const buffer = context.createBuffer(1, count + Math.round(pause * sampleRate), sampleRate);
  const samples = buffer.getChannelData(0);
  for (let index = 0; index < count; index++) {
    const envelope = Math.min(1, index / fade, (count - 1 - index) / fade);
    samples[index] = pcm[start + index] * gain * envelope;
  }
  return buffer;
}

async function play(job) {
  const { chunks, paragraphs, language, rate, volume } = job;
  const { signal } = job.controller;
  context ??= new AudioContext();
  const bassFilter = context.createBiquadFilter();
  bassFilter.type = "highpass";
  bassFilter.frequency.value = 55;
  bassFilter.Q.value = -3;
  const trebleFilter = context.createBiquadFilter();
  trebleFilter.type = "lowpass";
  trebleFilter.frequency.value = 10_000;
  trebleFilter.Q.value = -3;
  const output = context.createGain();
  output.gain.value = volume;
  bassFilter.connect(trebleFilter).connect(output).connect(context.destination);

  let prepared = [];
  let preparedSeconds = 0;
  let recentSynthesis = 0;
  let lastEnded;
  try {
    for (let index = job.index; index < chunks.length; index++) {
      // Keep more audio ahead when inference slows down.
      const lookahead = Math.min(48, 18 + recentSynthesis * 2);
      while (!signal.aborted && (job.paused || job.scheduledUntil - context.currentTime > lookahead)) {
        await wait(100, signal);
      }
      if (signal.aborted) return;

      const started = performance.now();
      const { pcm, sampleRate, device } = await requestAudio(chunks[index], rate, language, signal);
      recentSynthesis = Math.max(recentSynthesis * 0.85, (performance.now() - started) / 1000);
      if (signal.aborted) return;

      const last = index === chunks.length - 1;
      const paragraphEnds = paragraphs?.[index] !== paragraphs?.[index + 1];
      const pause = last ? 0.05 : paragraphEnds ? 0.17 : 0.075;
      const buffer = clipBuffer(pcm, sampleRate, pause);
      prepared.push({ buffer, index, device });
      preparedSeconds += buffer.duration;

      if (context.state !== "running" && !job.paused) await context.resume();
      while (!signal.aborted && job.paused) await wait(100, signal);
      if (signal.aborted) return;

      const now = context.currentTime;
      const restarting = job.scheduledUntil <= now;
      const enough = prepared.length >= 4 || (prepared.length >= 2 && preparedSeconds >= 6);
      if (restarting && !last && !enough) continue;
      if (restarting) {
        job.timeline = [];
        job.scheduledUntil = now + 0.05;
      }
      for (const clip of prepared) lastEnded = scheduleClip(job, clip, bassFilter);
      if (restarting) {
        const first = prepared[0];
        job.preparing = false;
        emit(job, "start", { index: first.index, device: first.device });
      }
      prepared = [];
      preparedSeconds = 0;
    }
    job.allScheduled = true;
    await lastEnded;
    if (current !== job) return;
    clearInterval(job.keepAlive);
    clearInterval(job.progress);
    current = undefined;
    idleTimer = setTimeout(unload, 60_000);
    await emit(job, "end");
  } finally {
    bassFilter.disconnect();
    trebleFilter.disconnect();
    output.disconnect();
  }
}

function scheduleClip(job, { buffer, index }, output) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(output);
  job.sources.add(source);
  const ended = new Promise((resolve) => {
    source.onended = () => {
      job.sources.delete(source);
      source.disconnect();
      resolve();
    };
  });
  const start = job.scheduledUntil;
  source.start(start);
  job.timeline.push({ index, start, duration: buffer.duration });
  job.scheduledUntil += buffer.duration;
  return ended;
}

function sendProgress(job) {
  if (current !== job || job.paused || job.timeline.length === 0) return;
  const time = context.currentTime;
  if (time >= job.scheduledUntil && !job.allScheduled) {
    if (!job.preparing) {
      job.preparing = true;
      emit(job, "buffering");
    }
    return;
  }
  while (job.timeline.length > 1 && time >= job.timeline[1].start) job.timeline.shift();
  const segment = job.timeline[0];
  const fraction = Math.max(0, Math.min(1, (time - segment.start) / segment.duration));
  emit(job, "progress", { index: segment.index, fraction });
}
