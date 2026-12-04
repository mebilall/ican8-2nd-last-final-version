// Port of the converter app's lib/batch-export.ts.
export function uniqueNames(items) {
  const counts = new Map()
  return items.map((item) => {
    const base = item.name || 'icon'
    const count = (counts.get(base) ?? 0) + 1
    counts.set(base, count)
    return { ...item, name: count === 1 ? base : `${base}-${count}` }
  })
}

const escapeAttr = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/**
 * Lays traced SVGs out in a grid inside one SVG document. Figma turns pasted SVG markup
 * into vector layers, and each icon lands as its own group named after the icon.
 */
export function combineSvgsForFigma(items, { columns = 6, gap = 48 } = {}) {
  const parser = new DOMParser()
  let maxCell = 0
  const parsed = uniqueNames(items).flatMap(({ name, svg }) => {
    const root = parser.parseFromString(svg, 'image/svg+xml').documentElement
    if (root.nodeName !== 'svg') return []
    const [minX, minY, vbWidth, vbHeight] = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
    const width = Number.parseFloat(root.getAttribute('width') ?? '') || vbWidth || 512
    const height = Number.parseFloat(root.getAttribute('height') ?? '') || vbHeight || 512
    maxCell = Math.max(maxCell, width, height)
    return [
      {
        name,
        inner: root.innerHTML,
        width,
        height,
        minX: minX || 0,
        minY: minY || 0,
        vbWidth: vbWidth || width,
        vbHeight: vbHeight || height,
      },
    ]
  })
  if (!parsed.length) return ''

  const cols = Math.min(columns, parsed.length)
  const rows = Math.ceil(parsed.length / cols)
  const parts = parsed.map((icon, index) => {
    const x = (index % cols) * (maxCell + gap)
    const y = Math.floor(index / cols) * (maxCell + gap)
    const sx = icon.width / icon.vbWidth
    const sy = icon.height / icon.vbHeight
    return `<g id="${escapeAttr(icon.name)}" transform="translate(${x} ${y}) scale(${sx} ${sy}) translate(${-icon.minX} ${-icon.minY})">${icon.inner}</g>`
  })

  const totalWidth = cols * maxCell + (cols - 1) * gap
  const totalHeight = rows * maxCell + (rows - 1) * gap
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}">${parts.join('')}</svg>`
}
