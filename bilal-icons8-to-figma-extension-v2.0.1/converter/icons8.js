// Port of the converter app's lib/icons8.ts + lib/links.ts.
// Icons8 links resolve to a large (1100px) PNG on img.icons8.com, which is then traced to SVG.
export const TARGET_SIZE = '1100'
export const MAX_LINKS = 100

const CDN_HOST = 'img.icons8.com'
const SITE_HOSTS = new Set(['icons8.com', 'www.icons8.com'])
const ICON_HOSTS = new Set([...SITE_HOSTS, CDN_HOST])
const URL_PATTERN = /https?:\/\/[^\s"'<>,;]+/gi
const ID_IN_PATH = /\/icon\/(?:set\/[^/]+\/)?([A-Za-z0-9_-]+)/

export class Icons8Error extends Error {}

export function iconIdFrom(link) {
  try {
    const url = new URL(link)
    return url.searchParams.get('id') ?? (ICON_HOSTS.has(url.hostname) ? url.pathname.match(ID_IN_PATH)?.[1] : null) ?? null
  } catch {
    return null
  }
}

export function linkKey(link) {
  const id = iconIdFrom(link)
  if (id) return `id:${id}`
  try {
    const url = new URL(link)
    return `${url.hostname}${url.pathname}${url.search}`
  } catch {
    return link
  }
}

/** Pulls every Icons8 link out of free-form text (newlines, spaces, commas — anything goes). */
export function extractIconLinks(text) {
  const seen = new Set()
  const links = []
  for (const match of String(text || '').matchAll(URL_PATTERN)) {
    let url
    try {
      url = new URL(match[0].replace(/[).\]]+$/, ''))
    } catch {
      continue
    }
    if (!ICON_HOSTS.has(url.hostname)) continue
    const link = url.toString()
    const key = linkKey(link)
    if (seen.has(key)) continue
    seen.add(key)
    links.push(link)
  }
  return links.slice(0, MAX_LINKS)
}

export function nameFromLink(link) {
  try {
    const url = new URL(link)
    const parts = url.pathname
      .split('/')
      .filter((p) => p && p !== 'icon' && p !== 'icons' && p !== 'set' && !/^\d+x?$/.test(p))
    const candidate = parts.at(-1)?.replace(/\.[a-z]+$/i, '').replace(/[^a-z0-9-_]+/gi, '-')
    if (candidate && candidate !== iconIdFrom(link)) return candidate
    return `icon-${iconIdFrom(link) ?? 'icons8'}`
  } catch {
    return 'icon'
  }
}

/** Small preview shown while the full-size icon is being traced. */
export function thumbnailUrl(link) {
  const id = iconIdFrom(link)
  if (id) return `https://${CDN_HOST}/?size=96&id=${encodeURIComponent(id)}&format=png`
  try {
    return new URL(link).hostname === CDN_HOST ? link : ''
  } catch {
    return ''
  }
}

function cdnUrlById(id) {
  return `https://${CDN_HOST}/?size=${TARGET_SIZE}&id=${encodeURIComponent(id)}&format=png`
}

function upscaleCdnUrl(url) {
  if (url.searchParams.has('id')) {
    url.searchParams.set('size', TARGET_SIZE)
    url.searchParams.set('format', 'png')
    return url.toString()
  }
  // Legacy path form: /{style}/{size}/{name}.png
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length >= 3 && /^\d+x?$/.test(parts[1])) {
    parts[1] = parts[1].endsWith('x') ? '100x' : TARGET_SIZE
  }
  const last = parts.length - 1
  if (last >= 0 && !/\.png$/i.test(parts[last])) {
    parts[last] = `${parts[last].replace(/\.[a-z]+$/i, '')}.png`
  }
  url.pathname = `/${parts.join('/')}`
  return url.toString()
}

async function scrapeFirstIcon(pageUrl) {
  const res = await fetch(pageUrl, { headers: { Accept: 'text/html' } })
  if (!res.ok) return null
  const html = await res.text()
  const match = html.match(/(?:src|content)="(https:\/\/img\.icons8\.com[^"]+)"/)
  return match ? upscaleCdnUrl(new URL(match[1].replace(/&amp;/g, '&'))) : null
}

export async function resolveIcons8Link(input) {
  let url
  try {
    url = new URL(String(input).trim())
  } catch {
    throw new Icons8Error('That does not look like a valid link.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Icons8Error('Only http(s) links are supported.')
  }
  url.protocol = 'https:'

  if (url.hostname === CDN_HOST) {
    return { pngUrl: upscaleCdnUrl(url), name: nameFromLink(url.toString()) }
  }
  if (!SITE_HOSTS.has(url.hostname)) {
    throw new Icons8Error('Paste a link from icons8.com or img.icons8.com.')
  }

  const id = iconIdFrom(url.toString())
  if (id) return { pngUrl: cdnUrlById(id), name: nameFromLink(url.toString()) }

  const scraped = await scrapeFirstIcon(url.toString())
  if (scraped) return { pngUrl: scraped, name: nameFromLink(url.toString()) }

  throw new Icons8Error('Could not find an icon on that page. Open a single icon and copy its link.')
}

export async function fetchIconPng(pngUrl) {
  const url = new URL(pngUrl)
  if (url.protocol !== 'https:' || url.hostname !== CDN_HOST) {
    throw new Icons8Error('Blocked non-Icons8 image host.')
  }
  const res = await fetch(url, { credentials: 'omit' })
  const type = res.headers.get('content-type') ?? ''
  if (!res.ok || !type.startsWith('image/png')) {
    throw new Icons8Error(`Icons8 did not return a PNG (status ${res.status}).`)
  }
  return res.blob()
}
