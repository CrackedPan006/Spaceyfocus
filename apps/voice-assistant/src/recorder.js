export const SAMPLE_RATE = 16000
const FRAME = 512
const INPUT_GAIN = 3 // boosts quiet voices before detection; tune between 1 and 5

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${FRAME}); this.n = 0 }
  process(inputs) {
    const ch = inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i]
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf.slice())
        this.n = 0
      }
    }
    return true
  }
}
registerProcessor('tap', Tap)
`

let ctx = null
let stream = null

// onFrame(Float32Array) is called every 32 ms with fresh microphone audio.
export async function startRecorder(onFrame) {
  if (ctx) return
  ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
  await ctx.resume()

  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })

  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
  await ctx.audioWorklet.addModule(url)
  URL.revokeObjectURL(url)

  const source = ctx.createMediaStreamSource(stream)
  const gain = ctx.createGain()
  gain.gain.value = INPUT_GAIN
  const node = new AudioWorkletNode(ctx, 'tap')
  node.port.onmessage = (e) => onFrame(e.data)

  // Routed through a silent gain node so the graph runs but you never hear yourself.
  const silent = ctx.createGain()
  silent.gain.value = 0
  source.connect(gain)
  gain.connect(node)
  node.connect(silent)
  silent.connect(ctx.destination)
}

export async function stopRecorder() {
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  if (ctx && ctx.state !== 'closed') await ctx.close()
  ctx = null
}