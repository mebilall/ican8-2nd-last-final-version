const OFFSCREEN_PATH = 'offscreen.html'
let creatingOffscreen = null

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  })
  if (contexts.length) return
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['WORKERS', 'CLIPBOARD'],
      justification: 'Convert Icons8 icons to SVG in a worker and copy them to the clipboard for Figma.',
    })
    .finally(() => {
      creatingOffscreen = null
    })
  await creatingOffscreen
}

async function toOffscreen(message) {
  await ensureOffscreen()
  return chrome.runtime.sendMessage(message)
}

function setBadge(tabId, count) {
  chrome.action.setBadgeText({ tabId, text: count > 0 ? String(count) : '' })
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#3b4fe0' })
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case 'bilal:selection': {
      const links = Array.isArray(message.links) ? message.links : []
      if (sender.tab?.id) setBadge(sender.tab.id, links.length)
      // Start converting as soon as icons are selected, so copying is instant later.
      if (links.length) toOffscreen({ type: 'offscreen:prefetch', links }).catch(() => {})
      return
    }
    case 'bilal:convert':
      toOffscreen({ type: 'offscreen:convert', links: message.links ?? [], copy: !!message.copy })
        .then(sendResponse)
        .catch((error) => sendResponse({ error: error.message }))
      return true
    case 'bilal:copy-text':
      toOffscreen({ type: 'offscreen:copy', text: message.text ?? '' })
        .then(sendResponse)
        .catch((error) => sendResponse({ error: error.message }))
      return true
  }
})

const COMMAND_MESSAGES = {
  'copy-selected-svg': 'bilal:copy-svg',
  'copy-selected-links': 'bilal:copy',
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  const type = COMMAND_MESSAGES[command]
  if (!type) return
  const target = tab?.id ? tab : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
  if (!target?.id) return
  try {
    await chrome.tabs.sendMessage(target.id, { type })
  } catch {
    // Not an Icons8 tab — nothing to copy.
  }
})
