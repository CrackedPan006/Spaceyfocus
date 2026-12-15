// Weather questions, answered with Open-Meteo (free, no API key).
// Data: Open-Meteo.com, licence CC BY 4.0 (the credit is shown on the page).

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search'
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'

// Used when the question names no place ("what is the weather tomorrow").
const DEFAULT_PLACE = 'Stockholm'

const STORAGE_KEY = 'assistant.defaultPlace'

function loadDefaultPlace() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY))
  } catch {
    return null // no localStorage, or nothing saved yet
  }
}

function saveDefaultPlace(place) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(place))
  } catch {
    // storage unavailable: the change just lasts until reload
  }
}

let defaultPlace = loadDefaultPlace() // { name, latitude, longitude } or null

const FORECAST_DAYS = 8 // today + 7 more days

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 }

// The standard WMO weather codes used by Open-Meteo.
const WEATHER_CODES = {
  0: 'clear sky',
  1: 'mostly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'icy fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  56: 'light freezing drizzle',
  57: 'freezing drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  66: 'light freezing rain',
  67: 'freezing rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  77: 'snow grains',
  80: 'light rain showers',
  81: 'rain showers',
  82: 'heavy rain showers',
  85: 'light snow showers',
  86: 'heavy snow showers',
  95: 'thunderstorms',
  96: 'thunderstorms with hail',
  99: 'thunderstorms with heavy hail',
}

const describe = (code) => WEATHER_CODES[code] ?? 'unsettled weather'
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1)

// ---------------------------------------------------------------------------
// Understanding the question
// ---------------------------------------------------------------------------

function clean(text) {
  return text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[?.!]+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Any one of these means "this is a weather question".
const ASKS_WEATHER = [
  /\b(?:weather|forecast|umbrella)\b/,
  /^(?:will it|is it going to|is it gonna|is it|will there be|is there going to be)\b.*\b(?:rain|raining|rainy|snow|snowing|snowy|sunny|cloudy|windy|stormy|cold|warm|hot|freezing|foggy)\b/,
  /\bhow (?:hot|cold|warm) is it\b/,
  /^(?:what(?:'s| is) )?(?:the )?(?:current )?temperature (?:outside|today|tomorrow|tonight|now|right now|in)\b/,
]

// "tomorrow", "the day after tomorrow", "on friday", "in three days", ...
const DAY_RE = new RegExp(
  '\\b(?:(?:on|for|this|next)\\s+)?(' +
    '(?:the\\s+)?day after tomorrow|tomorrow|today|tonight|' +
    'sunday|monday|tuesday|wednesday|thursday|friday|saturday|' +
    'in (\\d+|one|two|three|four|five|six|seven) days?' +
  ')\\b'
)

// Returns null (not a weather question) or { place, day, focus }.
export function parseWeatherQuestion(text) {
  const t = clean(text)
  if (!ASKS_WEATHER.some((re) => re.test(t))) return null

  // Which day?
  let day = { kind: 'today' }
  const dayMatch = t.match(DAY_RE)

  if (dayMatch) {
    const word = dayMatch[1]

    if (/day after tomorrow/.test(word)) {
      day = { kind: 'offset', offset: 2 }
    } else if (word === 'tomorrow') {
      day = { kind: 'offset', offset: 1 }
    } else if (word === 'today' || word === 'tonight') {
      day = { kind: 'today' }
    } else if (word.startsWith('in ')) {
      const n = dayMatch[2]
      day = { kind: 'offset', offset: /^\d+$/.test(n) ? Number(n) : NUMBER_WORDS[n] }
    } else {
      day = { kind: 'weekday', weekday: WEEKDAYS.findIndex((d) => d.toLowerCase() === word) }
    }
  }


  // Which place? Whatever follows "in", "for" or "at" once the day words are removed.
  const rest = t
    .replace(DAY_RE, ' ')
    .replace(/\b(?:right now|currently|at the moment|now)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

      // Which place? Whatever follows the LAST "in", "for" or "at" once the day words are removed.
  const placeMatch = rest.match(/^.*\b(?:in|for|at)\s+(.+)$/)
  let place = placeMatch
    ? placeMatch[1]
        .replace(/\s+(?:please|like|outside)$/, '')
        .replace(/^the\s+/, '')
        .replace(/[,\s]+$/, '')
        .trim()
    : ''

  // "weather for this week/weekend" names a time, not a place.
  if (/^(?:this |next )?(?:week|weekend|rest of the week)$/.test(place)) place = ''
  // "Will it rain?" gets a yes/no style answer first.
  const focus =
    /\b(?:rain|raining|rainy|snow|snowing|snowy|umbrella|shower|showers|precipitation)\b/.test(t)
      ? 'rain'
      : 'general'

  return { place, day, focus }
}


const SET_DEFAULT = [
  // "set my city to Paris", "change the default location to Oslo, Norway"
  /^(?:please )?(?:set|change|update|switch|make) (?:my |the )?(?:default |home )?(?:city|place|location)(?: to| as| is) (.+)$/,
  // "change the default to Berlin"
  /^(?:please )?(?:set|change|update|switch) (?:my |the )?default to (.+)$/,
  // "make Paris my default city", "use Oslo as the default"
  /^(?:please )?(?:make|use) (.+?) (?:as )?(?:my |the )?default(?: city| place| location)?$/,
  // "my city is Paris", "I live in Paris"
  /^(?:my (?:city|home|location|hometown) is|i live in) (.+)$/,
]

// Returns null (not a command) or the place name the user wants.
export function parseDefaultPlaceCommand(text) {
  const t = clean(text)
  for (const re of SET_DEFAULT) {
    const match = t.match(re)
    if (match) {
      return match[1]
        .replace(/\s+please$/, '')
        .replace(/^the\s+/, '')
        .replace(/[,\s]+$/, '')
        .trim()
    }
  }
  return null
}
// ---------------------------------------------------------------------------
// Open-Meteo
// ---------------------------------------------------------------------------

const placeCache = new Map()

async function geocode(input) {
  const key = input.toLowerCase()
  if (placeCache.has(key)) return placeCache.get(key)

  // "paris, france" -> search "paris", then prefer a result in "france"
  const [name, ...rest] = input.split(',').map((s) => s.trim()).filter(Boolean)
  const qualifier = rest.join(' ').toLowerCase()

  const url = new URL(GEOCODING_URL)
  url.search = new URLSearchParams({
    name,
    count: qualifier ? '10' : '1',
    language: 'en',
    format: 'json',
  })

  const response = await fetch(url)
  if (!response.ok) throw new Error(`Place search failed: ${response.status}`)

  const results = (await response.json()).results ?? []
  const hit =
    (qualifier &&
      results.find((r) =>
        [r.country, r.country_code, r.admin1, r.admin2].some(
          (v) => v && v.toLowerCase() === qualifier
        )
      )) ||
    results[0]

  if (!hit) throw new Error(`I couldn't find a place called "${input}".`)

  const place = {
    name: hit.country ? `${hit.name}, ${hit.country}` : hit.name,
    latitude: hit.latitude,
    longitude: hit.longitude,
  }
  placeCache.set(key, place)
  return place
}

async function fetchForecast(place) {
  const url = new URL(FORECAST_URL)
  url.search = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
    daily:
      'weather_code,temperature_2m_max,temperature_2m_min,' +
      'precipitation_probability_max,precipitation_sum,wind_speed_10m_max',
    timezone: 'auto', // dates are then the place's own local dates
    forecast_days: String(FORECAST_DAYS),
  })

  const response = await fetch(url)
  if (!response.ok) throw new Error(`Weather request failed: ${response.status}`)

  return response.json()
}

// ---------------------------------------------------------------------------
// Building the answer
// ---------------------------------------------------------------------------

const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay()

// Position of the wanted day in the forecast list (0 = today).
function pickDay(day, dates) {
  if (day.kind === 'today') return 0
  if (day.kind === 'offset') return day.offset

  // A weekday name means its next occurrence, starting from tomorrow.
  for (let i = 1; i < dates.length; i++) {
    if (weekdayOf(dates[i]) === day.weekday) return i
  }
  return -1
}

function whenLabel(index, dates) {
  if (index === 0) return 'today'
  if (index === 1) return 'tomorrow'
  return `on ${WEEKDAYS[weekdayOf(dates[index])]}`
}

function describeNow(current, units) {
  return (
    `${describe(current.weather_code)}, ` +
    `${Math.round(current.temperature_2m)}${units.temperature_2m} ` +
    `(feels like ${Math.round(current.apparent_temperature)}${units.apparent_temperature}), ` +
    `wind ${Math.round(current.wind_speed_10m)} ${units.wind_speed_10m}`
  )
}

function describeDay(daily, units, i) {
  const low = Math.round(daily.temperature_2m_min[i])
  const high = Math.round(daily.temperature_2m_max[i])
  const chance = daily.precipitation_probability_max?.[i]
  const wind = Math.round(daily.wind_speed_10m_max[i])

  const parts = [
    describe(daily.weather_code[i]),
    `between ${low}${units.temperature_2m_min} and ${high}${units.temperature_2m_max}`,
  ]

  if (chance != null) parts.push(`${chance}% chance of precipitation`)
  parts.push(`wind up to ${wind} ${units.wind_speed_10m_max}`)

  return parts.join(', ')
}

function rainVerdict(daily, i) {
  const chance = daily.precipitation_probability_max?.[i]
  const amount = daily.precipitation_sum?.[i] ?? 0

  if (chance == null) {
    return amount >= 0.2 ? 'Yes, some precipitation is expected.' : 'No precipitation is expected.'
  }
  if (chance >= 60) return 'Yes, it is likely.'
  if (chance >= 30) return 'Maybe.'
  return 'Probably not.'
}

// request: what parseWeatherQuestion returned.
export async function getWeatherAnswer({ place: placeName, day, focus }) {
  const place = placeName
  ? await geocode(placeName)
  : defaultPlace ?? (await geocode(DEFAULT_PLACE))
  
  const data = await fetchForecast(place)

  const { daily, current } = data
  const index = pickDay(day, daily.time)

  if (index < 0 || index >= daily.time.length) {
    throw new Error(`I can only forecast up to ${daily.time.length - 1} days ahead.`)
  }

  const when = whenLabel(index, daily.time)
  const dayText = describeDay(daily, data.daily_units, index)
  const parts = []

  if (focus === 'rain') parts.push(rainVerdict(daily, index))

  if (day.kind === 'today') {
    parts.push(`Right now in ${place.name}: ${describeNow(current, data.current_units)}.`)
    parts.push(`Today: ${dayText}.`)
  } else {
    parts.push(`${capitalize(when)} in ${place.name}: ${dayText}.`)
  }

  return {
    answer: parts.join(' '),
    engine: 'Open-Meteo',
    source: 'https://open-meteo.com/',
  }
}
export async function setDefaultPlace(name) {
  const place = await geocode(name) // also validates that the place exists
  defaultPlace = place
  saveDefaultPlace(place)

  return {
    answer: `Okay, I'll use ${place.name} as your default place for the weather.`,
    engine: 'Open-Meteo',
    source: 'https://open-meteo.com/',
  }
}