/*
 * KDS sound (ARCHITECTURE §12.6): a short WebAudio tone, no asset. Browsers block audio until a
 * user gesture, so the screen calls unlockAudio() from a tap and shows a hint until it worked.
 */

const MUTE_KEY = 'diyaf.kds.muted';
const STATION_KEY = 'diyaf.kds.station';

let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor =
    typeof window === 'undefined'
      ? undefined
      : (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Call from a tap handler. Resolves true when audio is allowed. */
export async function unlockAudio(): Promise<boolean> {
  const c = getCtx();
  if (!c) return false;
  try {
    if (c.state === 'suspended') await c.resume();
  } catch {
    return false;
  }
  return c.state === 'running';
}

export function isAudioUnlocked(): boolean {
  return ctx?.state === 'running';
}

/** Two-note chime. Silent (no throw) when audio is unavailable or still locked. */
export function playNewTicketTone(): void {
  const c = getCtx();
  if (!c || c.state !== 'running') return;
  const now = c.currentTime;
  [880, 1175].forEach((freq, i) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t0 = now + i * 0.18;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
    osc.connect(gain).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + 0.32);
  });
}

export function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeMuted(v: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, v ? '1' : '0');
  } catch {
    // storage unavailable: keep the in-memory value
  }
}

/** undefined = never chosen (use the device default); null = "all stations"; string = station id. */
export function readStation(): string | null | undefined {
  try {
    const v = localStorage.getItem(STATION_KEY);
    if (v === null) return undefined;
    return v === 'all' ? null : v;
  } catch {
    return undefined;
  }
}

export function writeStation(id: string | null): void {
  try {
    localStorage.setItem(STATION_KEY, id ?? 'all');
  } catch {
    // storage unavailable
  }
}
