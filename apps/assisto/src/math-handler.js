import nerdamer from 'nerdamer'

// ---------------------------------------------------------------------------
// Spoken numbers -> digits
// Handles "one point five" -> 1.5, "three billion five hundred thousand"
// -> 3000500000, "twenty-one", "two thousand and five", "a million", etc.
// ---------------------------------------------------------------------------

const UNITS = new Map(Object.entries({
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19
}))

const TENS = new Map(Object.entries({
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90
}))

const SCALES = new Map([
  ['thousand', 1000n],
  ['million', 1000000n],
  ['billion', 1000000000n],
  ['trillion', 1000000000000n],
  ['quadrillion', 1000000000000000n]
])

function isNumberWord(word) {
  return UNITS.has(word) || TENS.has(word) || SCALES.has(word) || word === 'hundred'
}

// Builds one number from consecutive number words and rejects words that
// would not continue it ("five five" is two numbers, not ten).
class NumberRun {
  constructor() {
    this.total = 0n          // completed scale groups (billions, millions, ...)
    this.current = 0n        // the group being built (below 1000)
    this.lastScale = null
    this.lastWord = null
    this.decimals = null     // null = no decimal point yet, otherwise a digit string
    this.isZero = false
  }

  accepts(word) {
    if (this.decimals !== null) {
      return UNITS.has(word) && UNITS.get(word) < 10
    }

    if (this.isZero) return false

    const rest = this.current % 100n

    if (UNITS.has(word)) {
      const value = UNITS.get(word)
      if (value === 0) return this.total === 0n && this.current === 0n && this.lastWord === null
      if (value < 10) return rest === 0n || (rest >= 20n && rest % 10n === 0n)
      return rest === 0n // teens
    }

    if (TENS.has(word)) return rest === 0n

    if (word === 'hundred') return this.current > 0n && this.current < 10n

    if (SCALES.has(word)) {
      const scale = SCALES.get(word)
      return this.current > 0n && (this.lastScale === null || scale < this.lastScale)
    }

    return false
  }

  add(word) {
    if (this.decimals !== null) {
      this.decimals += String(UNITS.get(word))
    } else if (UNITS.has(word)) {
      const value = BigInt(UNITS.get(word))
      if (value === 0n) this.isZero = true
      this.current += value
    } else if (TENS.has(word)) {
      this.current += BigInt(TENS.get(word))
    } else if (word === 'hundred') {
      this.current *= 100n
    } else {
      const scale = SCALES.get(word)
      this.total += this.current * scale
      this.current = 0n
      this.lastScale = scale
    }

    this.lastWord = word
  }

  startDecimals() {
    this.decimals = ''
  }

  value() {
    const integer = (this.total + this.current).toString()
    return this.decimals ? `${integer}.${this.decimals}` : integer
  }
}

function convertNumberWords(text) {
  const prepared = text
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-(one|two|three|four|five|six|seven|eight|nine)\b/g, '$1 $2')
    .replace(/\ba (hundred|thousand|million|billion|trillion|quadrillion)\b/g, 'one $1')

  const tokens = prepared.trim().split(/\s+/)
  const output = []
  let run = null

  const flush = () => {
    if (run) {
      output.push(run.value())
      run = null
    }
  }

  const parse = (token) => {
    const match = token && token.match(/^([a-z]+)([?.!,;:]*)$/)
    return match ? { word: match[1], punct: match[2] } : null
  }

  const isDigitWord = (token) => {
    const parsed = parse(token)
    return parsed !== null && UNITS.has(parsed.word) && UNITS.get(parsed.word) < 10
  }

  const isNumberToken = (token) => {
    const parsed = parse(token)
    return parsed !== null && isNumberWord(parsed.word)
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const parsed = parse(token)

    if (!parsed) {
      flush()
      output.push(token)
      continue
    }

    const { word, punct } = parsed
    let consumed = false

    if (isNumberWord(word)) {
      if (run && !run.accepts(word)) flush()

      const candidate = run || new NumberRun()

      if (candidate.accepts(word)) {
        candidate.add(word)
        run = candidate
        consumed = true
      }
    } else if (
      run && word === 'point' && run.decimals === null && isDigitWord(tokens[i + 1])
    ) {
      // "one point five" -> 1.5
      run.startDecimals()
      consumed = true
    } else if (
      run && word === 'and' && run.decimals === null &&
      (run.lastWord === 'hundred' || SCALES.has(run.lastWord)) &&
      isNumberToken(tokens[i + 1])
    ) {
      // "three hundred and five" -> 305
      consumed = true
    }

    if (!consumed) {
      flush()
      output.push(token)
      continue
    }

    if (punct) {
      flush()
      output[output.length - 1] += punct
    }
  }

  flush()
  return output.join(' ')
}

// Digits followed by a scale word: "1 billion" -> (1*1000000000),
// "2.5 million" -> (2.5*1000000), "3 billion 500 thousand" -> (3*1e9 + 500*1e3)
const DIGIT_SCALES = {
  hundred: '100',
  thousand: '1000',
  million: '1000000',
  billion: '1000000000',
  trillion: '1000000000000',
  quadrillion: '1000000000000000'
}

function convertDigitScales(text) {
  const group = '\\d+(?:\\.\\d+)?\\s+(?:hundred|thousand|million|billion|trillion|quadrillion)\\b'
  const runPattern = new RegExp(`${group}(?:\\s+${group})*`, 'g')
  const partPattern = /(\d+(?:\.\d+)?)\s+(hundred|thousand|million|billion|trillion|quadrillion)\b/g

  return text.replace(runPattern, (run) => {
    const parts = []
    run.replace(partPattern, (_, number, scale) => {
      parts.push(`${number}*${DIGIT_SCALES[scale]}`)
      return _
    })
    return `(${parts.join('+')})`
  })
}

// Convert common spoken mathematical expressions into notation.
function normalizeExpression(text) {
  return text
    .toLowerCase()
    .replace(/\bpie\b/g, 'pi')
    .replace(/\beuler(?:'s)? (?:number|constant)\b/gi, 'e')
    // Remove thousands separators ("1,000,000") but keep decimal points ("1.5")
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/[?!,]/g, '')
    .replace(/\.(?!\d)/g, '')
    .replace(/\bto the power of\b/g, '^')
    .replace(/\bsquared\b/g, '^2')
    .replace(/\bcubed\b/g, '^3')
    .replace(/\b(?:times|multiplied by|divided by|over|plus|minus|negative)\b/g, (match) => {
      switch (match) {
        case 'times':
        case 'multiplied by':
          return '*';
        case 'divided by':
        case 'over':
          return '/';
        case 'plus':
          return '+';
        case 'minus':
          return '-';
        case 'negative':
          return '-';
      }
    })
    .replace(/\bsquare root of\s+([\w.]+)\b/g, 'sqrt($1)')
    .replace(/\bopen parenthesis\b/g, '(')
    .replace(/\bclose parenthesis\b/g, ')')
    .replace(/\s+/g, ' ')
    .trim()
}

// Only allow mathematical symbols, known functions and variables.
// This prevents arbitrary text from reaching the expression parser.
function validateExpression(expression) {
  const allowedNames = new Set([
    'x', 'y', 'z', 't', 'a', 'b', 'c',
    'pi', 'e',
    'sqrt', 'sin', 'cos', 'tan',
    'asin', 'acos', 'atan',
    'log', 'log10', 'ln', 'exp', 'abs'
  ])

  if (!/^[0-9a-z+\-*/^().,\s]+$/i.test(expression)) {
    throw new Error('The mathematical expression contains unsupported characters.')
  }

  const names = expression.match(/[a-z]+/gi) || []

  for (const name of names) {
    if (!allowedNames.has(name.toLowerCase())) {
      throw new Error(`I don't recognize "${name}" as a supported mathematical symbol or function.`)
    }
  }
}

// Detect which variable appears in the expression.
function findVariable(expression) {
  const allowedFunctions = new Set([
    'sqrt', 'sin', 'cos', 'tan',
    'asin', 'acos', 'atan',
    'log', 'ln', 'exp', 'abs',
    'pi', 'e'
  ])

  const names = expression.match(/[a-z]+/gi) || []

  for (const name of names) {
    const variable = name.toLowerCase()

    if (!allowedFunctions.has(variable)) {
      return variable
    }
  }

  return 'x'
}

function formatNumericResult(result) {
  return result.replace(/(\d+)(\.\d+)?([eE][+-]?\d+)?/g, (_, integer, decimal = '', exponent = '') => {
    if (exponent) return `${integer}${decimal}${exponent}`

    const fraction = decimal.slice(1).replace(/0+$/, '')
    const formattedDecimal = fraction ? `.${fraction}` : ''
    const digits = `${integer}${fraction}`
    const firstNonZero = digits.search(/[1-9]/)

    if (firstNonZero !== -1) {
      const power = integer.length - firstNonZero - 1

      if (fraction.length > 10 || power >= 12) {
        let significantDigits = digits.slice(firstNonZero)

        if (!fraction) {
          significantDigits = significantDigits.replace(/0+$/, '')
        }

        const mantissa = significantDigits.length > 1
          ? `${significantDigits[0]}.${significantDigits.slice(1)}`
          : significantDigits
        return `${mantissa}e${power >= 0 ? '+' : ''}${power}`
      }
    }

    const groupedInteger = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
    return `${groupedInteger}${formattedDecimal}`
  })
}

export function handleMathQuestion(question) {
  const original = question.trim()

  // Spoken numbers ("two point nine", "three billion five hundred thousand")
  // become digits first, so every pattern below only ever sees numerals.
  const lower = convertDigitScales(convertNumberWords(original.toLowerCase()))
    .replace(/[?.!,\s]+$/, '')

  let operation
  let expression
  let variable

  // 1. Differentiation
  let match = lower.match(
    /^(?:what is )?(?:the )?(?:derivative of|differentiate)\s+(.+?)(?:\s+with respect to\s+([a-z]))?$/
  )

  if (match) {
    operation = 'differentiate'
    expression = match[1]
    variable = match[2]
  }

  // 2. Integration
  if (!operation) {
    match = lower.match(
      /^(?:what is )?(?:the )?(?:integral of|integrate)\s+(.+?)(?:\s+with respect to\s+([a-z]))?$/
    )

    if (match) {
      operation = 'integrate'
      expression = match[1]
      variable = match[2]
    }
  }

  // 3. Simplification
  if (!operation) {
    match = lower.match(/^(?:simplify|simplify the expression)\s+(.+)$/)

    if (match) {
      operation = 'simplify'
      expression = match[1]
    }
  }

  // 4. Trigonometric and logarithmic functions
  if (!operation) {
    match = lower.match(
      /^(?:what is )?(?:the )?(sine|sin|cosine|cos|tangent|tan|natural logarithm|common logarithm|logarithm|log|ln)\s+of\s+(.+)$/
    )

    if (match) {
      const functions = {
        sine: 'sin',
        sin: 'sin',
        cosine: 'cos',
        cos: 'cos',
        tangent: 'tan',
        tan: 'tan',
        logarithm: 'log',
        log: 'log',
        'natural logarithm': 'log',
        ln: 'log',
        'common logarithm': 'log10',
      }

      const functionName = functions[match[1]]
      const argument = normalizeExpression(match[2])

      operation = 'function'
      expression = `${functionName}(${argument})`
    }
  }

  // 5. Arithmetic and direct mathematical expressions
  if (!operation) {
    let candidate = lower
      .replace(/^(?:what is|calculate|compute|evaluate)\s+/, '')
      .replace(/\s*=\s*$/, '')
      .trim()

    const converted = normalizeExpression(candidate)

    // Only treat it as math if it contains a number and an operator,
    // or is an explicitly requested calculation.
    const hasNumber = /\d/.test(converted)
    const hasOperator = /[+\-*/^]/.test(converted)
    const explicitlyRequested = /^(calculate|compute|evaluate)\b/.test(lower)

    if (hasNumber && (hasOperator || explicitlyRequested)) {
      operation = 'calculate'
      expression = candidate
    }
  }

  // Not a mathematics question: let the other handlers try.
  if (!operation) return null

  expression = normalizeExpression(expression)
  variable = (variable || findVariable(expression)).toLowerCase()

  validateExpression(expression)

  // Ask Nerdamer to perform the requested operation.
  let result

  try {
    if (operation === 'differentiate') {
      result = nerdamer.diff(expression, variable).text()

      return {
        answer: `The derivative of ${expression} with respect to ${variable} is ${result}.`,
        engine: 'Nerdamer'
      }
    }

    if (operation === 'integrate') {
      result = nerdamer.integrate(expression, variable).text()

      if (result.includes('integrate(')) {
        throw new Error('I could not find a symbolic antiderivative for this expression.')
      }

      return {
        answer: `The integral of ${expression} with respect to ${variable} is ${result} + C.`,
        engine: 'Nerdamer'
      }
    }

    if (operation === 'function') {
      result = nerdamer(expression).text()

      return {
        answer: `The result is ${result}.`,
        engine: 'Nerdamer'
      }
    }

    if (operation === 'simplify') {
      result = nerdamer(expression).text()

      return {
        answer: `The simplified expression is ${result}.`,
        engine: 'Nerdamer'
      }
    }

    if (operation === 'calculate') {
      result = formatNumericResult(nerdamer(expression).evaluate().toDecimal())

      return {
        answer: `The answer is ${result}.`,
        engine: 'Nerdamer'
      }
    }

  } catch (error) {
    throw new Error(`Math error: ${error.message}`)
  }
}