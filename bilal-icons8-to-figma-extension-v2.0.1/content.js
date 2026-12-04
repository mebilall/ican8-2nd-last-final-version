;(() => {
  const BRIDGE = 'bilal-icons8-bridge'
  const CONTENT = 'bilal-icons8-content'
  const ORIGIN = 'https://icons8.com'
  const SELECTED_TILE = 'a.app-grid-icon--is-selected[href*="/icon/"]'
  const SELECTED_BAR = '.selected-bar'
  const PAGE_ICON = /^\/icon\/(?!set\/)([A-Za-z0-9_-]+)(?:\/([^/?#]+))?/

  let storeIcons = null
  let converterUrl = ''
  let root = null
  let figmaButton = null
  let copyButton = null
  let openButton = null
  let lastRenderKey = ''
  let lastSentKey = ''
  let flashTimer = null
  let renderQueued = false
  let busy = false

  const svgIcon = (body, width = 2) =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
  const ICON_FIGMA = svgIcon(
    '<path d="M12 2H8.5a3.5 3.5 0 0 0 0 7H12z"/><path d="M12 2h3.5a3.5 3.5 0 0 1 0 7H12z"/><path d="M12 9H8.5a3.5 3.5 0 0 0 0 7H12z"/><circle cx="15.5" cy="12.5" r="3.5"/><path d="M12 16H8.5a3.5 3.5 0 1 0 3.5 3.5z"/>',
  )
  const ICON_LINK = svgIcon(
    '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  )
  const ICON_CHECK = svgIcon('<path d="M20 6 9 17l-5-5"/>', 2.4)
  const ICON_OPEN = svgIcon(
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  )
  const SPINNER = '<span class="bilal-spinner" aria-hidden="true"></span>'

  const slugify = (value) =>
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')

  const domSelection = () =>
    [...document.querySelectorAll(SELECTED_TILE)].map((tile) => {
      const url = new URL(tile.getAttribute('href'), ORIGIN)
      return { id: tile.dataset.icon || url.pathname, link: `${ORIGIN}${url.pathname}` }
    })

  // When nothing is multi-selected but an icon page/modal is open, use that icon.
  function pageIcon() {
    const match = location.pathname.match(PAGE_ICON)
    if (!match) return null
    return { id: match[1], link: `${ORIGIN}/icon/${match[1]}/${match[2] || 'icon'}` }
  }

  function getSelectedLinks() {
    const links = new Map()
    for (const icon of storeIcons ?? []) {
      links.set(icon.id, `${ORIGIN}/icon/${encodeURIComponent(icon.id)}/${slugify(icon.slug) || 'icon'}`)
    }
    for (const icon of domSelection()) {
      if (!links.has(icon.id)) links.set(icon.id, icon.link)
    }
    if (!links.size) {
      const current = pageIcon()
      if (current) links.set(current.id, current.link)
    }
    return [...links.values()]
  }

  const send = (message) => {
    try {
      return chrome.runtime.sendMessage(message)
    } catch {
      // The extension was reloaded; this old content script can no longer reach it.
      return Promise.reject(new Error('Extension was updated — reload this tab.'))
    }
  }

  async function writeClipboard(text) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Shortcut copies can arrive without page focus; let the extension copy instead.
    }
    const response = await send({ type: 'bilal:copy-text', text })
    if (!response?.copied) throw new Error('Clipboard is blocked on this page.')
  }

  function toast(text, tone = 'info') {
    let el = document.getElementById('bilal-toast')
    if (!el) {
      el = document.createElement('div')
      el.id = 'bilal-toast'
      el.className = 'bilal-toast'
      el.setAttribute('role', 'status')
      el.setAttribute('aria-live', 'polite')
      document.documentElement.appendChild(el)
    }
    el.textContent = text
    el.dataset.tone = tone
    el.classList.add('bilal-toast--visible')
    clearTimeout(el._hideTimer)
    el._hideTimer = setTimeout(() => el.classList.remove('bilal-toast--visible'), 3200)
  }

  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

  function flash(button, html) {
    button.classList.add('bilal-copy__btn--done')
    button.innerHTML = html
    clearTimeout(flashTimer)
    flashTimer = setTimeout(() => {
      figmaButton?.classList.remove('bilal-copy__btn--done')
      copyButton?.classList.remove('bilal-copy__btn--done')
      lastRenderKey = ''
      render()
    }, 1800)
  }

  async function copyForFigma() {
    if (busy) return 0
    const links = getSelectedLinks()
    if (!links.length) {
      toast('Select some icons first.')
      return 0
    }
    busy = true
    if (figmaButton) {
      figmaButton.innerHTML = `${SPINNER}<span>Preparing ${plural(links.length, 'SVG')}…</span>`
      figmaButton.setAttribute('aria-busy', 'true')
    }
    try {
      const result = await send({ type: 'bilal:convert', links, copy: true })
      if (result?.error) throw new Error(result.error)
      if (!result?.combined) {
        throw new Error(result?.items?.find((item) => item.error)?.error ?? 'Could not convert those icons.')
      }
      if (!result.copied) await writeClipboard(result.combined)
      const failed = links.length - result.readyCount
      toast(
        failed
          ? `Copied ${plural(result.readyCount, 'SVG')} (${failed} failed) — press Ctrl+V in Figma.`
          : `Copied ${plural(result.readyCount, 'SVG')} — press Ctrl+V in Figma.`,
        failed ? 'warn' : 'success',
      )
      if (figmaButton) flash(figmaButton, `${ICON_CHECK}<span>Copied — paste in Figma</span>`)
      return result.readyCount
    } catch (error) {
      toast(error.message, 'error')
      lastRenderKey = ''
      return 0
    } finally {
      busy = false
      figmaButton?.removeAttribute('aria-busy')
      if (!figmaButton?.classList.contains('bilal-copy__btn--done')) {
        lastRenderKey = ''
        scheduleRender()
      }
    }
  }

  async function copyLinks() {
    const links = getSelectedLinks()
    if (!links.length) {
      toast('Select some icons first.')
      return 0
    }
    await writeClipboard(links.join('\n'))
    toast(`Copied ${plural(links.length, 'link')}.`, 'success')
    if (copyButton) flash(copyButton, `${ICON_CHECK}<span>Copied</span>`)
    return links.length
  }

  async function openInConverter() {
    const links = getSelectedLinks()
    if (!links.length) return toast('Select some icons first.')
    if (!converterUrl) return toast('Set your converter URL in the extension settings.')
    await writeClipboard(links.join('\n')).catch(() => {})
    const target = new URL(converterUrl)
    target.searchParams.set('links', links.join('\n'))
    window.open(target.toString(), '_blank', 'noopener')
  }

  function makeButton(className, onClick) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = className
    button.addEventListener('click', () => onClick().catch((error) => toast(error.message, 'error')))
    return button
  }

  function buildRoot() {
    root = document.createElement('div')
    root.className = 'bilal-copy'
    root.dataset.bilal = 'true'
    for (const type of ['pointerdown', 'mousedown', 'click', 'keydown']) {
      // Keep Icons8 from treating clicks on our buttons as "click outside → clear selection".
      root.addEventListener(type, (event) => event.stopPropagation())
    }

    figmaButton = makeButton('bilal-copy__btn', copyForFigma)
    figmaButton.title = 'Copy as editable SVG vectors (Alt+Shift+F), then paste in Figma'

    copyButton = makeButton('bilal-copy__btn bilal-copy__btn--ghost', copyLinks)
    copyButton.title = 'Copy the icon links (Alt+Shift+C)'

    openButton = makeButton('bilal-copy__btn bilal-copy__btn--ghost', openInConverter)
    openButton.title = 'Open the selected icons in your converter app'
    openButton.innerHTML = `${ICON_OPEN}<span>App</span>`

    root.append(figmaButton, copyButton, openButton)
  }

  function render() {
    renderQueued = false
    const links = getSelectedLinks()
    const count = links.length

    const sentKey = links.join('|')
    if (sentKey !== lastSentKey) {
      lastSentKey = sentKey
      send({ type: 'bilal:selection', links }).catch(() => {})
    }

    if (!count) {
      root?.remove()
      lastRenderKey = ''
      return
    }

    if (!root) buildRoot()
    const bar = document.querySelector(SELECTED_BAR)
    const host = bar ?? document.body
    if (root.parentElement !== host) host.appendChild(root)
    root.classList.toggle('bilal-copy--floating', !bar)
    openButton.hidden = !converterUrl

    const key = `${count}|${!!bar}|${!!converterUrl}`
    const flashing = figmaButton.classList.contains('bilal-copy__btn--done') || copyButton.classList.contains('bilal-copy__btn--done')
    if (key === lastRenderKey || flashing || busy) return
    lastRenderKey = key
    figmaButton.innerHTML = `${ICON_FIGMA}<span>${count === 1 ? 'Copy for Figma' : `Copy ${count} for Figma`}</span>`
    figmaButton.setAttribute('aria-label', `Copy ${plural(count, 'selected icon')} as SVG for Figma`)
    copyButton.innerHTML = `${ICON_LINK}<span>Links</span>`
    copyButton.setAttribute('aria-label', `Copy ${plural(count, 'link')}`)
  }

  const scheduleRender = () => {
    if (renderQueued) return
    renderQueued = true
    requestAnimationFrame(render)
  }

  new MutationObserver((mutations) => {
    if (mutations.every((m) => root && root.contains(m.target))) return
    scheduleRender()
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })

  // Icons8 is a single-page app: catch icon pages opened without a full reload.
  let lastPath = location.pathname
  setInterval(() => {
    if (location.pathname === lastPath) return
    lastPath = location.pathname
    scheduleRender()
  }, 500)

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== BRIDGE) return
    if (event.data.type === 'selection' && Array.isArray(event.data.icons)) {
      storeIcons = event.data.icons
      scheduleRender()
    }
  })

  chrome.storage.sync.get({ converterUrl: '' }, (settings) => {
    converterUrl = settings.converterUrl || ''
    lastRenderKey = ''
    scheduleRender()
  })
  chrome.storage.onChanged.addListener((changes) => {
    if (!changes.converterUrl) return
    converterUrl = changes.converterUrl.newValue || ''
    lastRenderKey = ''
    scheduleRender()
  })

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'bilal:get-selection') {
      sendResponse({ links: getSelectedLinks() })
      return
    }
    if (message?.type === 'bilal:copy') {
      copyLinks()
        .then((count) => sendResponse({ count }))
        .catch((error) => sendResponse({ error: error.message }))
      return true
    }
    if (message?.type === 'bilal:copy-svg') {
      copyForFigma().then((count) => sendResponse({ count }))
      return true
    }
  })

  window.postMessage({ source: CONTENT, type: 'request' }, location.origin)
  scheduleRender()
})()
