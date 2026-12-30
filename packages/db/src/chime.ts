let audio: AudioContext | undefined
/** I browser permettono suono e voce solo dopo il primo tocco. */
export const soundReady = () => navigator.userActivation?.hasBeenActive ?? true

/** Due note brevi: si sentono anche se manca una voce italiana. */
export function chime() {
  if (!soundReady()) return
  try {
    audio ??= new AudioContext()
    void audio.resume()
    for (const [i, hz] of [660, 880].entries()) {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      const at = audio.currentTime + i * 0.35
      osc.frequency.value = hz
      gain.gain.setValueAtTime(0.25, at)
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6)
      osc.connect(gain).connect(audio.destination)
      osc.start(at)
      osc.stop(at + 0.6)
    }
  } catch { /* senza audio resta il testo grande */ }
}
