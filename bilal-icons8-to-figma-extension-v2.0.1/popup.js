import { extractIconLinks, linkKey, nameFromLink, thumbnailUrl } from './converter/icons8.js'
import { combineSvgsForFigma } from './converter/combine.js'

const $ = (id) => document.getElementById(id)
const statusEl = $('status')
const selectionEl = $('selection')
const selectionEmptyEl = $('selection-empty')
const selectionCountEl = $('selection-count')
const copySelectionEl = $('copy-selection')
const copyLinksEl = $('copy-links')
const pasteEl = $('paste')
const pasteActionsEl = $('paste-actions')
const copyPasteEl = $('copy-paste')
const clearPasteEl = $('clear-paste')
const autoCopyEl = $('auto-copy')
const settingsEl = $('settings')
const converterEl = $('converter')

const PASTE_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V'
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`
const BADGE_READY =
  '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'
const BADGE_ERROR =
  '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"><path d="M12 5v8"/><path d="M12 19h.01"/></svg>'

function setStatus(text, tone = 'info') {
  statusEl.textContent = text
  statusEl.dataset.tone = tone
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const response = await chrome.runtime.sendMessage({ type: 'bilal:copy-text', text }).catch(() => null)
    return !!response?.copied
  }
}

function flashButton(button, label) {
  const original = button.dataset.label ?? button.textContent
  button.dataset.label = original
  button.textContent = label
  button.dataset.done = 'true'
  clearTimeout(button._timer)
  button._timer = setTimeout(() => {
    button.textContent = button.dataset.label
    delete button.dataset.done
  }, 1600)
}

/** A list of icons shown as tiles, converted through the background engine. */
function createBatch(grid) {
  const items = new Map()

  function paint(item) {
    item.el.dataset.status = item.status
    item.el.style.setProperty('--p', String(item.progress ?? 0))
    const label =
      item.status === 'ready'
        ? `${item.name} — click to copy for Figma`
        : item.status === 'error'
          ? `${item.name} — ${item.error}`
          : `${item.name} — converting…`
    item.button.title = label
    item.srLabel.textContent = label
    item.badge.innerHTML = item.status === 'error' ? BADGE_ERROR : BADGE_READY
  }

  function tile(link) {
    const el = document.createElement('li')
    el.className = 'tile'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'tile__btn'
    const img = document.createElement('img')
    img.alt = ''
    img.loading = 'lazy'
    img.src = thumbnailUrl(link) || 'icons/icon-48.png'
    const bar = document.createElement('span')
    bar.className = 'tile__bar'
    bar.setAttribute('aria-hidden', 'true')
    const badge = document.createElement('span')
    badge.className = 'tile__badge'
    badge.setAttribute('aria-hidden', 'true')
    const srLabel = document.createElement('span')
    srLabel.className = 'sr-only'
    button.append(img, bar, badge, srLabel)
    el.append(button)
    return { el, button, srLabel, badge, img }
  }

  async function copyOne(item) {
    if (item.status !== 'ready') {
      setStatus(item.status === 'error' ? item.error : `${item.name} is still converting…`, item.status === 'error' ? 'error' : 'info')
      return
    }
    const ok = await copyText(combineSvgsForFigma([item]))
    for (const other of items.values()) delete other.el.dataset.copied
    if (ok) item.el.dataset.copied = 'true'
    setStatus(ok ? `Copied “${item.name}” — press ${PASTE_KEY} in Figma.` : 'Clipboard is blocked.', ok ? 'success' : 'error')
  }

  return {
    items,
    get links() {
      return [...items.values()].map((item) => item.link)
    },
    setLinks(links) {
      items.clear()
      grid.replaceChildren()
      for (const link of links) {
        const key = linkKey(link)
        if (items.has(key)) continue
        const parts = tile(link)
        const item = { key, link, name: nameFromLink(link), status: 'queued', progress: 0, ...parts }
        parts.button.addEventListener('click', () => copyOne(item))
        items.set(key, item)
        grid.append(parts.el)
        paint(item)
      }
      grid.hidden = items.size === 0
    },
    update(update) {
      const item = items.get(update.key)
      if (!item || item.status === 'ready') return
      Object.assign(item, {
        status: update.status,
        progress: update.progress ?? item.progress,
        name: update.name ?? item.name,
        svg: update.svg ?? item.svg,
        error: update.error,
      })
      paint(item)
    },
    async run({ copy }) {
      const links = this.links
      if (!links.length) return null
      const result = await chrome.runtime.sendMessage({ type: 'bilal:convert', links, copy })
      if (result?.error) throw new Error(result.error)
      for (const outcome of result.items ?? []) {
        const item = items.get(outcome.key)
        if (!item) continue
        Object.assign(item, {
          status: outcome.status,
          progress: 1,
          name: outcome.name ?? item.name,
          svg: outcome.svg,
          error: outcome.error,
        })
        paint(item)
      }
      if (copy && result.combined && !result.copied) result.copied = await copyText(result.combined)
      return result
    },
  }
}

const selection = createBatch($('selection-grid'))
const pasted = createBatch($('paste-grid'))
let selectionResult = null
let pastedResult = null

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'bilal:progress') return
  selection.update(message)
  pasted.update(message)
})

function reportCopy(result, total) {
  if (!result?.combined) {
    const firstError = result?.items?.find((item) => item.error)?.error
    setStatus(firstError ?? 'Could not convert those icons.', 'error')
    return
  }
  if (!result.copied) {
    setStatus('Converted, but the clipboard is blocked. Click “Copy” to try again.', 'error')
    return
  }
  const failed = total - result.readyCount
  setStatus(
    `Copied ${plural(result.readyCount, 'SVG')}${failed ? ` (${failed} failed)` : ''} — press ${PASTE_KEY} in Figma.`,
    failed ? 'info' : 'success',
  )
}

async function convertSelection({ copy }) {
  const total = selection.items.size
  if (!total) return
  copySelectionEl.disabled = true
  copySelectionEl.textContent = `Preparing ${plural(total, 'SVG')}…`
  try {
    selectionResult = await selection.run({ copy })
    if (copy) {
      reportCopy(selectionResult, total)
      if (selectionResult?.copied) flashButton(copySelectionEl, 'Copied — paste in Figma')
    } else {
      setStatus(`${plural(selectionResult?.readyCount ?? 0, 'icon')} ready — click Copy for Figma.`)
    }
  } catch (error) {
    setStatus(error.message, 'error')
  } finally {
    copySelectionEl.disabled = false
    if (!copySelectionEl.dataset.done) copySelectionEl.textContent = selectionLabel()
  }
}

const selectionLabel = () => {
  const count = selection.items.size
  return count === 1 ? 'Copy for Figma' : `Copy ${count} for Figma`
}

async function loadSelection(autoCopy) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const onIcons8 = tab?.url && /^https:\/\/(www\.)?icons8\.com\//.test(tab.url)
  let links = []
  if (onIcons8) {
    try {
      links = (await chrome.tabs.sendMessage(tab.id, { type: 'bilal:get-selection' }))?.links ?? []
    } catch {
      selectionEmptyEl.textContent = 'Reload the Icons8 tab to activate the extension.'
      selectionEmptyEl.hidden = false
      setStatus('Paste links below, or reload Icons8.')
      return
    }
  }

  if (!links.length) {
    selectionEmptyEl.textContent = onIcons8
      ? 'No icons selected yet. Select icons on the grid and they’ll show up here.'
      : 'Open icons8.com and select icons — they’ll show up here automatically.'
    selectionEmptyEl.hidden = false
    setStatus('Paste Icons8 links below to copy them for Figma.')
    pasteEl.focus()
    return
  }

  selection.setLinks(links)
  selectionEl.hidden = false
  selectionCountEl.textContent = plural(links.length, 'icon')
  copySelectionEl.textContent = selectionLabel()
  setStatus(autoCopy ? `Copying ${plural(links.length, 'icon')} for Figma…` : `${plural(links.length, 'icon')} selected.`)
  copySelectionEl.focus()
  await convertSelection({ copy: autoCopy })
}

copySelectionEl.addEventListener('click', async () => {
  if (selectionResult?.combined && selectionResult.readyCount === selection.items.size) {
    const ok = await copyText(selectionResult.combined)
    reportCopy({ ...selectionResult, copied: ok }, selection.items.size)
    if (ok) flashButton(copySelectionEl, 'Copied — paste in Figma')
    return
  }
  convertSelection({ copy: true })
})

copyLinksEl.addEventListener('click', async () => {
  const ok = await copyText(selection.links.join('\n'))
  setStatus(ok ? `Copied ${plural(selection.items.size, 'link')}.` : 'Clipboard is blocked.', ok ? 'success' : 'error')
  if (ok) flashButton(copyLinksEl, 'Copied')
})

let pasteTimer = null
let lastPastedKey = ''

async function handlePaste() {
  const links = extractIconLinks(pasteEl.value)
  const key = links.map(linkKey).join('|')
  if (!pasteEl.value.trim()) {
    lastPastedKey = ''
    pasted.setLinks([])
    pasteActionsEl.hidden = true
    return
  }
  if (!links.length) {
    setStatus('No Icons8 links found. Paste links from icons8.com or img.icons8.com.', 'error')
    return
  }
  if (key === lastPastedKey) return
  lastPastedKey = key
  pasted.setLinks(links)
  pasteActionsEl.hidden = false
  copyPasteEl.disabled = true
  setStatus(`Converting ${plural(links.length, 'icon')}…`)
  try {
    pastedResult = await pasted.run({ copy: true })
    if (key !== lastPastedKey) return
    reportCopy(pastedResult, links.length)
  } catch (error) {
    setStatus(error.message, 'error')
  } finally {
    copyPasteEl.disabled = false
  }
}

pasteEl.addEventListener('paste', () => {
  // Let the pasted text land in the field first, then convert immediately.
  clearTimeout(pasteTimer)
  pasteTimer = setTimeout(handlePaste, 0)
})
pasteEl.addEventListener('input', () => {
  clearTimeout(pasteTimer)
  pasteTimer = setTimeout(handlePaste, 400)
})

copyPasteEl.addEventListener('click', async () => {
  if (!pastedResult?.combined) return handlePaste()
  const ok = await copyText(pastedResult.combined)
  reportCopy({ ...pastedResult, copied: ok }, pasted.items.size)
  if (ok) flashButton(copyPasteEl, 'Copied')
})

clearPasteEl.addEventListener('click', () => {
  pasteEl.value = ''
  lastPastedKey = ''
  pastedResult = null
  pasted.setLinks([])
  pasteActionsEl.hidden = true
  pasteEl.focus()
})

autoCopyEl.addEventListener('change', () => {
  chrome.storage.sync.set({ autoCopy: autoCopyEl.checked })
})

settingsEl.addEventListener('submit', async (event) => {
  event.preventDefault()
  const value = converterEl.value.trim()
  if (value) {
    try {
      const url = new URL(value)
      if (!/^https?:$/.test(url.protocol)) throw new Error()
    } catch {
      setStatus('Enter a full URL, like https://my-app.vercel.app', 'error')
      return
    }
  }
  await chrome.storage.sync.set({ converterUrl: value })
  setStatus(value ? 'Converter URL saved.' : 'Converter URL cleared.', 'success')
})

chrome.storage.sync.get({ converterUrl: '', autoCopy: true }, (settings) => {
  converterEl.value = settings.converterUrl || ''
  autoCopyEl.checked = settings.autoCopy !== false
  loadSelection(autoCopyEl.checked)
})
