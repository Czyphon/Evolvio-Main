// A slow, living gradient. Colors mix in OKLab, so the middle of a blend stays as vivid as its ends, and a little noise hides banding.

import type { Stage } from '../home/motion.ts'

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size, at; uniform float time, shift; uniform vec3 c0, c1, c2, c3; out vec4 color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return v; }
vec3 lab(vec3 c) { vec3 l = pow(mat3(.4122214708, .2119034982, .0883024619, .5363325363, .6806995451, .2817188376, .0514459929, .1073969566, .6299787005) * c, vec3(1. / 3.)); return mat3(.2104542553, 1.9779984951, .0259040371, .7936177850, -2.4285922050, .7827717662, -.0040720468, .4505937099, -.8086757660) * l; }
vec3 rgb(vec3 c) { vec3 l = mat3(1., 1., 1., .3963377774, -.1055613458, -.0894841775, .2158037573, -.0638541728, -1.2914855480) * c; l = l * l * l; return mat3(4.0767416621, -1.2684380046, -.0041960863, -3.3077115913, 2.6097574011, -.7034186147, .2309699292, -.3413193965, 1.7076147010) * l; }
void main() {
  vec2 uv = gl_FragCoord.xy / size, p = uv * vec2(size.x / size.y, 1.) * 1.15; float t = time * .045;
  vec2 q = vec2(fbm(p + t), fbm(p + vec2(5.2, 1.3) - t)), r = vec2(fbm(p + 2.2 * q + vec2(1.7, 9.2) + t * 1.2), fbm(p + 2.2 * q + vec2(8.3, 2.8) - t));
  float f = fbm(p + 2. * r);
  vec3 c = mix(lab(c0), lab(c1), smoothstep(.22, .72, f + r.x * .25));
  c = mix(c, lab(c2), smoothstep(.42, .86, r.y + (1. - uv.y) * .22) * .85);
  c = mix(c, lab(c3), smoothstep(.5, .92, q.x + r.x * .35 + shift * .2) * (.25 + shift * .5));
  vec2 d = (uv - at) * vec2(size.x / size.y, 1.);
  c = mix(c, lab(c3), .2 * exp(-7. * dot(d, d)));
  c = clamp(rgb(c), 0., 1.);
  c = mix(12.92 * c, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
  color = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 110., 1.);
}`

export interface GradientStage extends Stage { draw: (view: { seconds: number; width: number; height: number; at: { x: number; y: number }; shift: number }) => void; colors: (names: string[]) => void }

export async function makeGradient(canvas: HTMLCanvasElement): Promise<GradientStage> {
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'low-power' })
  if (!gl) throw new Error('No WebGL')
  const program = gl.createProgram(), shaders: WebGLShader[] = []
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    shaders.push(shader)
  }
  gl.linkProgram(program)
  // Asking for the result too early would make the page wait for the graphics card, so ask only once it is there.
  const ready = gl.getExtension('KHR_parallel_shader_compile')
  while (ready && !gl.isContextLost() && !gl.getProgramParameter(program, ready.COMPLETION_STATUS_KHR)) await new Promise((next) => setTimeout(next, 16))
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(shaders.map((s) => gl.getShaderInfoLog(s)).join(' ') || 'The gradient did not compile')
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const place = gl.getAttribLocation(program, 'p')
  gl.enableVertexAttribArray(place)
  gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0)
  const uniform = Object.fromEntries(['size', 'at', 'time', 'shift', 'c0', 'c1', 'c2', 'c3'].map((n) => [n, gl.getUniformLocation(program, n)]))
  // It is all soft shapes, so half the pixels look the same and cost a quarter.
  let detail = 0.5
  const linear = (n: number) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
  return {
    detail: (ratio) => { detail = Math.min(0.5, ratio * 0.5) },
    /** Reads the page's own colors, whatever theme it is in. */
    colors: (names) => {
      const probe = document.createElement('i')
      canvas.parentElement!.append(probe)
      names.forEach((name, i) => {
        probe.style.color = `var(${name})`
        const [r = 0, g = 0, b = 0] = getComputedStyle(probe).color.match(/[\d.]+/g)?.map(Number) ?? []
        gl.uniform3f(uniform[`c${i}`], linear(r), linear(g), linear(b))
      })
      probe.remove()
    },
    draw: ({ seconds, width, height, at, shift }) => {
      const w = Math.max(1, Math.round(width * detail)), h = Math.max(1, Math.round(height * detail))
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h) }
      gl.uniform2f(uniform.size, w, h)
      gl.uniform2f(uniform.at, at.x + 0.5, 0.5 - at.y)
      gl.uniform1f(uniform.time, seconds)
      gl.uniform1f(uniform.shift, shift)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    stop: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  }
}
