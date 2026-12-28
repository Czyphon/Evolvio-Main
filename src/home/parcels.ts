// Three sealed parcels, one from each provider. They turn, open and show what is inside. Drawn live, so there is no video to load.
import * as THREE from 'three'
import { ease } from './motion.ts'

export interface Parcel { slot: number; name: string; big: string; small: string; value: string; verdict: string; good: boolean }
/** Where the row stands. x and y are shares of the screen from its middle, `wide` is how much of its width the row takes. */
export interface Pose { x: number; y: number; wide: number; turn: number; tip: number }
export interface View { q: number; poses: Pose[]; stacked: boolean; seconds: number; width: number; height: number; tilt: { x: number; y: number }; /** Light is added on a dark page and painted on a light one. */ dark?: boolean }

const W = 1.5, H = 1.2, D = 1.25, T = 0.04, GAP = 1.74, ROW = GAP * 2 + W
/** The provider colors, the same as --line-a, --line-b and --line-c. */
const COLORS = ['#3e89f7', '#eb7d06', '#e141aa'], NAVY = '#0e1624', PAPER = '#f4f7f9'
const mix = THREE.MathUtils.lerp

function picture(width: number, height: number, paint: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  paint(canvas.getContext('2d')!)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}
/** Pale card stock: fibres, flecks, and the faint ridges of the corrugation underneath. */
const card = () => picture(512, 512, (c) => {
  c.fillStyle = '#b7c0ca'
  c.fillRect(0, 0, 512, 512)
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let x = 0; x < 512; x += 8) { c.fillStyle = `rgb(34 46 60 / ${0.03 + random() * 0.04})`; c.fillRect(x, 0, 3, 512) }
  for (let n = 0; n < 5200; n++) {
    c.fillStyle = random() > 0.5 ? 'rgb(255 255 255 / 0.14)' : 'rgb(34 46 60 / 0.09)'
    c.fillRect(random() * 512, random() * 512, 1 + random() * 9, 1)
  }
})

/** The page's own typefaces, ready to draw with. */
async function typefaces() {
  const text = getComputedStyle(document.documentElement).getPropertyValue('--font-text') || 'Arial'
  await Promise.all([700, 600, 500].map((weight) => document.fonts.load(`${weight} 40px ${text}`)))
  return (c: CanvasRenderingContext2D, weight: number, size: number, wide = false) => {
    c.fontStretch = wide ? 'expanded' : 'normal'
    c.font = `${Math.min(700, weight)} ${size}px ${text}, Arial, sans-serif`
  }
}
type Setter = Awaited<ReturnType<typeof typefaces>>

const label = (p: Parcel, set: Setter) => picture(1024, 780, (c) => {
  c.fillStyle = PAPER; c.fillRect(0, 0, 1024, 780)
  c.fillStyle = COLORS[p.slot]; c.fillRect(0, 0, 1024, 176)
  c.fillStyle = NAVY
  set(c, 700, 104); c.fillText(p.name, 52, 124, 920)
  set(c, 750, 214, true); c.fillText(p.big, 44, 408, 936)
  set(c, 500, 74); c.fillText(p.small, 52, 524, 920)
  for (let x = 52, n = p.slot; x < 962; n++) { const w = 5 + ((n * 37) % 5) * 4; c.fillRect(x, 600, w, 124); x += w + 7 + ((n * 23) % 4) * 4 }
})
/** What was inside, as a slip of paper. The right answer is the pale one, so it is the first thing you read. */
const slip = (p: Parcel, set: Setter) => picture(860, 520, (c) => {
  c.fillStyle = p.good ? PAPER : NAVY; c.fillRect(0, 0, 860, 520)
  if (p.good) { c.fillStyle = '#00d1b4'; c.fillRect(0, 0, 26, 520) }
  c.fillStyle = p.good ? '#037183' : '#a9b3bf'; set(c, 600, 74); c.fillText(p.verdict, 72, 124, 740)
  c.fillStyle = p.good ? NAVY : '#ffffff'; set(c, 750, 168, true); c.fillText(p.value, 64, 312, 748)
  c.fillStyle = p.good ? '#3b4757' : '#a9b3bf'; set(c, 500, 62); c.fillText('employees', 72, 432, 740)
})

export async function makeParcels(canvas: HTMLCanvasElement, parcels: Parcel[]) {
  const set = await typefaces()
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 1, 40)
  camera.position.z = 10
  scene.add(new THREE.HemisphereLight('#d6e6f4', '#1a2a3b', 1.25))
  const key = new THREE.DirectionalLight('#fff6ea', 2.5), rim = new THREE.DirectionalLight('#5fd6e8', 2.4)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 1024)
  key.shadow.radius = 5
  key.shadow.bias = -0.002
  Object.assign(key.shadow.camera, { left: -6, right: 6, top: 4, bottom: -4 })
  scene.add(key, key.target, rim, rim.target)

  const row = new THREE.Group()
  scene.add(row)
  const skin = card(), outside = new THREE.MeshStandardMaterial({ map: skin, bumpMap: skin, bumpScale: 0.6, roughness: 0.86 })
  const slab = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material, parent: THREE.Object3D) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
  }
  const glow = picture(64, 256, (c) => {
    const up = c.createLinearGradient(0, 256, 0, 0), across = c.createLinearGradient(0, 0, 64, 0)
    for (const [stop, alpha] of [[0, 0.55], [0.3, 0.34], [1, 0]]) up.addColorStop(stop, `rgb(255 255 255 / ${alpha})`)
    c.fillStyle = up; c.fillRect(0, 0, 64, 256)
    // Soft at the sides, so the planes don't show an edge.
    for (const [stop, alpha] of [[0, 1], [0.3, 0.15], [0.5, 0], [0.7, 0.15], [1, 1]]) across.addColorStop(stop, `rgb(0 0 0 / ${alpha})`)
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = across; c.fillRect(0, 0, 64, 256)
  })
  const boxes = parcels.map((p, n) => {
    const box = new THREE.Group(), tape = new THREE.MeshStandardMaterial({ color: COLORS[p.slot], roughness: 0.3 })
    box.position.x = (n - 1) * GAP
    row.add(box)
    slab(W, T, D, 0, -H / 2, 0, outside, box)
    for (const s of [-1, 1]) {
      slab(W, H + T / 2, T, 0, T / 4, (s * D) / 2, outside, box)
      slab(T, H, D, (s * W) / 2, 0, 0, outside, box)
      slab(0.012, 0.34, 0.22, s * (W / 2 + T / 2 + 0.004), H / 2 - 0.16, 0, tape, box)
    }
    // Each flap hangs on a hinge at the top edge, so opening it is one rotation.
    const flap = (w: number, d: number, place: (hinge: THREE.Group) => void) => {
      const hinge = new THREE.Group()
      place(hinge)
      box.add(hinge)
      slab(w, T, d, 0, 0, d / 2, outside, hinge)
      return hinge
    }
    const inner = [-1, 1].map((s) => flap(D - 0.06, W * 0.32, (h) => { h.position.set((s * W) / 2, H / 2, 0); h.rotation.y = (-s * Math.PI) / 2 }))
    const outer = [-1, 1].map((s) => {
      const hinge = flap(W, D / 2 - 0.004, (h) => { h.position.set(0, H / 2 + T, (s * D) / 2); if (s > 0) h.rotation.y = Math.PI })
      slab(W + 0.05, 0.012, 0.11, 0, T / 2 + 0.006, D / 2 - 0.055, tape, hinge)
      return hinge
    })
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(1.26, 0.96), new THREE.MeshStandardMaterial({ map: label(p, set), roughness: 0.6 }))
    paper.position.set(0, -0.02, D / 2 + T / 2 + 0.006)
    box.add(paper)
    const inside = new THREE.PointLight(p.good ? '#10f6d2' : '#8fa4c4', 0, 5, 1.6)
    box.add(inside)
    const note = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 0.98), new THREE.MeshBasicMaterial({ map: slip(p, set), transparent: true, toneMapped: false }))
    scene.add(note)
    const shaft = [0, Math.PI / 2].map((turn) => {
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 2.6), new THREE.MeshBasicMaterial({ map: glow, color: p.good ? '#2af5d6' : '#8fa4c4', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }))
      beam.position.y = H / 2 + 1.05
      beam.rotation.y = turn
      box.add(beam)
      return beam.material
    })
    return { box, inner, outer, inside, note, shaft, bright: p.good ? 11 : 2.5, glow: p.good ? 0.85 : 0.1 }
  })

  // The same question goes down a wire to each parcel. One wire comes out, from the parcel that was right.
  const good = Math.max(0, parcels.findIndex((p) => p.good)), v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const wire = (points: THREE.Vector3[], color: string) => {
    const curve = new THREE.CatmullRomCurve3(points), geometry = new THREE.TubeGeometry(curve, 90, 0.017, 8), material = new THREE.MeshBasicMaterial({ color, transparent: true, toneMapped: false })
    row.add(new THREE.Mesh(geometry, material))
    return { curve, geometry, material, whole: geometry.index!.count }
  }
  const into = parcels.map((_, n) => { const x = (n - 1) * GAP; return wire([v(0, 2.7, -0.5), v(x * 0.35, 2.15, -0.3), v(x * 0.94, 1.5, -0.05), v(x, H / 2 + 0.06, 0)], '#7fd9ce') })
  const gx = (good - 1) * GAP, out = wire([v(gx, -H / 2 + 0.05, D / 2 + 0.05), v(gx * 0.96, -H / 2 - 0.22, D / 2 + 0.6), v(gx * 0.55, -1.7, D / 2 + 1.1), v(0, -3.6, D / 2 + 1)], '#19e6c8')
  // Where the question starts: a port, like every other place a wire begins.
  const port = new THREE.Group(), lit = new THREE.MeshBasicMaterial({ color: '#19e6c8', transparent: true, toneMapped: false })
  port.add(new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), lit), new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.012, 10, 48), lit))
  port.position.set(0, 2.7, -0.5)
  row.add(port)
  const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, 16, 12), new THREE.MeshBasicMaterial({ color: '#c9fff5', toneMapped: false, transparent: true }), into.length * 2 + 4), spot = new THREE.Object3D()
  beads.frustumCulled = false
  row.add(beads)
  const shade = new THREE.ShadowMaterial({ opacity: 0.42 }), floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 14), shade)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -H / 2 - 0.3
  floor.receiveShadow = true
  row.add(floor)

  // Compiled in the background, so the page never freezes while the graphics card gets ready.
  camera.aspect = 1.6
  camera.updateProjectionMatrix()
  await renderer.compileAsync(scene, camera)

  let started: number | undefined
  const draw = ({ q, poses, stacked, seconds, width, height, tilt, dark = true }: View) => {
    if (!width || !height) return
    started ??= seconds
    shade.opacity = dark ? 0.42 : 0.2
    const tall = 20 * Math.tan(Math.PI / 12), across = (tall * width) / height
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()

    const from = Math.min(poses.length - 1, Math.floor(q)), a = poses[from], b = poses[Math.min(poses.length - 1, from + 1)], t = ease(0.15, 0.85, q - from)
    const at = (k: keyof Pose) => mix(a[k], b[k], t)
    const open = ease(1.25, 1.95, q) * (1 - ease(3.1, 3.6, q)), rise = ease(2.15, 2.75, q) * (1 - ease(3.05, 3.45, q))
    const size = Math.min(1.4, (at('wide') * across) / ROW)
    row.scale.setScalar(size)
    row.position.set(at('x') * across, at('y') * tall, 0)
    row.rotation.set(at('tip') - tilt.y * 0.12, at('turn') + tilt.x * 0.22 + Math.sin(seconds * 0.6) * 0.015, 0)

    const landed = Math.min(1, Math.max(0, seconds - started - 0.9)), asking = landed * (1 - ease(1.2, 1.55, q)), telling = ease(2.05, 2.85, q)
    into.forEach(({ geometry, material, whole }) => { geometry.setDrawRange(0, Math.floor((whole * landed) / 6) * 6); material.opacity = asking * 0.85 })
    lit.opacity = asking
    port.scale.setScalar(0.001 + landed * (1 + Math.sin(seconds * 2.2) * 0.06))
    out.geometry.setDrawRange(0, Math.floor((out.whole * telling) / 6) * 6)
    const bead = (n: number, curve: THREE.CatmullRomCurve3, t: number, size: number) => { curve.getPoint(t, spot.position); spot.scale.setScalar(size); spot.updateMatrix(); beads.setMatrixAt(n, spot.matrix) }
    into.forEach(({ curve }, n) => [0, 0.5].forEach((lag, k) => bead(n * 2 + k, curve, (seconds * 0.32 + lag) % 1, asking > 0.5 ? 1 : 0)))
    for (let k = 0; k < 4; k++) { const t = (seconds * 0.3 + k / 4) % 1; bead(into.length * 2 + k, out.curve, t, t < telling ? 1.15 : 0) }
    beads.instanceMatrix.needsUpdate = true

    boxes.forEach(({ box, inner, outer, inside, note, shaft, bright, glow }, n) => {
      const drop = (1 - Math.min(1, Math.max(0, (seconds - started! - n * 0.12) / 0.8))) ** 3
      box.position.y = drop * 5 + Math.sin(seconds * 0.9 + n * 1.3) * 0.02
      box.rotation.z = drop * 0.3
      // One after the other, so you can follow it.
      const mine = ease(n * 0.14, 0.7 + n * 0.14, open)
      outer.forEach((h) => { h.rotation.x = -mine * 2.25 })
      inner.forEach((h) => { h.rotation.x = -ease(0.3, 1, mine) * 2.05 })
      inside.intensity = mine * bright * size * size
      for (const beam of shaft) { beam.opacity = mine * glow * (0.9 + Math.sin(seconds * 1.7 + n) * 0.1) * (dark ? 1 : 0.8); beam.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending }

      const up = ease(n * 0.12, 0.72 + n * 0.12, rise), home = box.getWorldPosition(new THREE.Vector3())
      note.visible = up > 0.01
      const x = stacked ? 0 : home.x, y = stacked ? tall * (0.045 - n * 0.142) : home.y + 1.5 * size, z = stacked ? 2 : 1.4
      note.position.set(mix(home.x, x, up * up), mix(home.y, y, up) + Math.sin(seconds * 0.8 + n * 1.7) * 0.015, mix(home.z, z, up * up))
      note.scale.setScalar(mix(0.35, stacked ? (across * 0.47) / 1.62 : 0.92, up) * (stacked ? 1 : size))
      note.rotation.set(-tilt.y * 0.12, tilt.x * 0.2, 0)
    })
    const { x, y } = row.position
    key.position.set(x - 3.4, y + 5.6, 5.4); key.target.position.set(x, y, 0)
    rim.position.set(x + 5, y + 1.2, -2.5); rim.target.position.set(x, y, 0)
    renderer.render(scene, camera)
  }
  const stop = () => {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      o.geometry.dispose()
      const { map } = o.material as THREE.MeshBasicMaterial
      map?.dispose()
      ;(o.material as THREE.Material).dispose()
    })
    renderer.dispose()
  }
  return { draw, stop, detail: (ratio: number) => renderer.setPixelRatio(ratio) }
}
