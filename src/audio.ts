type MusicMode = 'title' | 'field' | 'night' | 'village' | 'quarry' | 'dungeon' | 'combat'
type SfxName = 'ui' | 'confirm' | 'reject' | 'footstep' | 'rustle' | 'metal' | 'impact' | 'magic' | 'door' | 'pickup' | 'save' | 'dialogue' | 'danger'

const NOTES: Record<string, number> = { C:0, D:2, E:4, F:5, G:7, A:9, B:11 }
const hz = (note: string, octave: number) => 440 * Math.pow(2, (octave * 12 + NOTES[note[0]] + (note.includes('#') ? 1 : 0) - 57) / 12)

class WaywardAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private cinematicGain: GainNode | null = null
  private modeStartedAt = 0
  private cinematicActive = false
  private sfxGain: GainNode | null = null
  private ambientGain: GainNode | null = null
  private timer: number | null = null
  private mode: MusicMode | null = null
  private step = 0
  private trackIndex = 0
  private trackLengthSeconds = 330
  private enabled = true
  private volume = 0.72
  private musicEnabled = true
  private sfxEnabled = true
  private ambientEnabled = true
  private ambient: AudioBufferSourceNode | null = null
  private ambientFilter: BiquadFilterNode | null = null
  private ambientEnvelope: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null

  private ensure() {
    if (typeof window === 'undefined') return false
    if (!this.ctx) {
      const AudioCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtor) return false
      this.ctx = new AudioCtor()
      this.master = this.ctx.createGain()
      this.musicGain = this.ctx.createGain()
      this.cinematicGain = this.ctx.createGain()
      this.sfxGain = this.ctx.createGain()
      this.ambientGain = this.ctx.createGain()
      this.musicGain.gain.value = this.musicEnabled ? 3.2 : 0
      this.sfxGain.gain.value = this.sfxEnabled ? 2.5 : 0
      this.ambientGain.gain.value = this.ambientEnabled ? 0.3 : 0
      this.cinematicGain.gain.value = 0
      this.cinematicGain.connect(this.musicGain)
      this.musicGain.connect(this.master)
      this.sfxGain.connect(this.master)
      this.ambientGain.connect(this.master)
      this.master.connect(this.ctx.destination)
      this.master.gain.value = this.enabled ? this.volume : 0
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => { /* still locked: the gesture unlock retries */ })
    return true
  }

  /** Resume the shared context from a user gesture. The context
   * is born suspended under the autoplay policy, and the only
   * thing that wakes it is a gesture: call this from a
   * pointerdown/keydown handler (App.tsx) so the first tap
   * unlocks audio BEFORE any tile's click handler runs — the
   * opening line must never blip into a frozen clock. Calling
   * it when the context is already running is a no-op. */
  unlock() {
    if (!this.ensure() || !this.ctx) return
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => { /* a later gesture retries */ })
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
    if (this.ensure() && this.master && this.ctx) this.master.gain.setTargetAtTime(enabled ? this.volume : 0, this.ctx.currentTime, 0.12)
  }

  setMusicEnabled(enabled: boolean) {
    this.musicEnabled = enabled
    if (this.ensure() && this.musicGain && this.ctx) this.musicGain.gain.setTargetAtTime(enabled && this.mode ? 3.2 : 0, this.ctx.currentTime, 0.18)
  }

  setSfxEnabled(enabled: boolean) {
    this.sfxEnabled = enabled
    if (this.ensure() && this.sfxGain && this.ctx) this.sfxGain.gain.setTargetAtTime(enabled ? 2.5 : 0, this.ctx.currentTime, 0.08)
  }

  setAmbientEnabled(enabled: boolean) {
    this.ambientEnabled = enabled
    if (this.ensure() && this.ambientGain && this.ctx) this.ambientGain.gain.setTargetAtTime(enabled ? 0.3 : 0, this.ctx.currentTime, 0.2)
  }

  setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1, volume))
    if (this.ensure() && this.master && this.ctx && this.enabled) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.08)
  }

  private voiceGain: GainNode | null = null

  /** The shared output bus for character/narrator voices. Voices
   * used to run on a SECOND AudioContext that voice.ts created
   * for itself, wired straight to the destination with its own
   * copy of the master volume — so the master mute only reached
   * them through a settings-wiring patch in App.tsx, and volume
   * was applied twice along two different paths. Now there is one
   * context and one master chain: the voice bus hangs under the
   * same master gain as music, sfx and ambience, and mute/volume
   * govern voices by construction. */
  voiceBus(): { ctx: AudioContext; out: GainNode } | null {
    if (!this.ensure() || !this.ctx || !this.master) return null
    if (!this.voiceGain) {
      this.voiceGain = this.ctx.createGain()
      this.voiceGain.gain.value = 0.9
      this.voiceGain.connect(this.master)
    }
    return { ctx: this.ctx, out: this.voiceGain }
  }

  private getNoiseBuffer() {
    if (!this.ctx) return null
    if (!this.noiseBuffer) {
      const length = this.ctx.sampleRate * 2
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate)
      const data = this.noiseBuffer.getChannelData(0)
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    }
    return this.noiseBuffer
  }

  private noise(start: number, duration: number, gain: number, cutoff: number, destination: AudioNode, type: BiquadFilterType = 'lowpass') {
    if (!this.ctx) return
    const buffer = this.getNoiseBuffer()
    if (!buffer) return
    const source = this.ctx.createBufferSource()
    const filter = this.ctx.createBiquadFilter()
    const amp = this.ctx.createGain()
    source.buffer = buffer
    filter.type = type
    filter.frequency.setValueAtTime(cutoff, start)
    amp.gain.setValueAtTime(0.0001, start)
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.012)
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    source.connect(filter); filter.connect(amp); amp.connect(destination)
    source.start(start); source.stop(start + duration + 0.025)
  }

  private tone(freq: number, start: number, duration: number, gain: number, wave: OscillatorType, destination: AudioNode, detune = 0, endFreq?: number) {
    if (!this.ctx) return
    const osc = this.ctx.createOscillator()
    const amp = this.ctx.createGain()
    osc.type = wave
    osc.frequency.setValueAtTime(freq, start)
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + duration)
    osc.detune.setValueAtTime(detune, start)
    amp.gain.setValueAtTime(0.0001, start)
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + Math.min(0.035, duration * 0.2))
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    osc.connect(amp); amp.connect(destination)
    osc.start(start); osc.stop(start + duration + 0.03)
  }

  private note(freq: number, start: number, duration: number, gain: number, kind: 'string' | 'harp' | 'flute' | 'bell' = 'string') {
    if (!this.ctx || !this.musicGain) return
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = kind === 'harp' ? 3000 : kind === 'flute' ? 2100 : kind === 'bell' ? 4200 : 1250
    filter.Q.value = 0.45
    filter.connect(this.musicGain)
    if (kind === 'harp') {
      this.tone(freq, start, duration, gain, 'triangle', filter)
      this.tone(freq * 2.002, start, duration * 0.34, gain * 0.16, 'sine', filter)
      this.tone(freq * 3.01, start, duration * 0.16, gain * 0.035, 'sine', filter)
    } else if (kind === 'bell') {
      this.tone(freq, start, duration, gain, 'sine', filter)
      this.tone(freq * 2.76, start, duration * 0.42, gain * 0.22, 'sine', filter, 2)
      this.tone(freq * 4.08, start, duration * 0.2, gain * 0.07, 'sine', filter, -3)
    } else if (kind === 'flute') {
      this.tone(freq, start, duration, gain, 'sine', filter)
      this.tone(freq * 2, start, duration * 0.76, gain * 0.07, 'triangle', filter, 3)
    } else {
      this.tone(freq, start, duration, gain * 0.62, 'sawtooth', filter, -4)
      this.tone(freq * 1.003, start, duration, gain * 0.32, 'triangle', filter, 4)
      this.tone(freq * 0.5, start, duration, gain * 0.12, 'sine', filter)
    }
  }

  private chord(root: number, start: number, length: number, intensity = 1, minor = false) {
    const third = minor ? 3 : 4
    const sixth = minor ? 8 : 9
    const intervals = [0, third, 7, 12, sixth]
    for (const [index, interval] of intervals.entries()) {
      const level = index === 0 ? 0.010 : index === 1 ? 0.0065 : index === 4 ? 0.0035 : 0.007
      this.note(110 * Math.pow(2, (root + interval) / 12), start, length, level * intensity, 'string')
    }
    const arpeggio = [0, 7, 12, 7, third, 7, 14, 7]
    for (let i = 0; i < arpeggio.length; i++) {
      const interval = arpeggio[(i + this.step) % arpeggio.length]
      this.note(220 * Math.pow(2, (root + interval) / 12), start + i * 0.18, 1.05, 0.016 * intensity, 'harp')
    }
  }

  // A second musical movement: warm, sustained orchestral-synth layers that bloom
  // after two minutes. This is an original cinematic cue, not a sampled soundtrack.
  private cinematicVoice(freq: number, start: number, duration: number, gain: number, wave: OscillatorType = 'sawtooth', detune = 0) {
    if (!this.ctx || !this.cinematicGain) return
    const osc = this.ctx.createOscillator()
    const filter = this.ctx.createBiquadFilter()
    const amp = this.ctx.createGain()
    osc.type = wave
    osc.frequency.setValueAtTime(freq, start)
    osc.detune.setValueAtTime(detune, start)
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(wave === 'sine' ? 900 : 1450, start)
    filter.Q.value = 0.55
    const attack = Math.min(1.35, duration * 0.25)
    const releaseStart = Math.max(start + attack + 0.01, start + duration - Math.min(1.15, duration * 0.25))
    amp.gain.setValueAtTime(0.0001, start)
    amp.gain.linearRampToValueAtTime(gain, start + attack)
    amp.gain.setValueAtTime(gain, releaseStart)
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    osc.connect(filter); filter.connect(amp); amp.connect(this.cinematicGain)
    osc.start(start); osc.stop(start + duration + 0.04)
  }

  private cinematicChord(root: number, start: number, length: number, intensity = 1, minor = false) {
    // Open fifths, octaves and added ninths give the cue a wide, suspended feel.
    const base = 55 * Math.pow(2, root / 12)
    const intervals = [0, minor ? 3 : 4, 7, 12, 14, 19]
    for (const [index, interval] of intervals.entries()) {
      const freq = base * Math.pow(2, interval / 12)
      const level = (index === 0 ? 0.024 : index === 1 ? 0.011 : index === 2 ? 0.017 : 0.012) * intensity
      this.cinematicVoice(freq, start, length, level, 'sawtooth', -5)
      this.cinematicVoice(freq * 2, start, length * 0.96, level * 0.27, 'triangle', 5)
    }
    this.cinematicVoice(base * 0.5, start, length, 0.028 * intensity, 'sine')
  }

  private cinematicSequence(mode: MusicMode, root: number, now: number, beat: number, beatInBar: number, bar: number) {
    if (!this.ctx || !this.cinematicGain) return
    if (beatInBar === 0) {
      this.cinematicChord(root, now, beat * 4.15, mode === 'night' ? 0.82 : 1, mode === 'night' || mode === 'dungeon' || mode === 'quarry' || mode === 'combat')
      const bass = 41.2 * Math.pow(2, root / 12)
      this.cinematicVoice(bass, now, beat * 3.8, 0.044, 'sine')
      this.cinematicVoice(bass * 2, now, beat * 3.5, 0.018, 'triangle', 3)
    }

    // A steady, gently accelerating-feeling ostinato adds forward motion without drums.
    const pulseNotes = [0, 7, 12, 7, 14, 7, 12, 19]
    const pulse = 196 * Math.pow(2, (root + pulseNotes[(bar * 4 + beatInBar) % pulseNotes.length]) / 12)
    this.cinematicVoice(pulse, now + 0.015, beat * 0.92, 0.012, 'triangle')
    if (beatInBar === 0 || beatInBar === 2) {
      this.cinematicVoice(pulse * 0.5, now, beat * 1.65, 0.018, 'sine')
    }

    // A restrained high line opens up every other bar, leaving room for the main theme.
    if (bar % 2 === 1 && (beatInBar === 1 || beatInBar === 3)) {
      const lift = [12, 14, 19, 14][(bar + beatInBar) % 4]
      const high = 392 * Math.pow(2, (root + lift) / 12)
      this.cinematicVoice(high, now + 0.04, beat * 1.7, 0.008, 'sine')
    }
  }

  private ambientAccent(mode: MusicMode, now: number) {
    if (!this.ctx || !this.ambientGain) return
    if ((mode === 'field' || mode === 'village') && this.step % 7 === 0) {
      const base = mode === 'village' ? 1320 : 1680
      this.tone(base, now, 0.12, 0.0035, 'sine', this.ambientGain, 0, base * 1.13)
      this.tone(base * 1.24, now + 0.12, 0.16, 0.0028, 'sine', this.ambientGain, 0, base * 1.42)
    } else if (mode === 'dungeon' && this.step % 4 === 0) {
      this.tone(880 + Math.random() * 180, now, 0.045, 0.004, 'sine', this.ambientGain, 0, 420)
    } else if (mode === 'quarry' && this.step % 6 === 0) {
      this.noise(now, 0.42, 0.006, 500, this.ambientGain)
    }
  }

  private sequence(mode: MusicMode) {
    if (!this.ctx || !this.musicGain) return
    const now = this.ctx.currentTime + 0.04
    const elapsed = this.ctx.currentTime - this.modeStartedAt
    const beat = mode === 'combat' ? 0.34 : mode === 'title' ? 0.64 : mode === 'night' ? 0.72 : 0.58
    const progressions: Record<MusicMode, number[]> = {
      title: [0, 7, 3, 10, 0, 5, 3, 7],
      field: [0, 7, 3, 5, 0, 10, 3, 7],
      night: [0, 3, 10, 5, 0, 8, 3, 10],
      village: [0, 5, 3, 7, 0, 5, 10, 7],
      quarry: [0, 3, 8, 10, 0, 3, 5, 8],
      dungeon: [0, 3, 8, 6, 0, 10, 8, 3],
      combat: [0, 3, 5, 8, 0, 3, 10, 8],
    }
    const bar = Math.floor(this.step / 4)
    const beatInBar = this.step % 4
    // Each mode has four harmonic arrangements. The same location can therefore
    // return with a different musical identity instead of replaying one fixed loop.
    const progression = progressions[mode]
    const arrangementOffset = (this.trackIndex * 3) % progression.length
    const root = progression[(bar + arrangementOffset) % progression.length]
    const minor = mode === 'night' || mode === 'dungeon' || mode === 'quarry' || mode === 'combat'
    const scale = minor ? [0, 3, 5, 7, 10, 12, 15] : [0, 2, 4, 7, 9, 12, 14]
    const motifs: Record<MusicMode, number[][]> = {
      title: [[0, 2, 4, 2, 1, 3, 4, 3], [4, 3, 1, 3, 5, 4, 2, 1], [0, 3, 5, 4, 2, 4, 6, 4], [2, 4, 3, 1, 0, 2, 5, 3]],
      field: [[0, 2, 4, 5, 4, 2, 1, 2], [4, 5, 6, 4, 2, 4, 3, 1], [0, 3, 4, 6, 5, 4, 2, 1], [2, 4, 5, 3, 1, 2, 4, 2]],
      night: [[0, 2, 4, 3, 1, 3, 2, 0], [4, 3, 5, 4, 2, 1, 3, 2], [0, 3, 5, 6, 4, 3, 2, 1], [2, 4, 3, 5, 4, 2, 1, 0]],
      village: [[0, 2, 3, 4, 2, 1, 2, 0], [4, 3, 2, 4, 5, 4, 2, 1], [0, 2, 4, 3, 5, 4, 2, 0], [2, 4, 5, 4, 2, 3, 1, 0]],
      quarry: [[0, 2, 4, 3, 1, 2, 4, 2], [4, 3, 2, 1, 3, 4, 2, 0], [0, 3, 4, 2, 5, 4, 2, 1], [2, 4, 3, 5, 3, 2, 1, 0]],
      dungeon: [[0, 2, 3, 5, 3, 2, 1, 0], [4, 3, 1, 2, 4, 3, 2, 1], [0, 3, 5, 4, 2, 1, 3, 2], [2, 4, 3, 1, 2, 3, 1, 0]],
      combat: [[0, 2, 4, 3, 1, 3, 5, 4], [4, 3, 2, 4, 5, 3, 2, 1], [0, 3, 5, 4, 2, 4, 6, 5], [2, 4, 3, 5, 4, 2, 1, 0]],
    }
    const motif = motifs[mode][this.trackIndex % motifs[mode].length]
    const phraseIndex = (bar * 2 + beatInBar + this.trackIndex * 2) % motif.length
    const octaveLift = this.trackIndex === 2 ? 1.5 : this.trackIndex === 3 ? 0.5 : 1
    const melody = (mode === 'title' ? 440 : mode === 'night' ? 330 : mode === 'village' ? 370 : mode === 'quarry' ? 294 : 392) * octaveLift * Math.pow(2, (root + scale[motif[phraseIndex]]) / 12)
    const leadKind: 'string' | 'harp' | 'flute' | 'bell' = mode === 'night' ? 'bell' : mode === 'village' ? 'harp' : mode === 'quarry' ? 'string' : 'flute'
    const leadLevel = mode === 'night' ? 0.010 : mode === 'village' ? 0.014 : mode === 'quarry' ? 0.012 : mode === 'combat' ? 0.021 : 0.018

    // Harmonic bed and eight-note harp figure begin once per bar, not on every beat.
    if (beatInBar === 0) this.chord(root, now, beat * 4, mode === 'combat' ? 1.25 : mode === 'night' ? 0.82 : 1, minor)

    // A clear, singable melody carries across the bar with breathing room.
    if (beatInBar !== 3 || bar % 2 === 0) {
      this.note(melody, now + 0.035, beat * (mode === 'combat' ? 1.25 : 1.65), leadLevel, leadKind)
    }

    // Bass anchors the harmony; combat gets a restrained pulse instead of a constant drum loop.
    if (beatInBar === 0 || beatInBar === 2) {
      const bass = (mode === 'combat' ? 82.4 : mode === 'night' ? 65.4 : 110) * Math.pow(2, root / 12)
      this.note(bass, now, beat * (beatInBar === 0 ? 1.8 : 1.25), mode === 'combat' ? 0.044 : 0.012, 'string')
    }
    if (mode === 'combat' && beatInBar % 2 === 0) {
      this.noise(now, 0.075, 0.009, 180, this.musicGain)
      this.tone(190, now + 0.16, 0.08, 0.009, 'triangle', this.musicGain)
    }
    if (mode !== 'combat' && beatInBar === 2 && bar % 2 === 0) {
      const accent = 660 * Math.pow(2, (root + 12) / 12)
      this.note(accent, now + 0.08, beat * 1.2, mode === 'night' ? 0.004 : 0.006, 'harp')
    }
    if ((mode === 'field' || mode === 'night' || mode === 'village' || mode === 'title') && beatInBar === 3 && bar % 4 === 3) {
      const replyDegree = [4, 6, 5, 2][(bar + this.trackIndex) % 4]
      const reply = (mode === 'night' ? 294 : 392) * Math.pow(2, (root + scale[replyDegree]) / 12)
      this.note(reply, now + 0.06, beat * 2.8, mode === 'night' ? 0.004 : 0.0055, 'bell')
    }
    // Let each arrangement breathe, then rotate to a new musical movement.
    // The old phrase is faded before the new one begins; no abrupt hard cut.
    if (elapsed >= this.trackLengthSeconds) {
      this.trackIndex = (this.trackIndex + 1) % 4
      this.modeStartedAt = this.ctx.currentTime
      this.step = 0
      this.cinematicActive = false
      if (this.cinematicGain) {
        this.cinematicGain.gain.cancelScheduledValues(now)
        this.cinematicGain.gain.setValueAtTime(this.cinematicGain.gain.value, now)
        this.cinematicGain.gain.linearRampToValueAtTime(0, now + 4)
      }
      if (this.musicGain) {
        this.musicGain.gain.cancelScheduledValues(now)
        this.musicGain.gain.setValueAtTime(this.musicGain.gain.value, now)
        this.musicGain.gain.linearRampToValueAtTime(0, now + 4)
        this.musicGain.gain.setValueAtTime(0, now + 4.1)
        this.musicGain.gain.linearRampToValueAtTime(this.musicEnabled ? 3.2 : 0, now + 7)
      }
      return
    }

    // Let the opening theme breathe for two minutes, then crossfade into the
    // fuller cinematic movement over nine seconds.
    if (mode !== 'combat' && elapsed >= 120 && this.cinematicGain) {
      if (!this.cinematicActive) {
        this.cinematicActive = true
        this.cinematicGain.gain.cancelScheduledValues(now)
        this.cinematicGain.gain.setValueAtTime(0, now)
        this.cinematicGain.gain.linearRampToValueAtTime(0.92, now + 9)
      }
      this.cinematicSequence(mode, root, now, beat, beatInBar, bar)
    }

    this.ambientAccent(mode, now + 0.18)
    this.step++
  }

  private setAmbient(mode: MusicMode) {
    if (!this.ctx || !this.ambientGain) return
    if (this.ambient) { try { this.ambient.stop() } catch { /* already stopped */ }; this.ambient.disconnect(); this.ambient = null }
    if (this.ambientFilter) this.ambientFilter.disconnect()
    if (this.ambientEnvelope) this.ambientEnvelope.disconnect()
    const length = this.ctx.sampleRate * 3
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1
      last = last * 0.965 + white * 0.035
      data[i] = last
    }
    const source = this.ctx.createBufferSource()
    const filter = this.ctx.createBiquadFilter()
    const envelope = this.ctx.createGain()
    source.buffer = buffer; source.loop = true
    filter.type = 'lowpass'
    filter.frequency.value = mode === 'dungeon' ? 190 : mode === 'quarry' ? 310 : mode === 'village' ? 900 : 560
    envelope.gain.value = mode === 'dungeon' ? 0.18 : mode === 'quarry' ? 0.14 : mode === 'village' ? 0.11 : 0.1
    source.connect(filter); filter.connect(envelope); envelope.connect(this.ambientGain); source.start()
    this.ambient = source; this.ambientFilter = filter; this.ambientEnvelope = envelope
  }

  setMode(mode: MusicMode | null) {
    if (!this.ensure() || this.mode === mode) return
    this.mode = mode
    this.step = 0
    this.trackIndex = 0
    this.modeStartedAt = this.ctx?.currentTime ?? 0
    this.cinematicActive = false
    if (this.cinematicGain && this.ctx) {
      this.cinematicGain.gain.cancelScheduledValues(this.ctx.currentTime)
      this.cinematicGain.gain.setValueAtTime(0, this.ctx.currentTime)
    }
    if (this.timer !== null) window.clearInterval(this.timer)
    this.timer = null
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime)
      this.musicGain.gain.setTargetAtTime(mode && this.musicEnabled ? 3.2 : 0, this.ctx.currentTime, 0.9)
    }
    if (!mode) {
      if (this.ambient) { try { this.ambient.stop() } catch { /* already stopped */ }; this.ambient.disconnect(); this.ambient = null }
      if (this.ambientFilter) { this.ambientFilter.disconnect(); this.ambientFilter = null }
      if (this.ambientEnvelope) { this.ambientEnvelope.disconnect(); this.ambientEnvelope = null }
      return
    }
    this.setAmbient(mode)
    this.sequence(mode)
    const beat = mode === 'combat' ? 0.34 : mode === 'title' ? 0.64 : mode === 'night' ? 0.72 : 0.58
    this.timer = window.setInterval(() => {
      if (this.ctx && this.ctx.state === 'running') this.sequence(mode)
    }, beat * 1000)
  }

  play(name: SfxName) {
    if (!this.ensure() || !this.ctx || !this.sfxGain) return
    const t = this.ctx.currentTime
    const click = (f: number, d: number, g: number, wave: OscillatorType = 'sine') => this.tone(f, t, d, g, wave, this.sfxGain!)
    switch (name) {
      case 'ui':
        click(720, 0.035, 0.018, 'triangle')
        break
      case 'confirm':
        click(523, 0.075, 0.032)
        this.tone(784, t + 0.052, 0.1, 0.018, 'sine', this.sfxGain)
        break
      case 'reject':
        click(165, 0.13, 0.026, 'triangle')
        this.tone(125, t + 0.035, 0.11, 0.012, 'sine', this.sfxGain)
        break
      case 'footstep':
        this.noise(t, 0.085, 0.026, 260, this.sfxGain)
        click(72 + Math.random() * 16, 0.09, 0.024, 'triangle')
        break
      case 'rustle':
        this.noise(t, 0.18, 0.018, 1500, this.sfxGain, 'bandpass')
        break
      case 'metal':
        this.noise(t, 0.035, 0.012, 4200, this.sfxGain, 'highpass')
        click(880, 0.2, 0.036, 'triangle')
        this.tone(1320, t + 0.012, 0.14, 0.014, 'sine', this.sfxGain)
        break
      case 'impact':
        this.noise(t, 0.12, 0.038, 360, this.sfxGain)
        click(62, 0.16, 0.04, 'triangle')
        break
      case 'magic':
        click(660, 0.3, 0.025, 'sine')
        this.tone(990, t + 0.05, 0.25, 0.019, 'sine', this.sfxGain, 0, 1480)
        this.tone(1480, t + 0.13, 0.2, 0.009, 'sine', this.sfxGain, 0, 1760)
        break
      case 'door':
        this.noise(t, 0.22, 0.025, 180, this.sfxGain)
        click(105, 0.25, 0.035, 'triangle')
        this.tone(205, t + 0.1, 0.16, 0.014, 'sine', this.sfxGain)
        break
      case 'pickup':
        click(740, 0.07, 0.025)
        this.tone(988, t + 0.06, 0.11, 0.021, 'sine', this.sfxGain)
        this.tone(1480, t + 0.12, 0.12, 0.008, 'sine', this.sfxGain)
        break
      case 'save':
        click(587, 0.075, 0.02)
        this.tone(784, t + 0.07, 0.1, 0.018, 'sine', this.sfxGain)
        this.tone(988, t + 0.14, 0.13, 0.014, 'sine', this.sfxGain)
        break
      case 'dialogue':
        this.noise(t, 0.035, 0.008, 1800, this.sfxGain, 'bandpass')
        click(330, 0.06, 0.012, 'triangle')
        break
      case 'danger':
        click(98, 0.3, 0.032, 'sawtooth')
        this.tone(73, t + 0.06, 0.34, 0.02, 'sine', this.sfxGain)
        break
    }
  }
}

const audio = new WaywardAudio()
export const setAudioEnabled = (enabled: boolean) => audio.setEnabled(enabled)
export const setAudioVolume = (volume: number) => audio.setVolume(volume)
export const setMusicEnabled = (enabled: boolean) => audio.setMusicEnabled(enabled)
export const setSfxEnabled = (enabled: boolean) => audio.setSfxEnabled(enabled)
export const setAmbientEnabled = (enabled: boolean) => audio.setAmbientEnabled(enabled)
export const setAudioMode = (mode: MusicMode | null) => audio.setMode(mode)
export const voiceBus = () => audio.voiceBus()
export const unlockAudio = () => audio.unlock()
export const playSfx = (name: SfxName) => audio.play(name)
export const modeForWorld = (scene: string, combat: boolean, hour: number): MusicMode => {
  if (combat) return 'combat'
  if (scene === 'lower-passage' || scene === 'deep-chamber') return 'dungeon'
  if (scene === 'quarry') return 'quarry'
  if (scene === 'village') return 'village'
  return hour >= 20 || hour < 6 ? 'night' : 'field'
}
