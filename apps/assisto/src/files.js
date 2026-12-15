// Storage, naming and voice-command matching for uploaded files.
// Files live in IndexedDB, so they are still there after a reload.

const DB_NAME = 'assistant-files'
const STORE = 'files'

let dbPromise = null

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch((error) => {
      dbPromise = null // allow a retry
      throw error
    })
  }
  return dbPromise
}

// Runs one request inside a transaction and resolves with its result.
async function run(mode, makeRequest) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = makeRequest(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request.result)
    tx.onerror = () => reject(tx.error ?? new Error('Storage failed'))
    tx.onabort = () => reject(tx.error ?? new Error('Storage failed'))
  })
}

export const listFiles = () => run('readonly', (store) => store.getAll())
const putFile = (record) => run('readwrite', (store) => store.add(record))
export const deleteFile = (id) => run('readwrite', (store) => store.delete(id))

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

// Whisper may write "code zero" or "code 0": both must find the same file.
const NUMBER_WORDS = new Map(
  [
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
    'eighteen', 'nineteen', 'twenty',
  ].map((word, index) => [word, index])
)

// Makes names comparable: ignores capitals, punctuation and a leading "the/my".
export function normalizeName(text) {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (NUMBER_WORDS.has(word) ? String(NUMBER_WORDS.get(word)) : word))

  // "display the chemistry notes" -> "chemistry notes"
  if (words.length > 1 && ['the', 'my', 'a', 'an'].includes(words[0])) words.shift()

  return words.join(' ')
}

// "code 0", "code 1", ... : the smallest number that is not used yet.
function nextCodeName(existing) {
  const used = new Set(existing.map((file) => normalizeName(file.name)))
  let n = 0
  while (used.has(`code ${n}`)) n++
  return `code ${n}`
}

// ---------------------------------------------------------------------------
// Adding files
// ---------------------------------------------------------------------------

function kindOf(file) {
  const name = file.name.toLowerCase()
  if (file.type.startsWith('image/')) return 'image'
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf'
  if (/\.(csv|tsv)$/.test(name)) return 'table' // before "note": CSV can be reported as text
  if (file.type.startsWith('text/') || /\.(txt|md)$/.test(name)) return 'note'
  return null
}

// customName is only used when exactly one file is added.
// Returns { added: [names], problems: [messages] }.
export async function addFiles(fileList, customName = '') {
  const files = Array.from(fileList) // copy now: the input is emptied later
  const useCustom = files.length === 1 && customName.trim() !== ''
  const added = []
  const problems = []

  try { navigator.storage?.persist?.() } catch {} // ask the browser not to delete our files

  for (const file of files) {
    const kind = kindOf(file)

    if (!kind) {
      problems.push(`${file.name}: unsupported file type`)
      continue
    }

    const existing = await listFiles()
    const name = useCustom
      ? customName.trim().replace(/\s+/g, ' ')
      : nextCodeName(existing)
    const key = normalizeName(name)

    if (!key) {
      problems.push(`"${name}" needs at least one letter or number`)
      continue
    }

    if (existing.some((f) => normalizeName(f.name) === key)) {
      problems.push(`The name "${name}" is already used`)
      continue
    }

    const mime = kind === 'pdf' ? 'application/pdf' : file.type
    await putFile({
      name,
      kind,
      mime,
      blob: file.slice(0, file.size, mime),
      added: Date.now(),
    })
    added.push(name)
  }

  return { added, problems }
}

// ---------------------------------------------------------------------------
// Voice command: "display <name>"
// ---------------------------------------------------------------------------

// "Display code 0." -> "code 0". Returns null if it is not a display command.
export function parseDisplayCommand(text) {
  const match = text.trim().match(/^display\s+(.+?)[\s.!?,]*$/i)
  if (!match) return null
  return match[1].replace(/\s+please$/i, '').trim()
}

export async function findFile(spokenName) {
  const key = normalizeName(spokenName)
  if (!key) return null

  const files = await listFiles()
  return files.find((file) => normalizeName(file.name) === key) || null
}