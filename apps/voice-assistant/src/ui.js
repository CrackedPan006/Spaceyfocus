import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import CrystalizedBall from './CrystalizedBall.js'
import FoldText from './FoldText.jsx'

const $ = (selector) => document.querySelector(selector)

const orb = $('#orb')
const orbRoot = createRoot(orb)
const transcript = $('#transcript')
const answer = $('#answer')
const answerRoot = createRoot(answer)

export const buttons = {
  mic: $('#btn-mic'),
}

const ORB_COLORS = {
  off: '#256790',
  loading: '#ffc65c',
  listening: '#6ea8ff',
  capturing: '#5be3a1',
  processing: '#ffc65c',
  speaking: '#b58cff',
}

export function setState(name) {
  orb.dataset.state = name
  orbRoot.render(createElement(CrystalizedBall, {
    preset: 'frost',
    color: ORB_COLORS[name] || ORB_COLORS.off,
    size: 0.9,
    crackle: 0.3,
    flares: 0.55,
    glow: 0.45,
    sparks: 0.4,
    particleCount: 12500,
    fill: 0.75,
    motion: 'fall',
    particleShape: 'round',
    depth: 0.8,
    sway: 0.4,
    haze: 0.8,
    dustSpeed: 0.7,
    speed: 1.05,
    interactive: true,
    hoverStrength: 0.45,
  }))
}

export function setTranscript(text) {
  transcript.textContent = text
}

export function setMicButton(isOn) {
  buttons.mic.checked = isOn
  buttons.mic.setAttribute('aria-label', isOn ? 'Stop microphone' : 'Start microphone')
}

export function setAnswer(text) {
  answerRoot.render(createElement(FoldText, {
    text,
    splitBy: 'word',
    hinge: 'top',
    foldStyle: 'paper',
    duration: 0.65,
    stagger: 0.015,
    fontSize: '1.1rem',
    fontWeight: 500,
    color: 'var(--text)',
    trigger: 'mount',
  }))
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    orbRoot.unmount()
    answerRoot.unmount()
  })
}