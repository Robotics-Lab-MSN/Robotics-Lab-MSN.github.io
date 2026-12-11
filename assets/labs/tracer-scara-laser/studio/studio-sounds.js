// Operator cues play locally. No commands are sent to the motion controller.
const notes = {
  start: [440, 660],
  complete: [523, 659, 784],
  error: [330, 220],
};
let enabled = false;
try { enabled = localStorage.getItem('tracer.sounds') === 'on'; } catch {}
let audio;
export function soundsEnabled() { return enabled; }
export function unlockSounds() {
  if (!enabled) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
  } catch {}
}
export function toggleSounds() {
  enabled = !enabled;
  try { localStorage.setItem('tracer.sounds', enabled ? 'on' : 'off'); } catch {}
  if (enabled) {
    unlockSounds();
    playCue('start');
  }
  return enabled;
}
export function playCue(name) {
  if (!enabled || !audio || audio.state === 'closed') return;
  try {
    const duration = name === 'error' ? 0.16 : 0.1;
    notes[name].forEach((frequency, i) => {
      const start = audio.currentTime + i * (duration + 0.045);
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.09, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(start);
      oscillator.stop(start + duration);
    });
  } catch { /* Audio availability must never interrupt machine control. */ }
}

