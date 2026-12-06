/*
 * The target's USB port: which functions the settings put on it and whether
 * they fit. The device sends the weight of every set (GET /api/v1/usb), so the
 * math stays in the firmware (usb_budget.c) and this file only looks it up.
 */
export interface UsbPort {
  /** IN endpoints the port has, besides the control one. */
  inMax: number;
  /** Bytes of USB memory (the shared FIFO). */
  memMax: number;
  /** Function names, in bit order. */
  functions: string[];
  /** IN and OUT endpoints of each function. */
  eps: [number, number][];
  /** IN endpoints and bytes of every set, indexed by its mask. */
  sets: [number, number][];
  /** The set on the cable since boot. */
  on: number;
  /** Asked for but left out at boot: no room. */
  leftOut: number;
  /**
   * A network change on trial would turn the USB network back on if undone, so
   * the firmware counts it as on until that is kept. Absent on older firmware and without the USB network.
   */
  netHeld?: boolean;
  /**
   * A saved profile that leaves the USB network no room, so the firmware
   * refuses turning the network on; "" when none. Absent on older firmware and without the USB network.
   */
  netBlockedBy?: string;
  /** A profile of one's own is active: the old BIOS keyboard or a pad-only
   *  gamepad in it is not refused, it leaves the USB network out meanwhile. */
  netProfileMayDrop?: boolean;
}

/* Bits, as usb_budget.h numbers them. */
export const USB_FN = {
  keyboard: 0,
  pointer: 1,
  relMouse: 2,
  pad: 3,
  msc: 4,
  serial: 5,
  speaker: 6,
  video: 7,
  net: 8,
} as const;
export type UsbFn = keyof typeof USB_FN;

export const bit = (fn: UsbFn): number => 1 << USB_FN[fn];
/** Either mouse: the set has one of them unless a pad or the old BIOS keyboard takes the port. */
export const hasMouse = (fns: number): boolean => (fns & MICE) !== 0;
/* The port has one mouse, absolute or relative by mouse_mode. */
const MICE = bit("pointer") | bit("relMouse");

/* The settings that decide the set. Gamepad choices 2, 4 and 5 are "pad only". */
export const USB_KEYS = ["usb_legacy", "usb_pad", "msc_enable", "usb_serial", "aud_usb", "usb_net"] as const;
const PAD_ALONE = [2, 4, 5];

type Vals = Record<string, unknown>;
const num = (v: unknown): number => Number(v ?? 0) || 0;

/** The set the settings ask for, as kvm_usb_fns_from_settings() works it out. */
export function fnsFromValues(v: Vals, video = false): number {
  const pad = num(v.usb_pad);
  if (PAD_ALONE.includes(pad)) return bit("pad");
  if (num(v.usb_legacy)) return bit("keyboard");
  let fns = bit("keyboard") | (num(v.mouse_mode) === 1 ? bit("relMouse") : bit("pointer"));
  if (pad === 1 || pad === 3) fns |= bit("pad");
  if (num(v.msc_enable)) fns |= bit("msc");
  if (num(v.usb_serial)) fns |= bit("serial");
  if (num(v.aud_usb)) fns |= bit("speaker");
  if (video) fns |= bit("video");
  if (num(v.usb_net)) fns |= bit("net");
  return fns;
}

export interface UsbWeight {
  inUsed: number;
  memUsed: number;
  fits: boolean;
}

export function weigh(port: UsbPort, fns: number): UsbWeight {
  const [inUsed, memUsed] = port.sets[fns] ?? [Infinity, Infinity];
  return { inUsed, memUsed, fits: inUsed <= port.inMax && memUsed <= port.memMax };
}

/**
 * The USB network with the old BIOS keyboard or a pad-only gamepad, once
 * @p key is set to @p value: those take the port alone, so the firmware refuses
 * the pair rather than drop the network a device may be reached over.
 * @param held  the network counts as on whatever its setting (UsbPort.netHeld)
 */
export function netConflict(values: Vals, key: string, value: unknown, held = false): boolean {
  const v = { ...values, [key]: value };
  return (held || num(v.usb_net) !== 0) && (num(v.usb_legacy) !== 0 || PAD_ALONE.includes(num(v.usb_pad)));
}

/**
 * Whether the USB network counts as held now: UsbPort.netHeld, or, when the
 * network was on as @p port was asked for and @p values have it off since, held
 * until a port asked for after that save says otherwise, as the save that
 * turns it off can start a hold the report does not know about yet.
 * @param netAsked  usb_net as the shown port was asked for; null before any
 */
export function heldNow(port: UsbPort | null, netAsked: unknown, values: Vals): boolean {
  if (port?.netHeld) return true;
  return netAsked !== null && num(netAsked) !== 0 && num(values.usb_net) === 0;
}

/**
 * "Default" when its own USB mode keeps the USB network from being turned on
 * by setting @p key to @p value, or "". Other profiles do not block it.
 */
export function netBlocker(port: UsbPort | null, key: string, value: unknown): string {
  return key === "usb_net" && num(value) !== 0 ? (port?.netBlockedBy ?? "") : "";
}

/** Would the settings still fit with @p key set to @p value? */
export function fitsWith(port: UsbPort, values: Vals, key: string, value: unknown): boolean {
  return weigh(port, fnsFromValues({ ...values, [key]: value })).fits;
}

/** IN endpoints a set of functions takes. */
export function inEndpoints(port: UsbPort, fns: number): number {
  let n = 0;
  for (let f = 0; f < port.eps.length; f++) if (fns & (1 << f)) n += port.eps[f][0];
  return n;
}

/** How often the USB table looks again while the network is held (UsbPort.netHeld) or blocked (UsbPort.netBlockedBy), or after a failed load. */
export const HELD_POLL_MS = 10_000;

/** How long one load of the port may take before it counts as unanswered: longer than a slow device needs. */
export const LOAD_DEADLINE_MS = 30_000;

/**
 * Loads the port and, while the network is held or a profile blocks it, loads
 * it again every HELD_POLL_MS: nothing else says when the change that holds it
 * is kept, or when another console fixes the profile. A failed load keeps the
 * last port and tries again on the same beat, as the last port can predate a
 * save that started the hold. A load with no answer within LOAD_DEADLINE_MS
 * is aborted and fails with @p noAnswer, so one stalled request does not end
 * the polling or stay open, while a slow device still gets to answer. Only the newest load may schedule the next, and none
 * does once stopped: a newer load and stop() abort the one in flight, so
 * overlapping loads leave no second poller and no request behind.
 */
export function heldPoller(
  load: (signal: AbortSignal) => Promise<UsbPort>,
  show: (port: UsbPort | null, error: string) => void,
  timers: { set: (fn: () => void, ms: number) => number; clear: (id: number) => void } = {
    set: (fn, ms) => window.setTimeout(fn, ms),
    clear: (id) => window.clearTimeout(id),
  },
  noAnswer = "no answer",
) {
  let port: UsbPort | null = null;
  let timer = 0;
  let generation = 0;
  let stopped = false;
  let inFlight: AbortController | null = null;
  async function refresh(): Promise<void> {
    if (stopped) return;
    timers.clear(timer);
    inFlight?.abort();
    const ctrl = new AbortController();
    inFlight = ctrl;
    const mine = ++generation;
    let error = "";
    let loaded: UsbPort | null = null;
    let watchdog = 0;
    try {
      loaded = await new Promise<UsbPort>((resolve, reject) => {
        watchdog = timers.set(() => {
          reject(new Error(noAnswer));
          ctrl.abort();
        }, LOAD_DEADLINE_MS);
        load(ctrl.signal).then(resolve, reject);
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      timers.clear(watchdog);
      if (inFlight === ctrl) inFlight = null;
    }
    if (mine !== generation || stopped) return;
    if (loaded) port = loaded;
    show(port, error);
    if (error || port?.netHeld || port?.netBlockedBy) timer = timers.set(() => void refresh(), HELD_POLL_MS);
  }
  function stop(): void {
    stopped = true;
    timers.clear(timer);
    inFlight?.abort();
    inFlight = null;
  }
  return { refresh, stop };
}
