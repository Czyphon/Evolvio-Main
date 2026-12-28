// Three sealed parcels, one from each provider. They turn, open and show what is inside. Drawn live, so there is no video to load.
import * as THREE from 'three'
import { ease } from './motion.ts'

export interface Parcel { slot: number; name: string; big: string; small: string; value: string; verdict: string; good: boolean }
/** Where the row stands. x and y are shares of the screen from its middle, `wide` is how much of its width the row takes. */
export interface Pose { x: number; y: number; wide: number; turn: number; tip: number }
export interface View { q: number; poses: Pose[]; stacked: boolean; seconds: number; width: number; height: number; tilt: { x: number; y: number } }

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
  const style = getComputedStyle(document.documentElement), head = style.getPropertyValue('--font-head'), text = style.getPropertyValue('--font-text')
  await Promise.all([document.fonts.load(`750 40px ${head}`), document.fonts.load(`600 40px ${text}`)])
  return (c: CanvasRenderingContext2D, weight: number, size: number, wide = false) => {
    c.fontStretch = wide ? 'expanded' : 'normal'
    c.font = `${weight} ${size}px ${wide ? head : text}, Arial, sans-serif`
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
  scene.add(new THREE.HemisphereLight('#c9dcee', '#16212e', 1.5))
  const key = new THREE.DirectionalLight('#f4fbff', 3), rim = new THREE.DirectionalLight('#8fc4d8', 1.6)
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
  const boxes = parcels.map((p, n) => {
    const box = new THREE.Group(), tape = new THREE.MeshStandardMaterial({ color: COLORS[p.slot], roughness: 0.42 })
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
    return { box, inner, outer, inside, note, bright: p.good ? 22 : 7 }
  })
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 14), new THREE.ShadowMaterial({ opacity: 0.42 }))
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -H / 2 - 0.3
  floor.receiveShadow = true
  row.add(floor)

  let started: number | undefined
  const draw = ({ q, poses, stacked, seconds, width, height, tilt }: View) => {
    if (!width || !height) return
    started ??= seconds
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

    boxes.forEach(({ box, inner, outer, inside, note, bright }, n) => {
      const drop = (1 - Math.min(1, Math.max(0, (seconds - started! - n * 0.12) / 0.8))) ** 3
      box.position.y = drop * 5 + Math.sin(seconds * 0.9 + n * 1.3) * 0.02
      box.rotation.z = drop * 0.3
      // One after the other, so you can follow it.
      const mine = ease(n * 0.14, 0.7 + n * 0.14, open)
      outer.forEach((h) => { h.rotation.x = -mine * 2.25 })
      inner.forEach((h) => { h.rotation.x = -ease(0.3, 1, mine) * 2.05 })
      inside.intensity = mine * bright * size * size

      const up = ease(n * 0.12, 0.72 + n * 0.12, rise), home = box.getWorldPosition(new THREE.Vector3())
      note.visible = up > 0.01
      const x = stacked ? 0 : home.x, y = stacked ? tall * (0.1 - n * 0.145) : home.y + 1.5 * size, z = stacked ? 2 : 1.4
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
