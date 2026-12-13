// Spellings Whisper may produce when you say "Gumball". Add more if you see others in the console.
const WAKE =
  /^\s*(?:(?:hey|hi|okay|ok)[\s,]+)?(?:gumball|gum ball|Gumball|Gumble|gumble|gumbo|Gumbo)\b[\s,.:;!?-]*/i

// Returns:
//   null   -> the phrase does not start with the wake word
//   ''     -> the phrase is only the wake word
//   "text" -> the question that came after the wake word
export function stripWakeWord(text) {
  const match = text.match(WAKE)
  return match ? text.slice(match[0].length).trim() : null
}