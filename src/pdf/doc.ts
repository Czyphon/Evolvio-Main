// Lays out a report: headings, lists, tables and a drawing of a graph, on as many pages as it takes. The logo is on every page.

import { heightOf, arrange, HEAD, portAt, WIDTH, type GraphEdge, type GraphNode, type Point } from '../graph/arrange.ts'
import { LOGO_RATIO, Page, Pdf, widthOf, wrap, type Font } from './pdf.ts'

/** The site's light colors. */
export const INK = { text: '#0e1624', soft: '#475569', faint: '#647285', line: '#cbd5df', rule: '#e6ebf0', go: '#037183', tint: '#f4f7f9', warm: '#b55e00' }
const MARGIN = 48, TOP = 84, BOTTOM = 52, GAP = 1.42
/** The widest page that text is still pleasant to read across. */
const READABLE = 920

export interface CellText { text: string; font?: Font; color?: string }
export type Cell = string | CellText
export interface Column { head: string; /** Its part of the width, next to the others. */ share: number; right?: boolean }

export class Doc {
  private readonly pdf = new Pdf()
  private page: Page
  private y = 0
  private readonly title: string
  private readonly kind: string

  constructor(title: string, kind: string, subtitle = '') {
    this.title = title
    this.kind = kind
    this.page = this.pdf.page()
    this.page.logo(MARGIN, 40, 176)
    this.y = 40 + 176 / LOGO_RATIO + 30
    this.text(kind, { size: 10.5, color: INK.go, gap: 3 })
    this.text(title, { font: 'bold', size: 21, gap: 6 })
    if (subtitle) this.text(subtitle, { size: 10.5, color: INK.soft, gap: 10 })
  }
  private get width() { return this.page.width - MARGIN * 2 }
  private get end() { return this.page.height - BOTTOM }
  private next(width?: number, height?: number) {
    this.page = this.pdf.page(width, height)
    this.page.logo(MARGIN, 32, 96)
    const note = widthOf(this.kind, 'regular', 8.5)
    this.page.text(this.kind, this.page.width - MARGIN - note, 46, { size: 8.5, color: INK.faint })
    this.y = TOP
  }
  /** Starts a new page unless this much still fits. */
  private room(height: number) { if (this.y + height > this.end && this.y > TOP) this.next() }

  text(text: string, { font = 'regular' as Font, size = 9.5, color = INK.text, gap = 7, indent = 0 } = {}) {
    const step = size * GAP
    for (const line of wrap(text, font, size, this.width - indent)) {
      this.room(step)
      this.page.text(line, MARGIN + indent, this.y + size, { font, size, color })
      this.y += step
    }
    this.y += gap
  }
  /** `keep` is how much of what follows has to be on the same page. */
  heading(text: string, keep = 60) {
    this.room(34 + keep)
    this.y += this.y > TOP ? 12 : 0
    this.text(text, { font: 'bold', size: 13.5, gap: 5 })
  }
  subheading(text: string, note = '', keep = 40) {
    this.room(18 + keep)
    this.y += 3
    const y = this.y + 10.5, lines = wrap(text, 'bold', 10.5, this.width - (note ? widthOf(note, 'regular', 9) + 12 : 0))
    if (note) this.page.text(note, MARGIN + this.width - widthOf(note, 'regular', 9), y, { size: 9, color: INK.faint })
    for (const line of lines) { this.page.text(line, MARGIN, this.y + 10.5, { font: 'bold', size: 10.5 }); this.y += 10.5 * GAP }
    this.y += 2
  }
  list(items: string[], { numbered = false, size = 9.5, indent = 0 } = {}) {
    const step = size * GAP, inset = indent + (numbered ? 17 : 11)
    items.forEach((item, i) => {
      wrap(item, 'regular', size, this.width - inset).forEach((line, at) => {
        this.room(step)
        if (!at) { if (numbered) this.page.text(`${i + 1}.`, MARGIN + indent, this.y + size, { size, color: INK.soft }); else this.page.dot(MARGIN + indent + 2.5, this.y + size * 0.68, 1.4, { fill: INK.go }) }
        this.page.text(line, MARGIN + inset, this.y + size, { size })
        this.y += step
      })
      this.y += 2.5
    })
    this.y += 6
  }
  /** What something is on the left, and its value on the right. */
  facts(rows: [label: string, value: Cell][], labelWidth = 118) {
    this.table([{ head: '', share: labelWidth }, { head: '', share: this.width - labelWidth }], rows.map(([label, value]) => [{ text: label, color: INK.soft }, value]))
  }
  table(columns: Column[], rows: Cell[][], size = 8.8) {
    const total = columns.reduce((sum, c) => sum + c.share, 0), pad = 5, step = size * 1.36, headed = columns.some((c) => c.head)
    const widths = columns.map((c) => (c.share / total) * this.width), left = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((a, b) => a + b, 0))
    const inner = (i: number) => widths[i] - (i < widths.length - 1 ? 10 : 0)
    const put = (text: string, i: number, y: number, style: { font?: Font; color?: string }) => this.page.text(text, columns[i].right ? left[i] + inner(i) - widthOf(text, style.font ?? 'regular', size) : left[i], y, { size, ...style })
    const head = () => {
      if (!headed) return
      const names = columns.map((c, i) => wrap(c.head, 'bold', size, inner(i))), tall = Math.max(...names.map((l) => l.length))
      names.forEach((lines, i) => lines.forEach((line, at) => put(line, i, this.y + (at + tall - lines.length) * step + size, { font: 'bold', color: INK.soft })))
      this.y += tall * step + 3
      this.page.line([[MARGIN, this.y], [MARGIN + this.width, this.y]], { stroke: INK.line, width: 0.8 })
    }
    const cells = rows.map((row) => row.map((cell, i) => { const c = typeof cell === 'string' ? { text: cell } : cell; return { ...c, lines: wrap(c.text, c.font ?? 'regular', size, inner(i)) } }))
    const tallness = (row: (typeof cells)[number]) => Math.max(...row.map((c) => c.lines.length)) * step + pad * 2
    this.room((headed ? step + 4 : 0) + Math.min(120, cells.length ? tallness(cells[0]) : 0))
    head()
    for (const row of cells) {
      const lines = Math.max(...row.map((c) => c.lines.length))
      if (this.y + tallness(row) > this.end && tallness(row) < this.page.height - TOP - BOTTOM - 40) { this.next(); head() }
      // One taller than a page carries on over the next.
      for (let from = 0; from < lines;) {
        if (this.y + step + pad * 2 > this.end) { this.next(); head() }
        const fits = Math.min(lines - from, Math.floor((this.end - this.y - pad * 2) / step))
        row.forEach((c, i) => c.lines.slice(from, from + fits).forEach((line, at) => put(line, i, this.y + pad + at * step + size, c)))
        this.y += fits * step + pad * 2
        from += fits
      }
      this.page.line([[MARGIN, this.y], [MARGIN + this.width, this.y]], { stroke: INK.rule, width: 0.6 })
    }
    this.y += 10
  }
  code(text: string, size = 7.8) {
    const step = size * 1.38, lines = wrap(text, 'mono', size, this.width - 20)
    for (let from = 0; from < lines.length;) {
      this.room(step * 2 + 14)
      const fits = Math.min(lines.length - from, Math.floor((this.end - this.y - 14) / step)), height = fits * step + 14
      this.page.rect(MARGIN, this.y, this.width, height, { fill: INK.tint, radius: 4 })
      lines.slice(from, from + fits).forEach((line, at) => this.page.text(line, MARGIN + 10, this.y + 7 + at * step + size, { font: 'mono', size }))
      this.y += height
      from += fits
    }
    this.y += 10
  }

  /** The graph as it looks on the canvas. One too wide to read on this page gets a page of its own, as wide as it needs. */
  graph(nodes: GraphNode[], edges: GraphEdge[], kinds: Record<string, string>, positions?: Record<string, Point>) {
    if (!nodes.length) return
    const auto = arrange(nodes, edges), at = positions ?? auto.at, byId = new Map(nodes.map((n) => [n.id, n])), shown = edges.filter((e) => byId.has(e.from) && byId.has(e.to))
    const x0 = Math.min(...nodes.map((n) => at[n.id].x)), y0 = Math.min(...nodes.map((n) => at[n.id].y)), wide = Math.max(...nodes.map((n) => at[n.id].x + WIDTH)) - x0, tall = Math.max(...nodes.map((n) => at[n.id].y + heightOf(n))) - y0
    const inline = Math.min(1, this.width / wide)
    let scale = inline
    if (inline < 0.62 || tall * inline > 470) {
      scale = Math.max(0.6, Math.min(1, (792 - MARGIN * 2) / wide, (612 - TOP - BOTTOM) / tall))
      const across = Math.max(792, wide * scale + MARGIN * 2)
      this.next(across, Math.max(across > READABLE ? 340 : 612, tall * scale + TOP + BOTTOM + 6))
    } else this.room(tall * scale + 12)
    const page = this.page, left = MARGIN + (this.width - wide * scale) / 2, top = this.y + 2, place = (p: Point): [number, number] => [left + (p.x - x0) * scale, top + (p.y - y0) * scale]
    const inner = WIDTH - 24, fit = (text: string, font: Font, size: number, room = inner) => { if (widthOf(text, font, size) <= room) return text; let cut = text; while (cut && widthOf(`${cut}…`, font, size) > room) cut = cut.slice(0, -1); return `${cut.trimEnd()}…` }
    for (const e of shown) {
      const from = byId.get(e.from)!, to = byId.get(e.to)!, a = { x: at[e.from].x + WIDTH, y: at[e.from].y + portAt(from, 'outputs', e.out) }, b = { x: at[e.to].x - 4, y: at[e.to].y + portAt(to, 'inputs', e.in) }
      const handles: number[] = [], color = e.tone === 'retry' ? INK.warm : INK.faint
      let last: Point = a
      const go = (p: Point) => { const by = p.x > last.x ? Math.max(24, (p.x - last.x) * 0.5) : 60 + (last.x - p.x) * 0.3; handles.push(...place({ x: last.x + by, y: last.y }), ...place({ x: p.x - by, y: p.y }), ...place(p)); last = p }
      for (const v of positions ? [] : auto.via[e.id] ?? []) { go(v); const out = { x: v.x + WIDTH, y: v.y }; handles.push(...place(v), ...place(out), ...place(out)); last = out }
      go(b)
      page.curve(place(a), handles, { stroke: color, width: 1.3 * scale, ...(e.tone === 'retry' && { dash: [5 * scale, 4 * scale] }) })
      const [px, py] = place(b), s = 4.5 * scale
      page.line([[px - s, py - s], [px, py], [px - s, py + s]], { stroke: color, width: 1.3 * scale })
    }
    for (const n of nodes) {
      const [x, y] = place(at[n.id]), h = heightOf(n) * scale, put = (text: string, dx: number, dy: number, size: number, color: string, font: Font = 'regular') => page.text(text, x + dx * scale, y + dy * scale, { size: size * scale, color, font })
      if (n.words !== undefined) {
        page.rect(x, y, WIDTH * scale, h, { fill: INK.tint, radius: 6 * scale })
        wrap(n.words, 'regular', 11, inner).slice(0, Math.max(1, Math.floor((heightOf(n) - 12) / 15))).forEach((line, i) => put(line, 12, 20 + i * 15, 11, INK.soft))
        continue
      }
      page.rect(x, y, WIDTH * scale, h, { fill: '#ffffff', stroke: n.problem ? INK.warm : INK.line, width: 1.1 * scale, radius: 7 * scale, ...(n.off && { dash: [4 * scale, 3 * scale] }) })
      const tag = n.tag ? widthOf(n.tag, 'regular', 9) : 0
      put(fit(kinds[n.kind] ?? n.kind, 'regular', 9, inner - tag - 6), 12, 15, 9, INK.go)
      if (n.tag) put(n.tag, 12 + inner - tag, 15, 9, INK.faint)
      put(fit(n.title, 'bold', 11.5), 12, 30, 11.5, n.off ? INK.faint : INK.text, 'bold')
      if (n.note) put(fit(n.note, 'regular', 9.5), 12, 44, 9.5, INK.soft)
      const ports = n.outputs?.filter((p) => p.label) ?? []
      if (ports.length) page.line([[x, y + HEAD * scale], [x + WIDTH * scale, y + HEAD * scale]], { stroke: INK.rule, width: 0.8 * scale })
      for (const p of ports) {
        const dy = portAt(n, 'outputs', p.id) + 3.5, value = p.value ?? '', w = widthOf(value, 'regular', 10)
        put(p.label!, 12, dy, 10, p.id === 'fail' ? INK.warm : INK.soft)
        if (value) put(value, 12 + inner - w, dy, 10, INK.text)
      }
    }
    // Words would run too wide across a page that was stretched for the drawing, so they start on another.
    this.y = page.width > READABLE ? page.height : top + tall * scale + 16
  }

  bytes(at = new Date()) {
    this.pdf.pages.forEach((page, i, all) => {
      const y = page.height - 28, number = `Page ${i + 1} of ${all.length}`
      let name = this.title
      while (widthOf(name, 'regular', 8) > page.width - MARGIN * 2 - 80) name = `${name.slice(0, -2)}…`
      page.text(name, MARGIN, y, { size: 8, color: INK.faint })
      page.text(number, page.width - MARGIN - widthOf(number, 'regular', 8), y, { size: 8, color: INK.faint })
    })
    return this.pdf.bytes(`${this.title} – ${this.kind}`, at)
  }
}
