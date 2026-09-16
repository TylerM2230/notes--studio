// speech.js
// Speech-to-text controller with two backends:
//   1. "whisper"   — local Whisper via transformers.js (ONNX/WASM). Private,
//                    punctuated, works offline after the model is cached.
//   2. "webspeech" — the browser's built-in SpeechRecognition. Zero download,
//                    but sends audio to a vendor cloud and is less accurate.
//
// The controller is deliberately small: start() / stop() toggle recording,
// results arrive through onResult(text), and every state change flows through
// onStatus({ state, message }).

const TRANSFORMERS_URL =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.1/+esm";
const WHISPER_MODEL = "onnx-community/whisper-base.en";
const SAMPLE_RATE = 16000;

// --- model download --------------------------------------------------------
//
// The weights are ~75 MB, so the download is started at boot and its progress
// is observable rather than hidden behind the first recording. Everything here
// is module-level because the pipeline is shared: loading it twice is
// pointless, and a second caller should join the download in flight.

let whisperPipelinePromise = null;
const whisperFiles = new Map(); // file -> { loaded, total }
const modelListeners = new Set();

let modelState = { status: "idle", fraction: 0, loaded: 0, total: 0 };

// Sums the per-file byte counters the loader reports. Pure, so it can be
// tested without downloading anything.
export function aggregateProgress(files) {
  let loaded = 0;
  let total = 0;
  for (const file of files.values()) {
    loaded += file.loaded;
    total += file.total;
  }
  // The denominator grows as the loader discovers new files, and the small
  // config/tokenizer files finish long before the ONNX weights start. Clamping
  // keeps the reported fraction from running backwards.
  const fraction = total > 0 ? Math.min(1, loaded / total) : 0;
  return { loaded, total, fraction };
}

export function getModelState() {
  return modelState;
}

// Calls back immediately with the current state, then on every change.
export function onModelState(listener) {
  modelListeners.add(listener);
  listener(modelState);
  return () => modelListeners.delete(listener);
}

function setModelState(patch) {
  modelState = { ...modelState, ...patch };
  for (const listener of modelListeners) listener(modelState);
}

// Folds one loader progress event into the per-file byte counters and returns
// the new totals, or null when the event carries nothing usable. Exported so
// the accounting can be tested without a 75 MB download.
export function mergeProgress(files, event) {
  if (event?.status !== "progress" || !event.file) return null;
  const loaded = Number(event.loaded);
  const total = Number(event.total);
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0) return null;

  // Per-file counters can restart or arrive out of order; the largest value
  // seen is the truth, so the bar never runs backwards mid-file.
  const previous = files.get(event.file);
  files.set(event.file, {
    loaded: Math.max(previous?.loaded ?? 0, loaded),
    total: Math.max(previous?.total ?? 0, total),
  });
  return aggregateProgress(files);
}

function handleWhisperProgress(event) {
  const progress = mergeProgress(whisperFiles, event);
  if (progress) setModelState({ status: "loading", ...progress });
}

// Starts (or joins) the download. Safe to call repeatedly; never rejects, so a
// caller can fire it off and forget it.
export function loadWhisper() {
  if (whisperPipelinePromise) return whisperPipelinePromise;

  setModelState({ status: "loading", fraction: 0, loaded: 0, total: 0 });

  whisperPipelinePromise = (async () => {
    const mod = await import(TRANSFORMERS_URL);
    const pipeline = await mod.pipeline("automatic-speech-recognition", WHISPER_MODEL, {
      progress_callback: handleWhisperProgress,
    });
    setModelState({ status: "ready", fraction: 1 });
    return pipeline;
  })();

  whisperPipelinePromise.catch(() => {
    // Allow a retry on the next attempt, and do not leave a half-built cache.
    whisperPipelinePromise = null;
    whisperFiles.clear();
    setModelState({ status: "error", fraction: 0, loaded: 0, total: 0 });
  });

  return whisperPipelinePromise;
}

// Downloading ~75 MB uninvited on a metered connection is hostile, and
// Save-Data is an explicit request not to. Browsers without the Network
// Information API report nothing, so they get the download.
export function prewarmIsAllowed(connection = globalThis.navigator?.connection) {
  return connection?.saveData !== true;
}

export function createSpeechController({ onResult, onStatus }) {
  let mode = "off";
  let recording = false;
  let discard = false;
  let stream = null;
  let mediaRecorder = null;
  let recMimeType = "";
  let chunks = [];
  let recognition = null;

  function setStatus(status) {
    onStatus(status);
  }

  function setMode(nextMode) {
    mode = nextMode;
    if (mode === "webspeech" && !recognition) {
      recognition = createWebSpeechRecognition({
        onResult,
        onStatus: setStatus,
        shouldDiscard: () => discard,
      });
    }
  }

  function getMode() {
    return mode;
  }

  function isRecording() {
    return recording;
  }

  async function start() {
    if (recording) return;
    discard = false;
    if (mode === "off") {
      setStatus({ state: "error", message: "Voice input is off. Enable it in Settings." });
      return;
    }
    if (mode === "webspeech") {
      if (!recognition) {
        setStatus({ state: "error", message: "Speech recognition is not supported in this browser." });
        return;
      }
      try {
        recognition.start();
        recording = true;
        setStatus({ state: "recording" });
      } catch (err) {
        setStatus({ state: "error", message: "Could not start recording." });
      }
      return;
    }
    // Whisper path.
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus({
        state: "error",
        message: "Recording needs a secure (https) connection.",
      });
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recMimeType = pickMimeType();
      mediaRecorder = new MediaRecorder(stream, recMimeType ? { mimeType: recMimeType } : undefined);
      chunks = [];
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size) chunks.push(e.data);
      };
      mediaRecorder.onstop = handleWhisperStop;
      mediaRecorder.start();
      recording = true;
      setStatus({ state: "recording" });
    } catch (err) {
      releaseStream();
      setStatus({
        state: "error",
        message:
          err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError"
            ? "Microphone access was denied."
            : "Could not access the microphone.",
      });
    }
  }

  async function stop() {
    if (!recording) return;
    recording = false;
    if (mode === "webspeech") {
      try {
        recognition.stop();
      } catch (err) {
        /* recognition already stopped */
      }
      return; // onend emits the result
    }
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
    releaseStream();
  }

  // Stop recording without transcribing (e.g. the active student changed).
  async function cancel() {
    if (!recording) return;
    recording = false;
    discard = true;
    if (mode === "webspeech") {
      try {
        recognition.abort();
      } catch (err) {
        /* recognition already stopped */
      }
      setStatus({ state: "idle" });
      return;
    }
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.onstop = null; // skip transcription
      mediaRecorder.stop();
    }
    releaseStream();
    setStatus({ state: "idle" });
  }

  async function handleWhisperStop() {
    try {
      const blob = new Blob(chunks, { type: recMimeType || "audio/webm" });
      // The model may still be downloading; say so rather than showing a
      // "transcribing" state that appears to hang.
      setStatus({
        state: "transcribing",
        message:
          getModelState().status === "ready"
            ? "Transcribing…"
            : "Waiting for the speech model…",
      });
      const transcriber = await loadWhisper();
      const audio = await decodeBlobToMono(blob, SAMPLE_RATE);
      const output = await transcriber(audio);
      const text = (typeof output === "string" ? output : output?.text || "").trim();
      if (text) onResult(text);
      setStatus({ state: "idle" });
    } catch (err) {
      console.error("Whisper transcription failed:", err);
      setStatus({ state: "error", message: "Transcription failed. Try a shorter recording." });
    } finally {
      releaseStream();
    }
  }

  function releaseStream() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  // Starts the model download in the background. Failures are deliberately
  // silent: this is speculative work, and the error belongs at the moment the
  // user actually asks for a transcription.
  function prewarm() {
    if (mode !== "whisper") return false;
    if (getModelState().status !== "idle") return false;
    loadWhisper().catch(() => {});
    return true;
  }

  return { setMode, getMode, isRecording, start, stop, cancel, prewarm };
}

// --- audio ----------------------------------------------------------------

export async function decodeBlobToMono(blob, targetRate) {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const mono = mixdownToMono(audioBuffer);
    return audioBuffer.sampleRate === targetRate
      ? mono
      : resampleLinear(mono, audioBuffer.sampleRate, targetRate);
  } finally {
    await ctx.close();
  }
}

// Averages every channel of an AudioBuffer into a single Float32Array.
export function mixdownToMono(audioBuffer) {
  const channels = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;
  const mono = new Float32Array(length);
  for (let ch = 0; ch < channels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) mono[i] += data[i];
  }
  if (channels > 1) {
    const inv = 1 / channels;
    for (let i = 0; i < length; i++) mono[i] *= inv;
  }
  return mono;
}

// Linear interpolation is enough here: the source is speech, and Whisper's
// front end re-filters to a log-mel spectrogram anyway.
export function resampleLinear(samples, fromRate, toRate) {
  if (fromRate === toRate || samples.length === 0) return samples;
  const ratio = fromRate / toRate;
  const newLength = Math.max(1, Math.round(samples.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const position = i * ratio;
    const index = Math.floor(position);
    const frac = position - index;
    const a = samples[index] || 0;
    const b = samples[Math.min(index + 1, samples.length - 1)] || 0;
    result[i] = a + (b - a) * frac;
  }
  return result;
}

// The best container/codec this browser can record. Safari only offers mp4.
export function pickMimeType() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/ogg;codecs=opus",
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

// --- Web Speech fallback ---------------------------------------------------

function createWebSpeechRecognition({ onResult, onStatus, shouldDiscard }) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return null;

  const recognition = new SpeechRecognition();
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.lang = "en-US";

  let finalText = "";

  recognition.onresult = (event) => {
    if (shouldDiscard()) return;
    for (let i = 0; i < event.results.length; i++) {
      if (event.results[i].isFinal) {
        finalText += event.results[i][0].transcript + " ";
      }
    }
  };

  recognition.onend = () => {
    if (shouldDiscard()) {
      finalText = "";
      onStatus({ state: "idle" });
      return;
    }
    const text = finalText.trim();
    finalText = "";
    if (text) onResult(text);
    onStatus({ state: "idle" });
  };

  recognition.onerror = (event) => {
    finalText = "";
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      onStatus({ state: "error", message: "Microphone access was denied." });
    } else if (event.error !== "aborted" && event.error !== "no-speech") {
      onStatus({ state: "error", message: `Speech error: ${event.error}` });
    } else {
      onStatus({ state: "idle" });
    }
  };

  return recognition;
}
