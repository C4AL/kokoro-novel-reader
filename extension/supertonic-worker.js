// Supertonic single-utterance inference adapted from Supertone's MIT-licensed web/helper.js.
import * as ort from "./runtime/ort.webgpu.min.mjs";

const local = (path) => new URL(path, import.meta.url).href;
const assets = "./models/Supertonic-3";
const models = ["duration_predictor", "text_encoder", "vector_estimator", "vocoder"];
const steps = 8;
const cancelled = Symbol("cancelled");

ort.env.wasm.wasmPaths = local("./runtime/");
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 1, 4) : 1;

let device = navigator.gpu ? "webgpu" : "wasm";
let engine;
let requested;
let pending = Promise.resolve();

self.onmessage = ({ data }) => {
  const { id, text, rate, language, cancel } = data;
  if (cancel) {
    if (requested === id) requested = undefined;
    return;
  }
  requested = id;
  pending = pending.then(() => speak(id, text, rate, language));
};

function checkRequest(id) {
  if (requested !== id) throw cancelled;
}

async function speak(id, text, rate, language) {
  if (id !== requested) return;
  try {
    let pcm;
    try {
      engine ??= await loadEngine();
      pcm = await synthesize(id, text, rate, language);
    } catch (error) {
      if (error === cancelled || device === "wasm") throw error;
      await releaseSessions(engine?.sessions ?? []);
      engine = undefined;
      device = "wasm";
      checkRequest(id);
      engine = await loadEngine();
      pcm = await synthesize(id, text, rate, language);
    }
    checkRequest(id);
    self.postMessage({ id, pcm, sampleRate: engine.config.ae.sample_rate, device }, [pcm.buffer]);
  } catch (error) {
    if (id === requested && error !== cancelled) {
      self.postMessage({ id, error: error.message || "本地语音生成失败" });
    }
  }
}

async function loadJson(path) {
  const response = await fetch(local(path));
  if (!response.ok) throw new Error("本地语音文件无法读取: " + path);
  return response.json();
}

function releaseSessions(sessions) {
  return Promise.allSettled(sessions.map((session) => session.release()));
}

async function loadEngine() {
  const [config, indexer, style] = await Promise.all([
    loadJson(assets + "/onnx/tts.json"),
    loadJson(assets + "/onnx/unicode_indexer.json"),
    loadJson(assets + "/voice_styles/M1.json"),
  ]);
  const sessions = [];
  try {
    for (const name of models) {
      const options = { executionProviders: device === "webgpu" ? ["webgpu", "wasm"] : ["wasm"] };
      sessions.push(await ort.InferenceSession.create(local(assets + "/onnx/" + name + ".onnx"), options));
    }
  } catch (error) {
    await releaseSessions(sessions);
    throw error;
  }
  const styleTensor = ({ data, dims }) => new ort.Tensor("float32", Float32Array.from(data.flat(Infinity)), dims);
  return { config, indexer, sessions, styleTtl: styleTensor(style.style_ttl), styleDp: styleTensor(style.style_dp) };
}

function normalizedText(text, language) {
  let clean = text.normalize("NFKD")
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")
    .replace(/[–‑—]/gu, "-")
    .replace(/[“”]/gu, '"')
    .replace(/[‘’´\x60]/gu, "'")
    .replace(/[<>\[\]_#|/→←\\]/gu, " ")
    .replace(/[♥☆♡©]/gu, "")
    .replace(/\s+/gu, " ")
    .replace(/\s+([,.!?;:])/gu, "$1")
    .trim();
  if (language === "en") clean = clean.replaceAll("e.g.,", "for example,").replaceAll("i.e.,", "that is,");
  if (!/[.!?;:,'")\]}…。」』】〉》›»]$/u.test(clean)) clean += ".";
  return "<" + language + ">" + clean + "</" + language + ">";
}

async function synthesize(id, original, rate, language) {
  const { config, indexer, sessions, styleTtl, styleDp } = engine;
  const [durationPredictor, textEncoder, vectorEstimator, vocoder] = sessions;
  checkRequest(id);
  const text = normalizedText(original, language);
  const tokens = BigInt64Array.from([...text], (char) => BigInt(indexer[char.codePointAt(0)] ?? -1));
  const textIds = new ort.Tensor("int64", tokens, [1, tokens.length]);
  const textMask = fullMask(tokens.length);
  const durationResult = await durationPredictor.run({ text_ids: textIds, style_dp: styleDp, text_mask: textMask });
  const duration = durationResult.duration.data[0] / rate;
  if (!(duration > 0 && duration < 180)) throw new Error("本地语音时长无效");

  checkRequest(id);
  const { text_emb: textEmbedding } = await textEncoder.run({
    text_ids: textIds, style_ttl: styleTtl, text_mask: textMask,
  });
  const samples = Math.ceil(duration * config.ae.sample_rate);
  const stride = config.ae.base_chunk_size * config.ttl.chunk_compress_factor;
  const frames = Math.ceil(samples / stride);
  const width = config.ttl.latent_dim * config.ttl.chunk_compress_factor;
  const shape = [1, width, frames];
  let latent = new ort.Tensor("float32", gaussianNoise(width * frames, text), shape);
  const shared = {
    text_emb: textEmbedding, style_ttl: styleTtl, latent_mask: fullMask(frames), text_mask: textMask,
    total_step: new ort.Tensor("float32", [steps], [1]),
  };
  for (let step = 0; step < steps; step++) {
    checkRequest(id);
    const { denoised_latent: denoised } = await vectorEstimator.run({
      ...shared, noisy_latent: latent, current_step: new ort.Tensor("float32", [step], [1]),
    });
    latent = denoised;
  }
  checkRequest(id);
  const { wav_tts: wave } = await vocoder.run({ latent });
  return wave.data.slice(0, samples);
}

function fullMask(length) {
  return new ort.Tensor("float32", new Float32Array(length).fill(1), [1, 1, length]);
}

function gaussianNoise(length, text) {
  // Keep repeated playback of the same sentence reproducible.
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.codePointAt(0), 16777619);
  state ||= 1;
  function random() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) + 1) / 4294967297;
  }
  const noise = new Float32Array(length);
  for (let index = 0; index < length; index += 2) {
    const radius = Math.sqrt(-2 * Math.log(random()));
    const angle = 2 * Math.PI * random();
    noise[index] = radius * Math.cos(angle);
    if (index + 1 < length) noise[index + 1] = radius * Math.sin(angle);
  }
  return noise;
}
