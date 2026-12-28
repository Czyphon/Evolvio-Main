// A small PDF writer: text in the standard fonts, shapes and shaded fills. It runs in the browser and needs no package or server.
// Places are in points from the top left corner of a page, the way a screen counts.

import { LOGO, type Shade } from './logo.ts'

export type Font = 'regular' | 'bold' | 'mono'
const FONTS: Record<Font, [key: string, name: string]> = { regular: ['F1', 'Helvetica'], bold: ['F2', 'Helvetica-Bold'], mono: ['F3', 'Courier'] }
/** How wide each letter is, in thousandths of the size, from the space on. The mono font is always 600. */
const WIDTHS = {
  regular: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 750, 556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 552, 400, 549, 333, 333, 333, 576, 537, 333, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 549, 611, 556, 556, 556, 556, 500, 556, 500],
  bold: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 750, 556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 552, 400, 549, 333, 333, 333, 576, 556, 333, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 549, 611, 611, 611, 611, 611, 556, 611, 556],
}

/** What the fonts' encoding has between 128 and 159. A space marks a place nothing uses. */
const HIGH = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ'
const NEAR: Record<string, string> = { '−': '–', '→': '>', '≥': '>=', '≤': '<=', '≈': '~', '\u2011': '-', '\u200b': '', '\ufeff': '' }
/** The byte for each letter. One the fonts don't have loses its accent, or becomes a question mark. */
export function encode(text: string): string {
  let out = ''
  for (const char of text.replace(/\s/g, (c) => (c === '\n' ? '\n' : ' '))) {
    const code = char.codePointAt(0)!, high = HIGH.indexOf(char)
    if (char in NEAR) out += encode(NEAR[char])
    else if ((code >= 32 && code < 127) || (code > 160 && code < 256)) out += char
    else if (code < 32 || (code >= 127 && code < 160)) out += ' '
    else if (high >= 0) out += String.fromCharCode(128 + high)
    else { const bare = char.normalize('NFKD').replace(/\p{M}/gu, ''); out += bare !== char && bare ? encode(bare) : '?' }
  }
  return out
}
export function widthOf(text: string, font: Font, size: number) {
  const bytes = encode(text)
  if (font === 'mono') return bytes.length * 0.6 * size
  let sum = 0
  for (let i = 0; i < bytes.length; i++) sum += WIDTHS[font][bytes.charCodeAt(i) - 32] ?? 0
  return (sum * size) / 1000
}

/** Breaks text into lines that fit. A word too long for one, such as an address, breaks after a sign when it can. */
export function wrap(text: string, font: Font, size: number, width: number): string[] {
  const lines: string[] = []
  for (const part of text.split('\n')) {
    let line = ''
    for (const word of part.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (widthOf(next, font, size) <= width) { line = next; continue }
      if (line) lines.push(line)
      let rest = word
      while (widthOf(rest, font, size) > width) {
        let fits = 1
        while (fits < rest.length && widthOf(rest.slice(0, fits + 1), font, size) <= width) fits++
        const sign = Math.max(...Array.from('/?&=,._-{', (s) => rest.lastIndexOf(s, fits - 1) + (s === '{' ? 0 : 1)))
        const cut = sign > fits / 2 ? sign : fits
        lines.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      line = rest
    }
    lines.push(line)
  }
  return lines
}

const n = (value: number) => String(Math.round(value * 1000) / 1000)
const rgb = (hex: string) => [1, 3, 5].map((at) => n(parseInt(hex.slice(at, at + 2), 16) / 255)).join(' ')
const literal = (bytes: string) => `(${bytes.replace(/[\\()]/g, '\\$&')})`
/** Text outside the page, such as the title, can hold any letter. */
const unicode = (text: string) => `<FEFF${Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase()}>`
/** How far a curve's handles reach to draw a quarter of a circle. */
const ROUND = 0.5523

/** Turns the few path commands the logo uses into PDF ones. All of them count from the corner, not from the last point. */
function outline(d: string) {
  const out: string[] = []
  let x = 0, y = 0
  for (const [, command, rest] of d.matchAll(/([MLHVCZ])([^MLHVCZ]*)/g)) {
    const v = rest.trim().split(/[\s,]+/).filter(Boolean).map(Number)
    if (command === 'Z') out.push('h')
    else if (command === 'H') { x = v[0]; out.push(`${n(x)} ${n(y)} l`) }
    else if (command === 'V') { y = v[0]; out.push(`${n(x)} ${n(y)} l`) }
    else { out.push(`${v.map(n).join(' ')} ${command.toLowerCase()}`); [x, y] = v.slice(-2) }
  }
  return out.join(' ')
}
function circle(x: number, y: number, r: number) {
  const k = r * ROUND
  return [`${n(x + r)} ${n(y)} m`, [x + r, y + k, x + k, y + r, x, y + r], [x - k, y + r, x - r, y + k, x - r, y], [x - r, y - k, x - k, y - r, x, y - r], [x + k, y - r, x + r, y - k, x + r, y]]
    .map((p) => (typeof p === 'string' ? p : `${p.map(n).join(' ')} c`)).join(' ') + ' h'
}
function shading({ from, to, stops }: Shade) {
  const between = stops.slice(1).map(([, color], i) => `<< /FunctionType 2 /Domain [0 1] /C0 [${rgb(stops[i][1])}] /C1 [${rgb(color)}] /N 1 >>`)
  const f = between.length === 1 ? between[0] : `<< /FunctionType 3 /Domain [0 1] /Functions [${between.join(' ')}] /Bounds [${stops.slice(1, -1).map(([at]) => n(at)).join(' ')}] /Encode [${between.map(() => '0 1').join(' ')}] >>`
  return `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${[...from, ...to].map(n).join(' ')}] /Function ${f} /Extend [true true] >>`
}
/** Drawn once and used on every page. */
function logo() {
  const [left, top, width, height] = LOGO.view, { x, y, scale } = LOGO.mark
  const names = Object.keys(LOGO.shades), fill = (color: string) => `${rgb(color)} rg`
  const content = [
    `1 0 0 -1 ${n(-left)} ${n(top + height)} cm`, `q ${scale} 0 0 ${scale} ${x} ${y} cm`,
    ...LOGO.ribbons.map((r) => `q ${outline(r.d)} W n /S${names.indexOf(r.fill)} sh Q`),
    fill(LOGO.beads.fill), ...LOGO.beads.at.map(([cx, cy, r]) => `${circle(cx, cy, r)} f`), 'Q',
    ...LOGO.letters.map((l) => `${fill(l.fill)} ${outline(l.d)} ${l.evenodd ? 'f*' : 'f'}`),
    `${rgb(LOGO.rings.color)} RG ${LOGO.rings.width} w`, ...LOGO.rings.at.map(([cx, cy, r]) => `${circle(cx, cy, r)} S`),
    `${fill(LOGO.dot.fill)} ${circle(LOGO.dot.at[0], LOGO.dot.at[1], LOGO.dot.at[2])} f`,
  ].join('\n')
  return `<< /Type /XObject /Subtype /Form /BBox [0 0 ${width} ${height}] /Resources << /Shading << ${names.map((name, i) => `/S${i} ${shading(LOGO.shades[name])}`).join(' ')} >> >> /Length ${content.length} >>\nstream\n${content}\nendstream`
}
export const LOGO_RATIO = LOGO.view[2] / LOGO.view[3]

export interface Paint { fill?: string; stroke?: string; width?: number; dash?: number[]; radius?: number }
export class Page {
  readonly ops: string[] = []
  readonly links: string[] = []
  readonly width: number
  readonly height: number
  constructor(width: number, height: number) { this.width = width; this.height = height }
  private y(y: number) { return n(this.height - y) }
  private paint(path: string, { fill, stroke, width = 1, dash }: Paint) {
    this.ops.push(`q ${fill ? `${rgb(fill)} rg ` : ''}${stroke ? `${rgb(stroke)} RG ${n(width)} w 1 J 1 j ` : ''}${dash ? `[${dash.join(' ')}] 0 d ` : ''}${path} ${fill && stroke ? 'B' : fill ? 'f' : 'S'} Q`)
  }
  /** `y` is the line the letters stand on. */
  text(text: string, x: number, y: number, { font = 'regular', size = 9.5, color = '#0e1624' }: { font?: Font; size?: number; color?: string } = {}) {
    const bytes = encode(text).trimEnd()
    if (bytes) this.ops.push(`BT /${FONTS[font][0]} ${n(size)} Tf ${rgb(color)} rg ${n(x)} ${this.y(y)} Td ${literal(bytes)} Tj ET`)
  }
  line(points: [x: number, y: number][], paint: Paint) { this.paint(points.map(([x, y], i) => `${n(x)} ${this.y(y)} ${i ? 'l' : 'm'}`).join(' '), paint) }
  curve([x, y]: [number, number], handles: number[], paint: Paint) {
    const flip = handles.map((v, i) => (i % 2 ? this.y(v) : n(v)))
    this.paint(`${n(x)} ${this.y(y)} m ${Array.from({ length: flip.length / 6 }, (_, i) => `${flip.slice(i * 6, i * 6 + 6).join(' ')} c`).join(' ')}`, paint)
  }
  rect(x: number, y: number, w: number, h: number, paint: Paint) {
    const r = Math.min(paint.radius ?? 0, w / 2, h / 2), k = r * (1 - ROUND), p = (px: number, py: number) => `${n(px)} ${this.y(py)}`
    this.paint(!r ? `${n(x)} ${this.y(y + h)} ${n(w)} ${n(h)} re` : [
      `${p(x + r, y)} m ${p(x + w - r, y)} l`, `${p(x + w - k, y)} ${p(x + w, y + k)} ${p(x + w, y + r)} c ${p(x + w, y + h - r)} l`,
      `${p(x + w, y + h - k)} ${p(x + w - k, y + h)} ${p(x + w - r, y + h)} c ${p(x + r, y + h)} l`, `${p(x + k, y + h)} ${p(x, y + h - k)} ${p(x, y + h - r)} c ${p(x, y + r)} l`, `${p(x, y + k)} ${p(x + k, y)} ${p(x + r, y)} c h`,
    ].join(' '), paint)
  }
  dot(x: number, y: number, r: number, paint: Paint) { this.paint(circle(x, this.height - y, r), paint) }
  logo(x: number, y: number, width: number) { const s = width / LOGO.view[2]; this.ops.push(`q ${s.toFixed(5)} 0 0 ${s.toFixed(5)} ${n(x)} ${this.y(y + width / LOGO_RATIO)} cm /Logo Do Q`) }
  link(x: number, y: number, w: number, h: number, url: string) {
    this.links.push(`<< /Type /Annot /Subtype /Link /Rect [${n(x)} ${this.y(y + h)} ${n(x + w)} ${this.y(y)}] /Border [0 0 0] /A << /S /URI /URI ${literal(encodeURI(decodeURI(url)))} >> >>`)
  }
}

export class Pdf {
  readonly pages: Page[] = []
  page(width = 612, height = 792) { const page = new Page(width, height); this.pages.push(page); return page }
  /** The finished file. */
  bytes(title: string, at = new Date()): Uint8Array<ArrayBuffer> {
    const objects: string[] = [], add = (body: string) => objects.push(body)
    const tree = 2, first = 8, kids = this.pages.map((_, i) => first + i * 2), stamp = at.toISOString().replace(/\D/g, '').slice(0, 14)
    add(`<< /Type /Catalog /Pages ${tree} 0 R /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >> >>`)
    add(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`)
    for (const [, name] of Object.values(FONTS)) add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`)
    add(logo())
    add(`<< /Title ${unicode(title)} /Author (Evolvio) /Creator (Evolvio) /CreationDate (D:${stamp}Z) >>`)
    this.pages.forEach((page, i) => {
      const content = page.ops.join('\n')
      add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${n(page.width)} ${n(page.height)}] /Contents ${kids[i] + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> /XObject << /Logo 6 0 R >> >>${page.links.length ? ` /Annots [${page.links.join(' ')}]` : ''} >>`)
      add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    })
    let file = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'
    const places = objects.map((body, i) => { const at = file.length; file += `${i + 1} 0 obj\n${body}\nendobj\n`; return at })
    const table = file.length
    file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${table}\n%%EOF\n`
    return Uint8Array.from(file, (c) => c.charCodeAt(0))
  }
}
