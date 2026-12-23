/**
 * Avisos sonoros da equipe, gerados na hora (Web Audio) — sem arquivo pra
 * baixar, então funcionam também offline. O navegador só libera áudio depois
 * de um toque na página: até lá o estado é "blocked", e a tela avisa.
 */
export type SoundStatus = "ready" | "blocked" | "off" | "unsupported";

/** Marca o botão de som: o toque nele é tratado só pelo clique, senão liberaria o áudio e o clique logo em seguida o desligaria. */
export const SOUND_TOGGLE_ATTRIBUTE = "data-sound-toggle";

const PREFERENCE_KEY = "comandiva-alert-sound";
const listeners = new Set<() => void>();
let context: AudioContext | null = null;
let muted = readMuted();

function readMuted() {
  try { return localStorage.getItem(PREFERENCE_KEY) === "off"; } catch { return false; }
}

function notify() { for (const listener of listeners) listener(); }

export function getSoundStatus(): SoundStatus {
  if (typeof window === "undefined" || !("AudioContext" in window)) return "unsupported";
  if (muted) return "off";
  return context?.state === "running" ? "ready" : "blocked";
}

/** Chamar de dentro de um toque/clique — é o gesto que o navegador exige. */
async function unlock() {
  if (muted || getSoundStatus() === "unsupported") return;
  try {
    if (!context) {
      context = new AudioContext();
      context.onstatechange = notify;
    }
    if (context.state !== "running") await context.resume();
  } catch { /* sem áudio neste aparelho: o status continua "blocked" */ }
  notify();
}

export function subscribeToSound(listener: () => void) {
  listeners.add(listener);
  // Qualquer toque na tela libera o som — depois de recarregar a página, a
  // pessoa não precisa achar o botão de novo.
  const onGesture = (event: Event) => {
    if (event.target instanceof Element && event.target.closest(`[${SOUND_TOGGLE_ATTRIBUTE}]`)) return;
    if (getSoundStatus() === "blocked") void unlock();
  };
  window.addEventListener("pointerdown", onGesture);
  window.addEventListener("keydown", onGesture); // na TV só existe o teclado numérico
  return () => {
    listeners.delete(listener);
    window.removeEventListener("pointerdown", onGesture);
    window.removeEventListener("keydown", onGesture);
  };
}

export async function setSoundEnabled(enabled: boolean) {
  muted = !enabled;
  try { localStorage.setItem(PREFERENCE_KEY, enabled ? "on" : "off"); } catch { /* preferência só desta sessão */ }
  if (enabled) await unlock();
  if (enabled) playNewOrderSound(); // confirma na hora que o volume do aparelho está audível
  notify();
}

function playTones(tones: Array<{ frequency: number; at: number; duration: number }>) {
  if (getSoundStatus() !== "ready" || !context) return;
  const start = context.currentTime + 0.02;
  for (const tone of tones) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = tone.frequency;
    gain.gain.setValueAtTime(0.0001, start + tone.at);
    gain.gain.exponentialRampToValueAtTime(0.5, start + tone.at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.at + tone.duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start + tone.at);
    oscillator.stop(start + tone.at + tone.duration);
  }
}

export function playNewOrderSound() {
  playTones([{ frequency: 880, at: 0, duration: 0.25 }, { frequency: 1320, at: 0.2, duration: 0.4 }]);
}

/** Campainha de balcão: a cozinha terminou um pedido. */
export function playReadySound() {
  playTones([0, 0.35, 0.7].map(at => ({ frequency: 1568, at, duration: 0.3 })));
}

export function playCancelledSound() {
  playTones([{ frequency: 440, at: 0, duration: 0.3 }, { frequency: 330, at: 0.35, duration: 0.3 }, { frequency: 220, at: 0.7, duration: 0.5 }]);
}
