const worker = new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' })

let handlers = {}
let loadPromise = null

worker.addEventListener('message', (e) => {
  const m = e.data
  if (m.type === 'speech-start') handlers.onSpeechStart?.()
  else if (m.type === 'utterance') handlers.onUtterance?.(m)
  else if (m.type === 'error' && m.phase !== 'load') handlers.onError?.(new Error(m.message))
})

export function setSpeechHandlers(h) {
  handlers = h
}

export function loadSpeechModels(onProgress) {
  if (!loadPromise) {
    loadPromise = new Promise((resolve, reject) => {
      const handler = (e) => {
        const m = e.data
        if (m.type === 'progress') {
          onProgress?.(m.progress)
        } else if (m.type === 'ready') {
          worker.removeEventListener('message', handler)
          resolve()
        } else if (m.type === 'error' && m.phase === 'load') {
          worker.removeEventListener('message', handler)
          loadPromise = null // allow a retry
          reject(new Error(m.message))
        }
      }
      worker.addEventListener('message', handler)
      worker.postMessage({ type: 'load' })
    })
  }
  return loadPromise
}

// frame: Float32Array of 512 samples. Its buffer is handed over to the worker.
export function sendAudio(frame) {
  worker.postMessage({ type: 'audio', frame }, [frame.buffer])
}

export function resetSpeech() {
  worker.postMessage({ type: 'reset' })
}

export function setTranscriptionEnabled(enabled) {
  worker.postMessage({
    type: 'transcription',
    enabled,
  })
}