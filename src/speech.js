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

let whisperPipelinePromise = null;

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
      setStatus({ state: "transcribing" });
      const transcriber = await loadWhisper(setStatus);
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

  return { setMode, getMode, isRecording, start, stop, cancel };
}

// --- Whisper ---------------------------------------------------------------

async function loadWhisper(onStatus) {
  if (!whisperPipelinePromise) {
    whisperPipelinePromise = (async () => {
      const mod = await import(TRANSFORMERS_URL);
      return mod.pipeline("automatic-speech-recognition", WHISPER_MODEL, {
        progress_callback: (p) => {
          if (p?.status === "progress" && typeof p.progress === "number") {
            onStatus({
              state: "loading",
              message: `Downloading speech model ${Math.round(p.progress)}%`,
            });
          }
        },
      });
    })();
    whisperPipelinePromise.catch(() => {
      whisperPipelinePromise = null; // allow retry after a failure
    });
  }
  return whisperPipelinePromise;
}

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
