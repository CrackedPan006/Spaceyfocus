
import nerdamer from 'nerdamer'

// Convert common spoken mathematical expressions into notation.
function normalizeExpression(text) {
  return text
    .toLowerCase()
    .replace(/[?.,!]/g, '')
    .replace(/\bto the power of\b/g, '^')
    .replace(/\bsquared\b/g, '^2')
    .replace(/\bcubed\b/g, '^3')
    .replace(/\bmultiplied by\b/g, '*')
    .replace(/\btimes\b/g, '*')
    .replace(/\bdivided by\b/g, '/')
    .replace(/\bover\b/g, '/')
    .replace(/\bplus\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\bnegative\b/g, '-')
    .replace(/\bsquare root of\s+(\w+)\b/g, 'sqrt($1)')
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

export function handleMathQuestion(question) {
  const original = question.trim()
  const lower = original.toLowerCase().replace(/[?.!,\s]+$/, '')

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


  // 4. Arithmetic and direct mathematical expressions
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
      result = nerdamer(expression).text()

      return {
        answer: `The answer is ${result}.`,
        engine: 'Nerdamer'
      }
    }

  } catch (error) {
    throw new Error(`Math error: ${error.message}`)
  }
}
