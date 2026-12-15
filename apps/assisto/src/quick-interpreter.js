// Splits a question into ENTITY + PROPERTY NAME using a few generic patterns.
// It does NOT know any Wikidata IDs: Wikidata finds the property from its name,
// so new properties work without adding new rules.

// Spoken wording -> the label Wikidata uses for the property.
const SYNONYMS = {
  'chemical compound': 'chemical formula',
  'formula': 'chemical formula',
  'chemical symbol': 'element symbol',
  'symbol': 'element symbol',
  'birthday': 'date of birth',
  'birth date': 'date of birth',
  'birthplace': 'place of birth',
  'president': 'head of state',
  'leader': 'head of state',
  'prime minister': 'head of government',
  'language': 'official language',
  'languages': 'official language',
  'founder': 'founded by',
  'inventor': 'discoverer or inventor',
}

// Questions whose property is hidden in the wording.
const SPECIAL = [
  { re: /^how tall is (.+)$/i, property: 'height' },
  { re: /^when (?:was|is) (.+?) born$/i, property: 'date of birth' },
  { re: /^where (?:was|is) (.+?) born$/i, property: 'place of birth' },
  { re: /^when did (.+?) die$/i, property: 'date of death' },
  { re: /^how many people (?:live|lives) in (.+)$/i, property: 'population' },
  { re: /^how far (?:is it )?around (.+)$/i, property: 'circumference' },
  { re: /^who (?:wrote|authored) (.+)$/i, property: 'author' },
  { re: /^who directed (.+)$/i, property: 'director' },
  { re: /^who painted (.+)$/i, property: 'creator' },
  { re: /^who (?:invented|discovered) (.+)$/i, property: 'discoverer or inventor' },
  { re: /^who founded (.+)$/i, property: 'founded by' },
]

// Questions where the property is written out.
const GENERIC = [
  // "what is the <property> of/for/in <entity>"
  {
    re: /^(?:what|who|when|where|which)(?:'s| is| are| was| were)?\s+(?:the\s+)?(.+?)\s+(?:of|for|in)\s+(.+)$/i,
    property: 1,
    entity: 2,
  },
  // "what is <entity>'s <property>"
  {
    re: /^(?:what|who)(?:'s| is| was)\s+(.+?)'s\s+(.+)$/i,
    entity: 1,
    property: 2,
  },
]

function cleanEntity(text) {
  return text
    .trim()
    .replace(/[?.!,\s]+$/, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .trim()
}

function cleanProperty(text) {
  const property = text.trim().replace(/^(?:the|a|an)\s+/i, '').toLowerCase()
  return SYNONYMS[property] || property
}

// Returns { intent, entity, property } or null.
export function quickInterpret(question) {
  const text = question.trim().replace(/[’]/g, "'").replace(/[?.!,\s]+$/, '')

  for (const rule of SPECIAL) {
    const match = text.match(rule.re)
    if (!match) continue

    const entity = cleanEntity(match[1])
    if (entity) return { intent: 'lookup', entity, property: rule.property }
  }

  for (const rule of GENERIC) {
    const match = text.match(rule.re)
    if (!match) continue

    const entity = cleanEntity(match[rule.entity])
    const property = cleanProperty(match[rule.property])
    if (entity && property) return { intent: 'lookup', entity, property }
  }

  return null
}