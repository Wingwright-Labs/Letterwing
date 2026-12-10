import { TONES, type Sound } from '@shared/sounds'
import { api } from './api'

let ctx: AudioContext | null = null
const decoded = new Map<string, AudioBuffer>()

function audio(): AudioContext {
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

/** Play one of Letterwing's sounds at a volume from 0 to 100. 'system' and 'none' play nothing here. */
export async function playSound(sound: Sound, volume: number): Promise<void> {
  const level = Math.max(0, Math.min(100, volume)) / 100
  if (!sound || sound === 'none' || sound === 'system' || level === 0) return
  const ac = audio()
  const out = ac.createGain()
  // Square the slider so the low end is usable
  out.gain.value = level * level
  out.connect(ac.destination)

  if (sound.startsWith('tone:')) {
    const tone = TONES.find((t) => t.id === sound.slice(5))
    if (!tone) return
    const start = ac.currentTime + 0.02
    for (const n of tone.notes) {
      const osc = ac.createOscillator()
      const env = ac.createGain()
      osc.type = n.type ?? 'sine'
      const t = start + n.t
      osc.frequency.setValueAtTime(n.f, t)
      if (n.f2) osc.frequency.exponentialRampToValueAtTime(n.f2, t + Math.min(n.d, 0.25))
      const peak = 0.35 * (n.g ?? 1)
      env.gain.setValueAtTime(0, t)
      env.gain.linearRampToValueAtTime(peak, t + 0.006)
      env.gain.exponentialRampToValueAtTime(0.0001, t + n.d)
      osc.connect(env).connect(out)
      osc.start(t)
      osc.stop(t + n.d + 0.05)
    }
    return
  }

  if (sound.startsWith('file:')) {
    let buf = decoded.get(sound)
    if (!buf) {
      const bytes = await api.soundData(sound)
      buf = await ac.decodeAudioData(bytes.slice().buffer)
      decoded.set(sound, buf)
    }
    const src = ac.createBufferSource()
    src.buffer = buf
    src.connect(out)
    src.start()
  }
}

/** A removed or replaced file shouldn't play from memory */
export function forgetSound(sound: Sound): void {
  decoded.delete(sound)
}
