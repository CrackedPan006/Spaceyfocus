import { listFiles, addFiles, deleteFile } from './files.js'

const $ = (selector) => document.querySelector(selector)

const menu = $('#files-menu')
const nameInput = $('#file-name')
const fileInput = $('#file-input')
const status = $('#files-status')
const list = $('#files-list')
const viewer = $('#viewer')
const viewerTitle = $('#viewer-title')
const viewerBody = $('#viewer-body')

// ---------------------------------------------------------------------------
// Viewer
// ---------------------------------------------------------------------------

const MAX_TABLE_ROWS = 500

let currentUrl = null

function clearViewer() {
  if (currentUrl) {
    URL.revokeObjectURL(currentUrl)
    currentUrl = null
  }
  viewerBody.replaceChildren()
}

// Excel in some countries (for example Sweden) saves CSV with ";" instead of ",".
function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0]
  const counts = [',', ';', '\t']
    .map((d) => [d, firstLine.split(d).length - 1])
    .sort((a, b) => b[1] - a[1])
  return counts[0][1] > 0 ? counts[0][0] : ','
}

function parseCsv(raw) {
  const text = raw.replace(/^\uFEFF/, '')
  const delimiter = detectDelimiter(text)
  const rows = []
  let row = []
  let cell = ''
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]

    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') {
      quoted = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (ch !== '\r') {
      cell += ch
    }
  }

  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }

  return rows
}

function buildTable(rows) {
  const wrap = document.createElement('div')
  wrap.className = 'table-wrap'

  const table = document.createElement('table')

  rows.slice(0, MAX_TABLE_ROWS).forEach((cells, index) => {
    const tr = document.createElement('tr')
    for (const value of cells) {
      const td = document.createElement(index === 0 ? 'th' : 'td')
      td.textContent = value // textContent: file content is never run as HTML
      tr.appendChild(td)
    }
    table.appendChild(tr)
  })

  wrap.appendChild(table)

  if (rows.length > MAX_TABLE_ROWS) {
    const note = document.createElement('p')
    note.className = 'note'
    note.textContent = `Showing the first ${MAX_TABLE_ROWS} of ${rows.length} rows.`
    wrap.appendChild(note)
  }

  return wrap
}

// file: a record from files.js ({ name, kind, blob, ... })
export async function showFile(file) {
  clearViewer()
  if (menu.open) menu.close()

  viewerTitle.textContent = file.name

  if (file.kind === 'image') {
    currentUrl = URL.createObjectURL(file.blob)
    const img = document.createElement('img')
    img.src = currentUrl
    img.alt = file.name
    viewerBody.append(img)

  } else if (file.kind === 'pdf') {
    currentUrl = URL.createObjectURL(file.blob)

    const frame = document.createElement('iframe')
    frame.src = currentUrl
    frame.title = file.name

    // Fallback in case the browser does not show PDFs inside the page.
    const link = document.createElement('a')
    link.href = currentUrl
    link.target = '_blank'
    link.rel = 'noopener'
    link.textContent = 'Open in a new tab'

    viewerBody.append(frame, link)

  } else if (file.kind === 'table') {
    viewerBody.append(buildTable(parseCsv(await file.blob.text())))

  } else {
    const pre = document.createElement('pre')
    pre.textContent = await file.blob.text()
    viewerBody.append(pre)
  }

  if (!viewer.open) viewer.showModal()
}

viewer.addEventListener('close', clearViewer)
$('#viewer-close').addEventListener('click', () => viewer.close())

// ---------------------------------------------------------------------------
// Upload menu
// ---------------------------------------------------------------------------

async function refreshList() {
  const files = await listFiles()
  list.replaceChildren()

  if (files.length === 0) {
    const empty = document.createElement('li')
    empty.textContent = 'No files yet.'
    list.appendChild(empty)
    return
  }

  for (const file of files) {
    const li = document.createElement('li')

    const label = document.createElement('span')
    label.textContent = `${file.name} · ${file.kind}`

    const show = document.createElement('button')
    show.type = 'button'
    show.className = 'secondary'
    show.textContent = 'Show'
    show.addEventListener('click', () => showFile(file))

    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary'
    remove.textContent = 'Delete'
    remove.addEventListener('click', async () => {
      await deleteFile(file.id)
      refreshList()
    })

    li.append(label, show, remove)
    list.appendChild(li)
  }
}

// Each menu button opens the file picker, filtered to one kind of file.
for (const button of document.querySelectorAll('[data-accept]')) {
  button.addEventListener('click', () => {
    fileInput.accept = button.dataset.accept
    fileInput.click()
  })
}

fileInput.addEventListener('change', async () => {
  if (!fileInput.files.length) return

  const several = fileInput.files.length > 1
  const hadName = nameInput.value.trim() !== ''

  try {
    const { added, problems } = await addFiles(fileInput.files, nameInput.value)

    const parts = []
    if (added.length) parts.push(`Saved as: ${added.join(', ')}.`)
    if (problems.length) parts.push(`${problems.join('. ')}.`)
    if (several && hadName) parts.push('The name was ignored because several files were chosen.')
    status.textContent = parts.join(' ')

    if (added.length) nameInput.value = ''
  } catch (error) {
    status.textContent = `Could not save: ${error.message}`
  } finally {
    fileInput.value = '' // so choosing the same file again still fires "change"
    refreshList()
  }
})

$('#btn-files').addEventListener('click', () => {
  status.textContent = ''
  refreshList()
  menu.showModal()
})

$('#files-close').addEventListener('click', () => menu.close())