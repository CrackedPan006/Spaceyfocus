import { quickInterpret } from './quick-interpreter.js'
import { interpretQuestion, aiSupported } from './ai-interpreter.js'
import { findPropertyId, getWikidataAnswer } from './wikidata.js'
import { handleMathQuestion } from './math-handler.js'
import { parseDisplayCommand, findFile } from './files.js'
import {
  parseWeatherQuestion,
  getWeatherAnswer,
  parseDefaultPlaceCommand,
  setDefaultPlace,
} from './weather.js'

// ---------------------------------------------------------------------------
// The assistant is always listening, so most of what reaches this file is
// NOT meant for it. Every step below is a cheap filter that runs before the
// next, more expensive one. Anything that does not pass is ignored silently.
// ---------------------------------------------------------------------------

const MIN_WORDS = 3 // "what is ammonia" passes, "thank you" does not

const STOPWORDS = new Set([
  'what', "what's", 'whats', 'who', "who's", 'whos', 'when', 'where', 'which',
  'how', 'why', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'the', 'an',
  'of', 'to', 'in', 'on', 'for', 'and', 'or', 'about', 'me', 'tell', 'give',
  'some', 'please', 'explain', 'describe', 'define', 'mean', 'means', 'meaning',
  'work', 'works', 'it', 'this', 'that', 'can', 'could', 'you',
])


// A real question or request has to open with one of these.
const QUESTION_START =
  /^(?:what|who|when|where|which|how|why|define|explain|describe|tell me|give me|name|list|calculate|compute|evaluate|simplify|convert)\b/

// Greetings and chit-chat that look like questions but are not.
const SMALL_TALK =
  /^(?:how(?:'s| is| are| was) (?:it|everything|life|that|this)\b|(?:what(?:'s| is) (?:up|going on|new)\b))/

// Words that mean the speaker is talking to, or about, the people in the room.
// Factual questions almost never contain them. ("us" and "our" are not listed
// because "the US" and "our solar system" are real topics.)
const PERSONAL =
  /\b(?:you|your|yours|yourself|we|i|my|mine|myself|me|let's|he|she|him|her|his|they|them|their)\b/

// Maths errors are only shown to the user when they clearly asked for maths.
const EXPLICIT_MATH =
  /^(?:calculate|compute|evaluate|simplify|differentiate|integrate|(?:what(?:'s| is) )?(?:the )?(?:derivative|integral) of)\b/

// Questions that should be answered with a Wikipedia summary.
const EXPLANATION_START =
  /^(?:what(?:'s| is| are| was| were)|who(?:'s| is| are| was| were)|tell me about|explain|describe|define|how (?:does|do)|why (?:does|do|is|are))\b/

function words(text) {
  return text.toLowerCase().match(/[a-z0-9]+(?:'[a-z]+)?/g) || []
}

function contentWords(text) {
  return words(text).filter((w) => w.length > 1 && !STOPWORDS.has(w))
}

function normalise(question) {
  return question
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // "can you please tell me ..." -> "tell me ..."
    .replace(/^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?/, '')
}

// Cheap yes/no: could this sentence be a factual question aimed at the assistant?
export function looksLikeQuestion(question) {
  const text = normalise(question)

  if (words(text).length < MIN_WORDS) return false
  if (!QUESTION_START.test(text)) return false
  if (SMALL_TALK.test(text)) return false

  // "tell me about X" is fine; "what are you doing" is aimed at a person.
  const rest = text.replace(/^(?:tell|give) me\s+/, '')
  if (PERSONAL.test(rest)) return false

  // "what is the" has the right shape but nothing to look up.
  return contentWords(text).length > 0
}

// ---------------------------------------------------------------------------
// Wikipedia
// ---------------------------------------------------------------------------

// "what is the theory of relativity" -> "theory of relativity"
function topicOf(question) {
  return question
    .trim()
    .replace(/[?.!,]+$/g, '')
    .replace(/[’]/g, "'")
    .replace(/^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?/i, '')
    .replace(
      /^(?:what(?:'s| is| are| was| were)|who(?:'s| is| are| was| were)|tell me about|explain|describe|define)\s+/i,
      ''
    )
    .replace(/^(?:the|a|an)\s+/i, '')
    .trim()
}

// Loose word match so "holes" matches "hole".
function sameWord(a, b) {
  if (a === b) return true
  return a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a))
}

// An article is only used if its title really shares words with the topic.
// This stops Wikipedia from "answering" nonsense with its closest guess.
function isRelevant(topicWords, title) {
  const titleWords = contentWords(title)

  const matched = topicWords.filter((t) =>
    titleWords.some((w) => sameWord(t, w))
  ).length

  return matched >= 1 && matched / topicWords.length >= 0.5
}

async function wikipediaAnswer(question) {
  const topic = topicOf(question)
  const topicWords = contentWords(topic)

  if (topicWords.length === 0) {
    throw new Error("I'm not sure what you want to know.")
  }

  const searchUrl = new URL('https://en.wikipedia.org/w/api.php')

  searchUrl.search = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: topic,
    srlimit: '3',
    format: 'json',
    origin: '*',
  })

  const searchResponse = await fetch(searchUrl)
  if (!searchResponse.ok) {
    throw new Error('Wikipedia search failed.')
  }

  const searchData = await searchResponse.json()
  const hits = searchData.query?.search || []
  const best = hits.find((hit) => isRelevant(topicWords, hit.title))

  if (!best) {
    throw new Error("I couldn't find a reliable answer to that.")
  }

  const summaryUrl =
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(best.title)}`

  const summaryResponse = await fetch(summaryUrl)
  if (!summaryResponse.ok) {
    throw new Error('Could not retrieve the Wikipedia article.')
  }

  const summary = await summaryResponse.json()

  if (summary.type === 'disambiguation') {
    throw new Error('That could mean several things. Can you be more specific?')
  }

  if (!summary.extract) {
    throw new Error('The Wikipedia article did not contain a summary.')
  }

  return {
    answer: summary.extract,
    engine: 'Wikipedia',
    source: summary.content_urls?.desktop?.page || '',
  }
}

// ---------------------------------------------------------------------------
// Wikidata lookup
// ---------------------------------------------------------------------------

async function lookup(interpretation, engine) {
  if (!interpretation.entity || !interpretation.property) {
    throw new Error('The question is missing an entity or property.')
  }

  const propertyId = await findPropertyId(interpretation.property)
  const result = await getWikidataAnswer(interpretation.entity, propertyId)

  return { ...result, engine }
}

// ---------------------------------------------------------------------------
// Main entry point
//
// Returns { ignored: true, reason } for speech that is not a request for the
// assistant. Errors are thrown (and shown) only when the rules were confident
// that the user really asked something. If the answer came from the small AI
// model's judgement, a failure is ignored silently instead, because the model
// can be wrong about whether anyone was talking to the assistant.
// ---------------------------------------------------------------------------

const ignore = (reason) => ({ ignored: true, reason })

export async function answerQuestion(question) {
  if (!question || !question.trim()) {
    return ignore('empty')
  }

  // 0. "display <file name>": show an uploaded file. Checked first, because
  // "display code 0" is not a question and would be dropped by the filters below.
  const wanted = parseDisplayCommand(question)

  if (wanted !== null) {
    const file = await findFile(wanted)
    if (!file) throw new Error(`I couldn't find a file called "${wanted}".`)
    return { answer: `Showing ${file.name}.`, engine: 'Files', file }
  }

  // 0a. "set my city to Paris": change the default place for the weather.
  // Checked before the weather question so it is never mistaken for one, and
  // before the filters below, which would drop it because it is not a question.
  const newDefault = parseDefaultPlaceCommand(question)

  if (newDefault) return setDefaultPlace(newDefault)

  // 0b. Weather: "what is the weather tomorrow", "will it rain in Paris on Friday".
  // Checked early because "what is the weather in X" would otherwise look like a Wikidata lookup.
  const weather = parseWeatherQuestion(question)

  if (weather) return getWeatherAnswer(weather)

  // 1. Maths: strict patterns, so safe to try on anything.
  let mathResult = null

  try {
    mathResult = handleMathQuestion(question)
  } catch (error) {
    // Ordinary speech with a number in it can look like a calculation.
    if (EXPLICIT_MATH.test(normalise(question))) throw error
    return ignore(`not maths (${error.message})`)
  }

  if (mathResult) return mathResult

  // 2. Rules: does this look like a factual question aimed at the assistant?
  if (!looksLikeQuestion(question)) {
    return ignore('not a question for the assistant')
  }

  // 3. Rules: a clear "what is the X of Y" pattern. Confident, so errors are shown.
  const quick = quickInterpret(question)

  if (quick) {
    try {
      return await lookup(quick, 'Wikidata')
    } catch (error) {
      // e.g. "what is the theory of relativity" is not a property lookup:
      // try Wikipedia before giving up.
      if (EXPLANATION_START.test(normalise(question))) {
        try {
          return await wikipediaAnswer(question)
        } catch {}
      }
      throw error
    }
  }

  // 4. AI: classify the rest (lookup / explain / other) when WebGPU exists.
  if (await aiSupported()) {
    let interpretation

    try {
      interpretation = await interpretQuestion(question)
    } catch (error) {
      return ignore(`AI failed (${error.message})`)
    }

    if (interpretation.intent === 'lookup') {
      try {
        return await lookup(interpretation, 'Qwen + Wikidata')
      } catch (error) {
        return ignore(`AI lookup failed (${error.message})`)
      }
    }

    if (interpretation.intent === 'explain') {
      try {
        const result = await wikipediaAnswer(question)
        return { ...result, engine: 'Qwen + Wikipedia' }
      } catch (error) {
        return ignore(`AI explain failed (${error.message})`)
      }
    }

    return ignore(`AI: ${interpretation.intent}`)
  }

  // 5. No WebGPU: rules only. Explanation-shaped questions go to Wikipedia.
  if (EXPLANATION_START.test(normalise(question))) {
    try {
      return await wikipediaAnswer(question)
    } catch (error) {
      return ignore(`rules-only question failed (${error.message})`)
    }
  }

  return ignore('no rule matched and the AI model is unavailable')
}