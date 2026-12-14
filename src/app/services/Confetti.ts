import { Effect, Schema } from "effect"
import { Command } from "effect/ui"

export const ConfettiIntensity = Schema.Literals(["burst", "sweep", "victory"])
export type ConfettiIntensity = typeof ConfettiIntensity.Type

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  aspect: number
  rotation: number
  vr: number
  tilt: number
  vt: number
  color: string
  life: number
  maxLife: number
}

const COLORS = ["#b08139", "#12675e", "#6fb5a4", "#d9b670"] as const

let canvas: HTMLCanvasElement | null = null
let rafId: number | null = null
let particles: Array<Particle> = []
let lastFrame = 0

const spawn = (originX: number, originY: number, count: number, spreadRad: number, baseAngle: number, power: number, duration = 1.15) => {
  for (let i = 0; i < count; i++) {
    const angle = baseAngle + (Math.random() - 0.5) * spreadRad
    const speed = power * (0.45 + Math.random() * 0.75)
    particles.push({
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 6 + Math.random() * 5,
      aspect: 0.45 + Math.random() * 0.45,
      rotation: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 11,
      tilt: Math.random() * Math.PI * 2,
      vt: 5 + Math.random() * 7,
      color: COLORS[i % COLORS.length]!,
      life: 0,
      maxLife: duration * (1 + Math.random() * 0.35)
    })
  }
}

const ensureCanvas = (): HTMLCanvasElement => {
  if (canvas !== null && canvas.isConnected) return canvas
  const el = document.createElement("canvas")
  el.setAttribute("aria-hidden", "true")
  el.style.cssText = "position:fixed;inset:0;width:100vw;height:100dvh;pointer-events:none;z-index:60;"
  document.body.appendChild(el)
  canvas = el
  return el
}

const tick = (now: number) => {
  if (canvas === null) return
  const dt = Math.min(0.05, Math.max(0.008, (now - lastFrame) / 1000))
  lastFrame = now

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const width = window.innerWidth
  const height = window.innerHeight
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }

  const ctx = canvas.getContext("2d")
  if (ctx === null) {
    cleanup()
    return
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const gravity = 1450
  const drag = Math.pow(0.92, dt * 60)
  const next: Array<Particle> = []

  for (const p of particles) {
    p.life += dt
    if (p.life >= p.maxLife || p.y > height + 40) continue
    p.vx *= drag
    p.vy = p.vy * drag + gravity * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.rotation += p.vr * dt
    p.tilt += p.vt * dt

    const fadeStart = p.maxLife * 0.68
    const alpha = p.life < fadeStart ? 1 : Math.max(0, 1 - (p.life - fadeStart) / (p.maxLife - fadeStart))

    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(p.x, p.y)
    ctx.rotate(p.rotation)
    ctx.scale(1, Math.cos(p.tilt))
    ctx.fillStyle = p.color
    ctx.fillRect(-p.size / 2, -(p.size * p.aspect) / 2, p.size, p.size * p.aspect)
    ctx.restore()

    next.push(p)
  }

  particles = next
  if (particles.length > 0) {
    rafId = window.requestAnimationFrame(tick)
  } else {
    cleanup()
  }
}

const cleanup = () => {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
  if (canvas !== null) {
    canvas.remove()
    canvas = null
  }
  particles = []
}

const fireConfetti = (intensity: ConfettiIntensity): void => {
  if (typeof window === "undefined" || typeof document === "undefined") return
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
  ensureCanvas()
  const w = window.innerWidth
  const h = window.innerHeight
  if (intensity === "sweep") {
    for (let i = 0; i < 7; i++) {
      spawn(w * (i + 0.5) / 7, h * 0.34 + Math.abs(3 - i) * 22, 10, 1.5, -Math.PI / 2, 710, 1)
    }
  } else if (intensity === "victory") {
    spawn(w * 0.18, h * 0.62, 55, Math.PI * 0.55, -Math.PI * 0.36, 980)
    spawn(w * 0.82, h * 0.62, 55, Math.PI * 0.55, -Math.PI * 0.64, 980)
  } else {
    spawn(w * 0.5, h * 0.42, 18, Math.PI * 0.85, -Math.PI * 0.5, 490, 0.52)
  }
  if (rafId === null) {
    lastFrame = performance.now()
    rafId = window.requestAnimationFrame(tick)
  }
}

/** Fires a lightweight canvas confetti burst. Skips automatically under reduced motion. */
export class Celebrate extends Command.Service<Celebrate>()("footgun-quiz/ui/Celebrate", {
  args: { intensity: ConfettiIntensity }
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ intensity }) => Effect.sync(() => fireConfetti(intensity))))
}
