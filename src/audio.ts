type MusicMode = 'title' | 'field' | 'village' | 'quarry' | 'dungeon' | 'combat'
type SfxName = 'ui' | 'confirm' | 'reject' | 'footstep' | 'rustle' | 'metal' | 'impact' | 'magic' | 'door' | 'pickup' | 'save' | 'dialogue' | 'danger'

const NOTES: Record<string, number> = { C:0, D:2, E:4, F:5, G:7, A:9, B:11 }
const hz = (note: string, octave: number) => 440 * Math.pow(2, (octave * 12 + NOTES[note[0]] + (note.includes('#') ? 1 : 0) - 57) / 12)

class WaywardAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private sfxGain: GainNode | null = null
  private ambientGain: GainNode | null = null
  private timer: number | null = null
  private mode: MusicMode | null = null
  private step = 0
  private enabled = true
  private volume = 0.72
  private ambient: AudioBufferSourceNode | null = null
  private ambientFilter: BiquadFilterNode | null = null
  private lastStepAt = 0

  private ensure() {
    if (typeof window === 'undefined') return false
    if (!this.ctx) {
      const AudioCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtor) return false
      this.ctx = new AudioCtor()
      this.master = this.ctx.createGain()
      this.musicGain = this.ctx.createGain()
      this.sfxGain = this.ctx.createGain()
      this.ambientGain = this.ctx.createGain()
      this.musicGain.gain.value = 0.28
      this.sfxGain.gain.value = 0.62
      this.ambientGain.gain.value = 0.075
      this.musicGain.connect(this.master)
      this.sfxGain.connect(this.master)
      this.ambientGain.connect(this.master)
      this.master.connect(this.ctx.destination)
      this.master.gain.value = this.enabled ? this.volume : 0
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return true
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
    if (this.ensure() && this.master && this.ctx) this.master.gain.setTargetAtTime(enabled ? this.volume : 0, this.ctx.currentTime, 0.12)
  }

  setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1, volume))
    if (this.ensure() && this.master && this.ctx && this.enabled) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.08)
  }

  private tone(freq: number, start: number, duration: number, gain: number, wave: OscillatorType, destination: AudioNode, detune = 0) {
    if (!this.ctx) return
    const osc = this.ctx.createOscillator()
    const amp = this.ctx.createGain()
    osc.type = wave
    osc.frequency.setValueAtTime(freq, start)
    osc.detune.setValueAtTime(detune, start)
    amp.gain.setValueAtTime(0.0001, start)
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + Math.min(0.035, duration * 0.2))
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    osc.connect(amp); amp.connect(destination)
    osc.start(start); osc.stop(start + duration + 0.03)
  }

  private note(freq: number, start: number, duration: number, gain: number, kind: 'string' | 'harp' | 'flute' = 'string') {
    if (!this.ctx || !this.musicGain) return
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = kind === 'harp' ? 2400 : kind === 'flute' ? 1500 : 950
    filter.Q.value = 0.5
    filter.connect(this.musicGain)
    if (kind === 'harp') {
      this.tone(freq, start, duration, gain, 'triangle', filter)
      this.tone(freq * 2.002, start, duration * 0.38, gain * 0.18, 'sine', filter)
    } else if (kind === 'flute') {
      this.tone(freq, start, duration, gain, 'sine', filter)
      this.tone(freq * 2, start, duration * 0.8, gain * 0.08, 'triangle', filter, 3)
    } else {
      this.tone(freq, start, duration, gain * 0.65, 'sawtooth', filter, -4)
      this.tone(freq * 1.003, start, duration, gain * 0.35, 'triangle', filter, 4)
    }
  }

  private chord(root: number, start: number, length: number, intensity = 1) {
    const scale = [0, 3, 7, 10, 14, 17, 21]
    for (const interval of [0, 7, 14]) this.note(110 * Math.pow(2, (root + interval) / 12), start, length, 0.012 * intensity, 'string')
    for (let i = 0; i < 4; i++) {
      const n = scale[(i + this.step) % scale.length]
      this.note(220 * Math.pow(2, (root + n) / 12), start + i * 0.12, 1.15, 0.026 * intensity, 'harp')
    }
  }

  private sequence(mode: MusicMode) {
    if (!this.ctx || !this.musicGain) return
    const now = this.ctx.currentTime + 0.04
    const beat = mode === 'combat' ? 0.34 : 0.58
    const progressions: Record<MusicMode, number[]> = {
      title: [0, 7, 3, 10, 0, 5, 3, 7],
      field: [0, 7, 3, 5, 0, 10, 3, 7],
      village: [0, 5, 3, 7, 0, 5, 10, 7],
      quarry: [0, 3, 8, 10, 0, 3, 5, 8],
      dungeon: [0, 3, 8, 6, 0, 10, 8, 3],
      combat: [0, 3, 5, 8, 0, 3, 10, 8],
    }
    const roots = progressions[mode]
    const root = roots[Math.floor(this.step / 8) % roots.length]
    const scale = mode === 'dungeon' || mode === 'quarry' || mode === 'combat' ? [0, 3, 5, 7, 10, 12, 15] : [0, 2, 4, 7, 9, 12, 14]
    const n = scale[(this.step * 3 + Math.floor(this.step / 4)) % scale.length]
    const melody = 392 * Math.pow(2, (root + n) / 12)
    this.chord(root, now, beat * 4, mode === 'combat' ? 1.45 : 1)
    if (this.step % 2 === 0) this.note(melody, now + 0.04, beat * (mode === 'combat' ? 1.5 : 2.8), mode === 'combat' ? 0.035 : 0.022, 'flute')
    if (mode === 'combat') {
      const bass = 82.4 * Math.pow(2, root / 12)
      this.note(bass, now, 0.24, 0.055, 'string')
      if (this.step % 2 === 0) {
        this.tone(58, now, 0.12, 0.022, 'triangle', this.musicGain)
        this.tone(190, now + 0.16, 0.08, 0.012, 'triangle', this.musicGain)
      }
    } else if (this.step % 4 === 0) {
      this.note(164.8 * Math.pow(2, root / 12), now, beat * 3.8, 0.018, 'string')
    }
    this.step++
    this.lastStepAt = now
  }

  private setAmbient(mode: MusicMode) {
    if (!this.ctx || !this.ambientGain) return
    if (this.ambient) { try { this.ambient.stop() } catch { /* already stopped */ }; this.ambient.disconnect(); this.ambient = null }
    if (this.ambientFilter) this.ambientFilter.disconnect()
    {
      const length = this.ctx.sampleRate * 3
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate)
      const data = buffer.getChannelData(0)
      let last = 0
      for (let i = 0; i < length; i++) { const white = Math.random() * 2 - 1; last = last * 0.97 + white * 0.03; data[i] = last }
      const source = this.ctx.createBufferSource()
      const filter = this.ctx.createBiquadFilter()
      const gain = this.ctx.createGain()
      source.buffer = buffer; source.loop = true
      filter.type = 'lowpass'
      filter.frequency.value = mode === 'dungeon' ? 165 : mode === 'quarry' ? 255 : mode === 'village' ? 680 : 420
      gain.gain.value = mode === 'dungeon' ? 0.2 : mode === 'quarry' ? 0.12 : mode === 'village' ? 0.14 : 0.09
      source.connect(filter); filter.connect(gain); gain.connect(this.ambientGain); source.start()
      this.ambient = source; this.ambientFilter = filter
    }
  }

  setMode(mode: MusicMode | null) {
    if (!this.ensure() || this.mode === mode) return
    this.mode = mode
    this.step = 0
    if (this.timer !== null) window.clearInterval(this.timer)
    this.timer = null
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime)
      this.musicGain.gain.setTargetAtTime(mode ? 0.3 : 0, this.ctx.currentTime, 0.7)
    }
    if (!mode) {
      if (this.ambient) { try { this.ambient.stop() } catch { /* already stopped */ }; this.ambient.disconnect(); this.ambient = null }
      if (this.ambientFilter) { this.ambientFilter.disconnect(); this.ambientFilter = null }
      return
    }
    this.setAmbient(mode)
    this.sequence(mode)
    this.timer = window.setInterval(() => { if (this.ctx && this.ctx.state === 'running') this.sequence(mode) }, (mode === 'combat' ? 0.34 : 0.58) * 1000 * 4)
  }

  play(name: SfxName) {
    if (!this.ensure() || !this.ctx || !this.sfxGain) return
    const t = this.ctx.currentTime
    const click = (f: number, d: number, g: number, wave: OscillatorType = 'sine') => this.tone(f, t, d, g, wave, this.sfxGain!)
    switch (name) {
      case 'ui': click(660, 0.045, 0.025, 'triangle'); break
      case 'confirm': click(523, 0.09, 0.045); this.tone(784, t + 0.055, 0.12, 0.025, 'sine', this.sfxGain); break
      case 'reject': click(170, 0.16, 0.035, 'triangle'); break
      case 'footstep': click(85, 0.055, 0.028, 'triangle'); break
      case 'rustle': click(260, 0.11, 0.018, 'sawtooth'); break
      case 'metal': click(880, 0.24, 0.045, 'triangle'); this.tone(1320, t + 0.015, 0.16, 0.016, 'sine', this.sfxGain); break
      case 'impact': click(74, 0.17, 0.055, 'triangle'); break
      case 'magic': click(1046, 0.32, 0.035); this.tone(1568, t + 0.07, 0.27, 0.022, 'sine', this.sfxGain); break
      case 'door': click(115, 0.23, 0.05, 'triangle'); this.tone(210, t + 0.09, 0.18, 0.02, 'sine', this.sfxGain); break
      case 'pickup': click(740, 0.08, 0.035); this.tone(988, t + 0.07, 0.12, 0.026, 'sine', this.sfxGain); break
      case 'save': click(660, 0.08, 0.025); this.tone(880, t + 0.08, 0.11, 0.022, 'sine', this.sfxGain); break
      case 'dialogue': click(392, 0.08, 0.016); break
      case 'danger': click(110, 0.28, 0.04, 'sawtooth'); break
    }
  }
}

const audio = new WaywardAudio()
export const setAudioEnabled = (enabled: boolean) => audio.setEnabled(enabled)
export const setAudioVolume = (volume: number) => audio.setVolume(volume)
export const setAudioMode = (mode: MusicMode | null) => audio.setMode(mode)
export const playSfx = (name: SfxName) => audio.play(name)
export const modeForWorld = (scene: string, combat: boolean, hour: number): MusicMode => {
  if (combat) return 'combat'
  if (scene === 'lower-passage' || scene === 'deep-chamber') return 'dungeon'
  if (scene === 'quarry') return 'quarry'
  if (scene === 'village') return 'village'
  return hour >= 20 || hour < 6 ? 'field' : 'field'
}
