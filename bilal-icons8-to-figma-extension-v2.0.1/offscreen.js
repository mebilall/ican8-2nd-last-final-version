// Hidden extension page that runs the same pipeline as the converter app:
// Icons8 link -> 1100px PNG -> color trace (potrace + svgo in a worker) -> Figma-ready SVG.
// It stays alive in the background, so converted icons remain cached between popup opens.
import { fetchIconPng, linkKey, nameFromLink, resolveIcons8Link } from './converter/icons8.js'
import { combineSvgsForFigma } from './converter/combine.js'

// Tracing is CPU-heavy (one worker per icon), so a small pool keeps the browser responsive.
const CONCURRENCY = 3
const CACHE_LIMIT = 400

const jobs = new Map()
const waiting = []
let active = 0

const broadcast = (update) => chrome.runtime.sendMessage({ type: 'bilal:progress', ...update }).catch(() => {})

async function readPixels(png) {
  const bitmap = await createImageBitmap(png)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not supported in this browser.')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { width, height, pixels: data }
}

async function traceImage(png, onProgress) {
  const request = await readPixels(png)
  const worker = new Worker(chrome.runtime.getURL('trace-worker.js'), { type: 'module' })
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') return onProgress(data.processed / data.total)
      worker.terminate()
      if (data.type === 'done') resolve({ svg: data.svg, colors: data.colors })
      else reject(new Error(data.message))
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message || 'Tracing worker crashed.'))
    }
    worker.postMessage(request, [request.pixels.buffer])
  })
}

function acquireSlot() {
  if (active < CONCURRENCY) {
    active += 1
    return Promise.resolve()
  }
  return new Promise((resolve) => waiting.push(resolve))
}

function releaseSlot() {
  const next = waiting.shift()
  if (next) next()
  else active -= 1
}

async function runConversion(link, key) {
  await acquireSlot()
  let lastSent = 0
  try {
    broadcast({ key, status: 'fetching', progress: 0 })
    const { pngUrl, name } = await resolveIcons8Link(link)
    const png = await fetchIconPng(pngUrl)
    broadcast({ key, status: 'tracing', progress: 0, name })
    const { svg, colors } = await traceImage(png, (progress) => {
      const now = Date.now()
      if (now - lastSent < 120) return
      lastSent = now
      broadcast({ key, status: 'tracing', progress, name })
    })
    if (colors === 0) throw new Error('No visible shapes found in that icon.')
    broadcast({ key, status: 'ready', progress: 1, name, svg })
    return { key, link, name, svg, colors, status: 'ready' }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Conversion failed.'
    broadcast({ key, status: 'error', error: message })
    throw new Error(message)
  } finally {
    releaseSlot()
  }
}

function convert(link) {
  const key = linkKey(link)
  const existing = jobs.get(key)
  if (existing) return existing

  const job = runConversion(link, key).catch((error) => {
    // Let a failed icon be retried next time instead of caching the error.
    jobs.delete(key)
    throw error
  })
  jobs.set(key, job)
  if (jobs.size > CACHE_LIMIT) jobs.delete(jobs.keys().next().value)
  return job
}

function copyText(text) {
  const textarea = document.getElementById('clipboard')
  textarea.value = text
  textarea.select()
  const ok = document.execCommand('copy')
  textarea.value = ''
  return ok
}

async function convertMany(links, { copy = false } = {}) {
  const settled = await Promise.allSettled(links.map((link) => convert(link)))
  const items = settled.map((outcome, index) =>
    outcome.status === 'fulfilled'
      ? outcome.value
      : {
          key: linkKey(links[index]),
          link: links[index],
          name: nameFromLink(links[index]),
          status: 'error',
          error: outcome.reason?.message ?? 'Conversion failed.',
        },
  )
  const ready = items.filter((item) => item.status === 'ready')
  const combined = ready.length ? combineSvgsForFigma(ready) : ''
  const copied = copy && combined ? copyText(combined) : false
  return { items, combined, copied, readyCount: ready.length }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message?.type) {
    case 'offscreen:prefetch':
      for (const link of message.links ?? []) convert(link).catch(() => {})
      sendResponse({ ok: true })
      return
    case 'offscreen:convert':
      convertMany(message.links ?? [], { copy: !!message.copy })
        .then(sendResponse)
        .catch((error) => sendResponse({ error: error.message }))
      return true
    case 'offscreen:copy':
      sendResponse({ copied: copyText(String(message.text ?? '')) })
      return
  }
})
