import './style.css'
import {
  loadSpeechModels,
  sendAudio,
  resetSpeech,
  setSpeechHandlers,
  setTranscriptionEnabled,
} from './stt.js'
import { startRecorder, stopRecorder } from './recorder.js'
import { buttons, setState, setTranscript, setMicButton, setAnswer } from './ui.js'
import { answerQuestion } from './router.js'
import { aiSupported, loadInterpreter } from './ai-interpreter.js'
import { stripWakeWord } from './wake.js'
import { showFile } from './files-ui.js'

setState('off')
setMicButton(false)

// An answer that takes longer than this is abandoned, so the assistant never gets stuck.
const ANSWER_TIMEOUT_MS = 30000

// Load the small AI classifier in the background after the microphone starts,
// so the first unusual question is not slow. Set to false to load it only when
// it is first needed (saves memory, but that first question waits for the download).
const PRELOAD_AI = true

let micOn = false
let micBusy = false
let busy = false // a phrase is being classified or answered
// After you say only "Gumball", the next phrase is accepted as the question for this long.
const FOLLOW_UP_MS = 8000
let awakeUntil = 0

function cleanText(text) {
  const t = text.trim()
  if (!t || /^[\[(].*[\])]$/.test(t)) return ''
  return t
}

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('That took too long.')), ms)
    ),
  ])

function backToListening() {
  if (micOn && !busy) setState('listening')
}

// Runs for every phrase of speech that passed the speech-level gates.
// Most of them are not for the assistant and are dropped silently by the router.
async function handleSpeech(text) {
  busy = true
  setTranscriptionEnabled(false) // do not spend Whisper on speech while we are answering

  setState('processing')
  setTranscript(`Heard: "${text}"`)

  const t0 = performance.now()

  try {
    const result = await withTimeout(answerQuestion(text), ANSWER_TIMEOUT_MS)

        if (result.ignored) {
          // The user said "Gumball", so silence would be confusing: tell them.
          console.log(`[ignored] ${JSON.stringify(text)} (${result.reason})`)
          setTranscript(`Question: "${text}"`)
          setAnswer("Sorry, I can't answer that kind of question yet.")
          return
        }

    setTranscript(`Question: "${text}"`)
    setAnswer(result.answer)
    if (result.file) await showFile(result.file)
    console.log(`[answer] (${result.engine})`, result)
    console.log(`[answer] (${result.engine})`, result)

  } catch (error) {
    console.error('[assistant]', error)
    setTranscript(`Question: "${text}"`)
    setAnswer(error.message)

  } finally {
    console.log(`[timing] took ${Math.round(performance.now() - t0)} ms`)

    busy = false

    if (micOn) {
      setTranscriptionEnabled(true)
      setState('listening')
    }
  }
}

function onUtterance({ text, seconds, ms }) {
  if (!micOn || busy) return

  const clean = cleanText(text)

  // Skipped by the worker (too short or too quiet), or Whisper heard no words.
  if (!clean) {
    backToListening()
    return
  }

  console.log(`[stt] ${seconds.toFixed(1)} s of audio -> ${ms} ms:`, JSON.stringify(text))

  const afterWake = stripWakeWord(clean) // null = no wake word, '' = only the wake word

  // Only "Gumball": the question is expected in the next phrase.
  if (afterWake === '') {
    awakeUntil = Date.now() + FOLLOW_UP_MS
    setTranscript('Yes? Ask your question…')
    backToListening()
    return
  }

  let question = afterWake

  if (question === null) {
    if (Date.now() > awakeUntil) {
      console.log(`[ignored] no wake word: ${JSON.stringify(clean)}`)
      backToListening()
      return
    }
    question = clean // the follow-up after a lone "Gumball"
  }

  awakeUntil = 0
  handleSpeech(question)
}

setSpeechHandlers({
  onUtterance,
  onSpeechStart: () => {
    if (micOn && !busy) setState('capturing')
  },
  onError: (err) => console.error('[stt] error', err),
})

async function toggleMicrophone() {
  if (micBusy) {
    setMicButton(micOn)
    return
  }

  micBusy = true

  try {
    if (!micOn) {
      setState('loading')
      setTranscript('')

      // Start capture during the input gesture so the browser allows audio.
      await startRecorder(sendAudio)

      await loadSpeechModels((p) => {
        setTranscript(`Downloading speech models… ${Math.round(p)}%`)
      })

      micOn = true
      busy = false

      setTranscriptionEnabled(true)
      setTranscript('')
      setMicButton(true)
      setState('listening')

      if (PRELOAD_AI) {
        aiSupported()
          .then((ok) => ok && loadInterpreter())
          .catch((err) => console.warn('[ai] preload failed', err))
      }

    } else {
      await stopRecorder()

      resetSpeech()

      busy = false
      micOn = false

      setMicButton(false)
      setState('off')
      setTranscript('')
    }

  } catch (err) {
    console.error('[assistant] microphone error:', err)

    await stopRecorder().catch(() => {})

    resetSpeech()

    micOn = false

    setMicButton(false)
    setState('off')
    setTranscript(`Could not start: ${err.message}`)

  } finally {
    micBusy = false
  }
}

buttons.mic.addEventListener('change', toggleMicrophone)

document.addEventListener('keydown', (event) => {
  const isDedicatedMicToggleKey =
    event.key === 'MicrophoneMute' ||
    event.code === 'MicrophoneMute' ||
    event.key === 'F20' ||
    event.code === 'F20'
  const isFallbackMicToggleKey = event.key.toLowerCase() === 'm'
  if ((!isDedicatedMicToggleKey && !isFallbackMicToggleKey) || event.repeat) return

  if (
    isFallbackMicToggleKey &&
    (event.altKey || event.ctrlKey || event.metaKey ||
      (event.target instanceof HTMLElement &&
        (event.target.isContentEditable ||
          event.target.closest('textarea, select, [contenteditable="true"]') ||
          (event.target.closest('input') && event.target !== buttons.mic))))
  ) return

  event.preventDefault()
  toggleMicrophone()
})
