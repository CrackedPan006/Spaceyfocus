import { pipeline, AutoModel, Tensor, env } from '@huggingface/transformers'

env.allowLocalModels = false
env.backends.onnx.wasm.wasmPaths =
  'https://unpkg.com/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/'
  
const WHISPER_MODEL = 'onnx-community/whisper-tiny.en'
const SR = 16000
const FRAME = 512 // the voice detector expects 512 samples per step at 16 kHz

// ---- Voice activity detection (Silero) ----
const SPEECH_THRESHOLD = 0.3 // detector confidence that starts a phrase (lower = more sensitive)
const EXIT_THRESHOLD = 0.2   // while speaking, below this counts as silence
const SILENCE_MS = 650       // silence that ends a phrase (lower = faster, but may cut you off)
const PRE_ROLL_MS = 250      // audio kept from just before speech was detected
const TAIL_PAD_MS = 100      // silence kept at the end of a phrase
const MAX_UTTERANCE_MS = 15000

// ---- Cheap gates: decide BEFORE Whisper runs, so junk costs almost nothing ----
const MIN_SPEECH_MS = 400 // less voiced speech than this is a cough, click or "uh" (questions are longer)
const MIN_RMS = 0.008     // quieter phrases (distant talk, a TV in another room) are not transcribed

// Quiet speech is amplified to this loudness before Whisper hears it.
const TARGET_RMS = 0.08
const MAX_BOOST = 12

// Logs "[vad] peak 0.xx" about once a second while the detector hears anything.
const DEBUG_VAD = false

const frames = (ms) => Math.round((ms * SR) / 1000 / FRAME)
const SILENCE_FRAMES = frames(SILENCE_MS)
const PRE_ROLL_FRAMES = frames(PRE_ROLL_MS)
const TAIL_PAD_FRAMES = frames(TAIL_PAD_MS)
const MIN_SPEECH_FRAMES = frames(MIN_SPEECH_MS)
const MAX_FRAMES = frames(MAX_UTTERANCE_MS)

let vad = null
let transcriber = null
let ready = false
let transcriptionEnabled = true // main.js switches this off while an answer is being produced

const sr = new Tensor('int64', [BigInt(SR)], [])
const freshState = () => new Tensor('float32', new Float32Array(2 * 1 * 128), [2, 1, 128])
let vadState = freshState()

let speaking = false
let silenceFrames = 0
let voicedFrames = 0
let preRoll = []
let utter = []

let debugPeak = 0
let debugFrames = 0

let vadChain = Promise.resolve() // frames are processed strictly one at a time
let sttChain = Promise.resolve() // transcriptions too

function report(err, phase) {
  postMessage({ type: 'error', phase, message: String(err?.message ?? err) })
}

async function load() {
  const progress_callback = (p) => {
    if (p.status === 'progress' && typeof p.progress === 'number') {
      postMessage({ type: 'progress', progress: p.progress })
    }
  }

  vad = await AutoModel.from_pretrained('onnx-community/silero-vad', {
    config: { model_type: 'custom' },
    dtype: 'fp32',
    progress_callback,
  })

  let device = 'webgpu'
  try {
    transcriber = await pipeline('automatic-speech-recognition', WHISPER_MODEL, {
      device: 'webgpu',
      progress_callback,
    })
  } catch (err) {
    console.warn('WebGPU failed, falling back to WASM:', err)
    device = 'wasm'
    transcriber = await pipeline('automatic-speech-recognition', WHISPER_MODEL, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback,
    })
  }
  await transcriber(new Float32Array(SR)) // warm-up: the first run compiles GPU shaders
  console.log('[stt] Whisper running on', device)
  ready = true
}

async function vadProbability(frame) {
  const input = new Tensor('float32', frame, [1, frame.length])
  const { stateN, output } = await vad({ input, sr, state: vadState })
  vadState = stateN
  return output.data[0]
}

function concat(list) {
  const out = new Float32Array(list.reduce((n, f) => n + f.length, 0))
  let offset = 0
  for (const f of list) {
    out.set(f, offset)
    offset += f.length
  }
  return out
}

// Brings quiet speech up to a normal loudness so Whisper can read it.
// Returns the loudness measured BEFORE boosting, which is what the gate uses.
function boost(audio) {
  let sum = 0
  for (let i = 0; i < audio.length; i++) sum += audio[i] * audio[i]
  const rms = Math.sqrt(sum / Math.max(1, audio.length))

  // Near silence: amplifying would only make noise louder.
  if (rms < 0.002) return { audio, rms, gain: 1 }

  const gain = Math.min(MAX_BOOST, Math.max(1, TARGET_RMS / rms))
  if (gain === 1) return { audio, rms, gain }

  const out = new Float32Array(audio.length)
  for (let i = 0; i < audio.length; i++) {
    out[i] = Math.max(-1, Math.min(1, audio[i] * gain))
  }
  return { audio: out, rms, gain }
}

function resetUtterance() {
  speaking = false
  silenceFrames = 0
  voicedFrames = 0
  utter = []
}

// Tells main.js that a phrase ended but will not be transcribed,
// so the orb can go back to idle.
function skip(reason) {
  console.log('[stt] skipped:', reason)
  postMessage({ type: 'utterance', text: '', seconds: 0, ms: 0, skipped: reason })
}

function endUtterance() {
  const trim = Math.max(0, silenceFrames - TAIL_PAD_FRAMES)
  const kept = utter.slice(0, utter.length - trim)
  const voiced = voicedFrames
  resetUtterance()

  if (!transcriptionEnabled) return // an answer is being produced; main.js is not listening

  if (voiced < MIN_SPEECH_FRAMES) {
    skip('too short')
    return
  }

  const { audio, rms, gain } = boost(concat(kept))

  if (rms < MIN_RMS) {
    skip(`too quiet (rms ${rms.toFixed(3)}, needs ${MIN_RMS})`)
    return
  }

  const seconds = audio.length / SR
  console.log(`[stt] level rms=${rms.toFixed(3)} boost=x${gain.toFixed(1)}`)

  sttChain = sttChain
    .then(async () => {
      const t0 = performance.now()
      const out = await transcriber(audio)
      postMessage({
        type: 'utterance',
        text: out.text ?? '',
        seconds,
        ms: Math.round(performance.now() - t0),
      })
    })
    .catch((err) => report(err, 'transcribe'))
}

async function processFrame(frame) {
  const p = await vadProbability(frame)

  if (DEBUG_VAD) {
    debugPeak = Math.max(debugPeak, p)
    if (++debugFrames >= 31) { // about one second of audio
      if (debugPeak > 0.1) console.log(`[vad] peak ${debugPeak.toFixed(2)}`)
      debugPeak = 0
      debugFrames = 0
    }
  }

  if (!speaking) {
    preRoll.push(frame)
    if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift()
    if (p >= SPEECH_THRESHOLD) {
      speaking = true
      silenceFrames = 0
      voicedFrames = 1
      utter = preRoll
      preRoll = []
      postMessage({ type: 'speech-start' })
    }
    return
  }

  utter.push(frame)
  if (p >= EXIT_THRESHOLD) {
    silenceFrames = 0
    voicedFrames++
  } else {
    silenceFrames++
  }
  if (silenceFrames >= SILENCE_FRAMES || utter.length >= MAX_FRAMES) endUtterance()
}

self.onmessage = (e) => {
  const msg = e.data

  if (msg.type === 'load') {
    load()
      .then(() => postMessage({ type: 'ready' }))
      .catch((err) => report(err, 'load'))

  } else if (msg.type === 'audio') {
    if (!ready) return
    vadChain = vadChain.then(() => processFrame(msg.frame)).catch((err) => report(err, 'vad'))

  } else if (msg.type === 'transcription') {
    transcriptionEnabled = msg.enabled

  } else if (msg.type === 'reset') {
    vadChain = vadChain.then(() => {
      resetUtterance()
      preRoll = []
      vadState = freshState()
    })
  }
}
