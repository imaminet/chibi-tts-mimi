import { runtime as yomiRuntime } from "./runtime/js/yomi.mjs";
import { runtime as ttsRuntime, Speaker } from "./runtime/js/tts.mjs";
import { place } from "./runtime/js/load.mjs";

const MODELS = {
  yomi: "./models/chibi-yomi-int4.gguf",
  words: "./models/words.tsv",
  int4: "./models/chibi-tts-mimi-int4.gguf",
  int8: "./models/chibi-tts-mimi-int8.gguf",
};

const MODEL_LABELS = {
  int4: "chibi-tts-mimi int4 (3.10 MB)",
  int8: "chibi-tts-mimi int8 (5.05 MB)",
};

const el = {
  mascotCard: document.getElementById("mascotCard"),
  avatarWrap: document.getElementById("avatarWrap"),
  stateBadge: document.getElementById("stateBadge"),
  voiceChip: document.getElementById("voiceChip"),
  mascotDesc: document.getElementById("mascotDesc"),
  waveform: document.getElementById("waveform"),
  textInput: document.getElementById("textInput"),
  voiceSelect: document.getElementById("voiceSelect"),
  quantSelect: document.getElementById("quantSelect"),
  speedRange: document.getElementById("speedRange"),
  speedValue: document.getElementById("speedValue"),
  speakBtn: document.getElementById("speakBtn"),
  downloadBtn: document.getElementById("downloadBtn"),
  progressFill: document.getElementById("progressFill"),
  statusText: document.getElementById("statusText"),
  metricGen: document.getElementById("metricGen"),
  metricDur: document.getElementById("metricDur"),
  metricRtfx: document.getElementById("metricRtfx"),
  metricLoad: document.getElementById("metricLoad"),
  readingBox: document.getElementById("readingBox"),
};

const ctx2d = el.waveform.getContext("2d");

let yomiReader = null;
let mecariReader = null;
const synths = {};
const speakers = {};
let audioCtx = null;
let currentSource = null;
let rafId = null;
let lastWavBlob = null;
let lastFileName = "robo_mimi.wav";

function setStatus(message, { isError = false, progress = null } = {}) {
  el.statusText.textContent = message;
  el.statusText.classList.toggle("error", isError);
  if (progress !== null) {
    el.progressFill.style.width = `${Math.max(0, Math.min(100, progress))}%`;
  }
}

function setSpeakingState(mode, labelText) {
  el.mascotCard.classList.toggle("speaking", mode === "speaking");
  el.stateBadge.className = "badge" + (mode === "ready" ? " ready" : mode === "speaking" ? " speaking" : "");
  el.stateBadge.textContent = labelText;
  if (mode !== "speaking") {
    el.avatarWrap.style.transform = "translateY(0px) scale(1)";
  }
}

function drawIdleWave() {
  const w = el.waveform.width;
  const h = el.waveform.height;
  ctx2d.clearRect(0, 0, w, h);
  ctx2d.fillStyle = "rgba(100, 116, 139, 0.45)";
  const bars = 28;
  const step = w / bars;
  const bw = Math.max(4, step * 0.48);
  for (let i = 0; i < bars; i++) {
    const x = i * step + (step - bw) / 2;
    ctx2d.beginPath();
    ctx2d.roundRect(x, h / 2 - 3, bw, 6, 3);
    ctx2d.fill();
  }
}

async function fetchBytesWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`読み込みに失敗しました: ${url} (${res.status})`);
  const total = Number(res.headers.get("content-length") || 0);
  if (!res.body || !total) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(buf.length, buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress?.(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function getSelectedReader() {
  const checked = document.querySelector('input[name="readerEngine"]:checked');
  return checked ? checked.value : "yomi";
}

async function ensureReaderLoaded(readerKind) {
  if (readerKind === "mecari") {
    if (mecariReader) return mecariReader;
    setStatus("Mecari を初回取得・展開中（約29MB・十数秒かかります）…", { progress: 10 });
    const { loadMecari } = await import("./runtime/js/mecari.mjs");
    mecariReader = await loadMecari({
      progress: (fraction) => {
        const pct = 10 + Math.max(0, Math.min(1, fraction)) * 52;
        setStatus(`Mecari を初回取得・展開中（約29MB）… ${Math.round(fraction * 100)}%`, { progress: pct });
      },
    });
    return mecariReader;
  }

  if (yomiReader) return yomiReader;
  setStatus("日本語読みエンジン（chibi-yomi）を読み込み中...", { progress: 12 });
  const [yomiMod, yomiBytes, wordsText] = await Promise.all([
    yomiRuntime(),
    fetchBytesWithProgress(MODELS.yomi, (loaded, total) => {
      const pct = 12 + (loaded / Math.max(1, total)) * 45;
      setStatus(`chibi-yomi 読み込み中... ${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`, {
        progress: pct,
      });
    }),
    fetch(MODELS.words).then((r) => {
      if (!r.ok) throw new Error(`辞書の読み込みに失敗しました (${r.status})`);
      return r.text();
    }),
  ]);
  place(yomiMod, yomiBytes);
  yomiReader = yomiMod.Reader.from_reserved();
  yomiReader.set_dictionary(wordsText);
  return yomiReader;
}

async function ensureModelsLoaded(quant, readerKind) {
  const key = `${quant}:${readerKind}`;
  if (speakers[key]) return speakers[key];
  const t0 = performance.now();

  const reader = await ensureReaderLoaded(readerKind);

  if (!synths[quant]) {
    setStatus(`音声モデル（${quant}）を読み込み中...`, { progress: 65 });
    const [ttsMod, ttsBytes] = await Promise.all([
      ttsRuntime(),
      fetchBytesWithProgress(MODELS[quant], (loaded, total) => {
        const pct = 65 + (loaded / Math.max(1, total)) * 30;
        setStatus(`chibi-tts-mimi (${quant}) 読み込み中... ${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`, {
          progress: pct,
        });
      }),
    ]);
    place(ttsMod, ttsBytes);
    synths[quant] = ttsMod.Synthesizer.from_reserved();
  }

  const speaker = new Speaker(synths[quant], reader);
  speakers[key] = speaker;

  const loadSec = (performance.now() - t0) / 1000;
  el.metricLoad.textContent = `${loadSec.toFixed(2)} 秒`;
  const readerLabel = readerKind === "mecari" ? "Mecari" : "chibi-yomi";
  setStatus(`準備完了！（${MODEL_LABELS[quant]} / ${readerLabel}）`, { progress: 100 });
  setSpeakingState("ready", "準備OK");
  return speaker;
}

function encodeWavBlob(samples, sampleRate) {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
    off += 2;
  }
  return new Blob([buf], { type: "audio/wav" });
}

function stopPlayback() {
  if (currentSource) {
    try {
      currentSource.stop();
    } catch {
      // ignore
    }
    currentSource = null;
  }
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  drawIdleWave();
  if (speakers[`${el.quantSelect.value}:${getSelectedReader()}`]) {
    setSpeakingState("ready", "準備OK");
  } else {
    setSpeakingState("idle", "待機中");
  }
}

function playWithVisualizer(samples, sampleRate) {
  stopPlayback();
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume();
  }

  const audioBuf = audioCtx.createBuffer(1, samples.length, sampleRate);
  audioBuf.copyToChannel(samples, 0);

  const source = audioCtx.createBufferSource();
  source.buffer = audioBuf;

  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 128;
  const freqData = new Uint8Array(analyser.frequencyBinCount);

  source.connect(analyser);
  analyser.connect(audioCtx.destination);
  currentSource = source;

  setSpeakingState("speaking", "発話中");

  const renderWave = () => {
    if (currentSource !== source) return;
    analyser.getByteFrequencyData(freqData);
    const w = el.waveform.width;
    const h = el.waveform.height;
    ctx2d.clearRect(0, 0, w, h);

    const bars = 28;
    const step = w / bars;
    const bw = Math.max(4, step * 0.56);
    let energy = 0;

    for (let i = 0; i < bars; i++) {
      const idx = Math.floor((i / bars) * (freqData.length * 0.65));
      const v = freqData[idx] / 255;
      energy += v;
      const bh = Math.max(6, v * (h - 14));
      const x = i * step + (step - bw) / 2;
      const grad = ctx2d.createLinearGradient(0, h / 2 - bh / 2, 0, h / 2 + bh / 2);
      grad.addColorStop(0, "#7de9ff");
      grad.addColorStop(1, "#00b4ff");
      ctx2d.fillStyle = grad;
      ctx2d.beginPath();
      ctx2d.roundRect(x, h / 2 - bh / 2, bw, bh, 4);
      ctx2d.fill();
    }

    const avg = Math.min(1, energy / bars * 1.9);
    const bounceY = -(avg * 7);
    const scale = 1 + avg * 0.03;
    el.avatarWrap.style.transform = `translateY(${bounceY.toFixed(1)}px) scale(${scale.toFixed(3)})`;

    rafId = requestAnimationFrame(renderWave);
  };

  source.onended = () => {
    if (currentSource === source) {
      currentSource = null;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      drawIdleWave();
      setSpeakingState("ready", "準備OK");
    }
  };

  source.start();
  rafId = requestAnimationFrame(renderWave);
}

async function handleSpeak() {
  const text = el.textInput.value.trim();
  if (!text) {
    setStatus("読み上げるテキストを入力してください。", { isError: true });
    return;
  }
  const quant = el.quantSelect.value;
  const voice = el.voiceSelect.value;
  const speed = Number(el.speedRange.value);
  const readerKind = getSelectedReader();
  const readerLabel = readerKind === "mecari" ? "Mecari" : "chibi-yomi";

  el.speakBtn.disabled = true;
  el.voiceChip.textContent = `voice: ${voice}`;
  el.mascotDesc.textContent = MODEL_LABELS[quant];

  try {
    const speaker = await ensureModelsLoaded(quant, readerKind);
    setStatus(`音声を生成中...（${readerLabel}）`);
    await new Promise((r) => setTimeout(r, 16));

    const t0 = performance.now();
    const res = speaker.speak(text, { voice, speed });
    const genMs = performance.now() - t0;
    const durSec = res.audio.length / res.sampleRate;
    const rtfx = durSec / Math.max(0.001, genMs / 1000);

    el.metricGen.textContent = `${(genMs / 1000).toFixed(2)} 秒`;
    el.metricDur.textContent = `${durSec.toFixed(2)} 秒`;
    el.metricRtfx.textContent = `${rtfx.toFixed(1)}x`;

    try {
      const normalized = text.normalize("NFKC").trim();
      if (readerKind === "mecari" && mecariReader) {
        const reading = mecariReader.reading(normalized);
        if (reading) {
          el.readingBox.hidden = false;
          el.readingBox.textContent = `Mecari 読み：${reading}`;
        }
      } else if (yomiReader) {
        const readInfo = JSON.parse(yomiReader.read(normalized));
        if (readInfo.reading) {
          el.readingBox.hidden = false;
          el.readingBox.textContent = `chibi-yomi 読み：${readInfo.reading}`;
        }
      }
    } catch {
      el.readingBox.hidden = true;
    }

    lastWavBlob = encodeWavBlob(res.audio, res.sampleRate);
    lastFileName = `chibi_tts_${voice}_${quant}_${readerKind}.wav`;
    el.downloadBtn.disabled = false;

    setStatus(`再生中（${voice} / ${quant} / ${readerLabel} / ${speed.toFixed(2)}x）`, { progress: 100 });
    playWithVisualizer(res.audio, res.sampleRate);
  } catch (err) {
    console.error(err);
    setStatus(`エラー：${err?.message || String(err)}`, { isError: true });
    setSpeakingState("idle", "エラー");
  } finally {
    el.speakBtn.disabled = false;
  }
}

el.speakBtn.addEventListener("click", handleSpeak);
el.downloadBtn.addEventListener("click", () => {
  if (!lastWavBlob) return;
  const a = document.createElement("a");
  const url = URL.createObjectURL(lastWavBlob);
  a.href = url;
  a.download = lastFileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

el.speedRange.addEventListener("input", () => {
  el.speedValue.textContent = `${Number(el.speedRange.value).toFixed(2)}x`;
});

el.voiceSelect.addEventListener("change", () => {
  el.voiceChip.textContent = `voice: ${el.voiceSelect.value}`;
});

el.quantSelect.addEventListener("change", () => {
  el.mascotDesc.textContent = MODEL_LABELS[el.quantSelect.value];
});

for (const btn of document.querySelectorAll(".sample-btn")) {
  btn.addEventListener("click", () => {
    el.textInput.value = btn.dataset.text || "";
    el.textInput.focus();
  });
}

drawIdleWave();
