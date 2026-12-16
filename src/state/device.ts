/*
 * The device is the source of truth for configuration and for what the hardware
 * can actually do.
 *
 * Nothing here caches a preference in the browser: a KVM is reached from a
 * laptop today and a phone tomorrow, and the thing being configured is the
 * device. Capabilities come from the same place, so a control the hardware
 * cannot support is disabled with the device's own explanation rather than a
 * guess made in the UI.
 */

/*
 * The header the device wants on anything that changes something.
 *
 * Its session lives in a cookie, and a cookie alone cannot say whether the
 * operator meant a request or another site did. A page elsewhere cannot add a
 * header of its own without permission the device never grants, so this is what
 * tells the two apart. See KVM_CONSOLE_HEADER in the firmware.
 */
import type { UsbPort } from "./usb";
import { t, tm } from "../i18n";
export const CONSOLE_HEADER = { "X-ESP-KVM": "1" } as const;

export type SettingType = "bool" | "int" | "enum" | "string";

export interface Setting {
  key: string;
  section: string;
  /** A heading within the section, as the device groups them. */
  group?: string;
  title: string;
  help?: string;
  type: SettingType;
  min?: number;
  max?: number;
  choices?: string[];
  /** What to show for each choice, where the name the API takes reads badly. */
  labels?: string[];
  /** Shown after a number: "ms", "%". */
  unit?: string;
  maxLength?: number;
  default: number | string;
  /** Capability this setting depends on, if any. */
  requires?: string;
  /** Takes effect only after the device restarts. */
  reboot?: boolean;
  /** Write-only secret (e.g. a VPN key): never read back, submitted only when set. */
  secret?: boolean;
  /** A string of printable ASCII only (0x20-0x7e), e.g. the VNC password. */
  ascii?: boolean;
  /** A string of several lines: drawn as a text box. */
  lines?: boolean;
  /** An INT that is a GPIO number: render a pin picker (free GPIOs + None). */
  pin?: boolean;
  /** A device profile may hold its own value (see state/profiles.ts). */
  profile?: boolean;
  /** An int that is a set of bits, one per choice. The mask settings of one
   *  group are drawn as a table (MaskTable.vue). */
  mask?: boolean;
  /** Show this setting only while another setting equals a given value, e.g. the
   *  GC9A01's SPI pins appear only when the round LCD is the chosen display type. */
  showIf?: { key: string; eq?: number; ne?: number; in?: number[]; notIn?: number[] };
}

/** What a choice of an enum setting reads as: the device's label, or the
 *  name it takes with its first letter raised. */
export function choiceLabel(s: Setting, i: number): string {
  const label = s.labels?.[i];
  if (label) return label;
  const name = s.choices?.[i] ?? String(i);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export { settingShown } from "./showIf";

/** The GPIO map: the usable range and which pins the board's fixed peripherals hold. */
/**
 * One pin of an expansion header: either a GPIO, or something that is not one -
 * power, ground, a co-processor's pin, nothing at all.
 */
export interface HeaderPin {
  gpio?: number;
  label?: string;
  /** What to know before putting a wire here, when there is anything. */
  note?: string;
}

/**
 * A header as it is printed on the board, two columns read top to bottom.
 * When `numbered`, the pins carry printed numbers in the usual arrangement -
 * left column odd, right column even.
 */
export interface Header {
  name: string;
  numbered: boolean;
  left: HeaderPin[];
  right?: HeaderPin[];
}

export interface PinInfo {
  usableMin: number;
  usableMax: number;
  reserved: { pin: number; use: string }[];
  /** What the board is called. */
  board?: string;
  /** Absent when this board has no pinout in the firmware. */
  headers?: Header[];
  /** Whether that pinout was checked against real hardware, or only read off
   *  the vendor's diagram. */
  headerVerified?: boolean;
}

export async function loadPins(): Promise<PinInfo> {
  return getJson<PinInfo>("/api/v1/pins");
}

export interface Capability {
  compiled: boolean;
  available: boolean;
  enabled: boolean;
  active: boolean;
  setting?: string;
  reason?: string;
}

export interface VideoStatus {
  signal: boolean;
  width: number;
  height: number;
  interlaced: boolean;
  /** Refresh rate the source sends; 0 or absent when the bridge cannot tell. */
  inputHz?: number;
  /** The mode needs more than the capture link carries, so no frames come. */
  tooFast?: boolean;
  fps: number;
  skippedFps: number;
  kbps: number;
  /** Mean time one frame took to encode. */
  encodeUs: number;
  /** Share of wall clock the encoder was busy. */
  encoderBusyPct: number;
  modeChanges: number;
  sysStatus: number;
  viewers: number;
  /** Codec currently running: "mjpeg", "h264", or "none" before the first frame. */
  codec: string;
  /**
   * The device could read this mode as a character grid, so offering Select and
   * Copy makes sense. Whether there is text on file right now is a separate
   * question, and `/api/v1/screen/text` is the one that answers it.
   *
   * Absent on firmware older than this field, which is why the console treats
   * only an explicit `true` as a yes.
   */
  textMode?: boolean;
  /**
   * Whether the bridge can see the source's +5 V (bit 0 of sysStatus). False on
   * the LT6911D, whose "no signal" may just be a screen gone to sleep. Absent on
   * older firmware, which the console reads as true.
   */
  knowsDdc5v?: boolean;
  /** How long the picture has been one flat colour, in ms; 0 when it is not. */
  flatMs?: number;
  /** Frames the capture delivered since boot, encoded or not. */
  frames?: number;
  /** Milliseconds since the last frame arrived; null before the first. */
  frameAgeMs?: number | null;
  /** Latency through the device over the last second, ms: landed -> taken,
   *  published -> sent, landed -> sent, and the worst landed -> sent. */
  lagMs?: { wait: number; send: number; total: number; totalMax: number };
  /** Share of the configured quality in use, 25..100: lower while a viewer's
   *  link cannot keep up. */
  linkPct?: number;
  /** H.264 frames are rearranged on the CPU on this board: fine at 720p,
   *  a few fps at 1080p. */
  h264Cpu?: boolean;
  /** The recorder. Absent on firmware without one. */
  record?: RecordStatus;
  /** Why a screenshot cannot be saved now, or null when it can. */
  screenshotBlocked?: string | null;
  /** The active device profile's id. Absent on firmware without profiles. */
  profile?: number;
  /** The target's HDD LED: lit or blinking now. null when it is not wired, absent on older firmware. */
  hdd?: boolean | null;
  /** The KVM switch in front of several machines, null when there is none. */
  kvmSwitch?: KvmSwitch | null;
  /** Internal RAM ran low and the device closed connections to free some.
   *  null when it has not, absent on older firmware. */
  memLow?: MemLow | null;
}

/** A low-memory episode, as the device reports it while it lasts. */
export interface MemLow {
  seconds: number;
  freeKb: number;
  lowestKb: number;
  /** Connections closed so far in this episode. */
  closed: number;
  /** Allocations that failed in this episode. */
  failed: number;
}

export interface RecordStatus {
  on: boolean;
  /** Path on the card, e.g. "VIDEO/20260917-140322.ts". */
  file: string;
  seconds: number;
  bytes: number;
  /** Frames left out because the card fell behind. */
  dropped: number;
  /** Why the last recording ended, or "". */
  stopped: string;
  /** Why a recording cannot start now, or null when it can. */
  blocked: string | null;
  /** The recording is a dashcam clip being saved. */
  event?: boolean;
  /** The dashcam keeps the last minutes in memory. */
  dashcam?: boolean;
  /** The dashcam is switched on, but this board has too little memory for it. */
  dashcamNoMemory?: boolean;
  /** How far back it reaches right now, in seconds. */
  prerollSeconds?: number;
  /** A timelapse keeps one frame every this many seconds; 0 otherwise. */
  timelapse?: number;
  /** While a clip is being saved: seconds of screen still to come. */
  clipSecondsLeft?: number;
  /** Clips written and still being turned into MP4. */
  clipsConverting?: number;
  /** The last clip that became an MP4. */
  lastClip?: string;
}

/**
 * One OTA app slot. `state` is the bootloader's verdict on its image:
 * `valid`/`undefined` boot normally, `pending` is a fresh image awaiting its
 * self-confirmation (a reset now would roll it back), `invalid`/`aborted` failed.
 */
export interface OtaSlot {
  label: string;
  version: string;
  state: "new" | "pending" | "valid" | "invalid" | "aborted" | "undefined";
  /** The slot running right now. */
  running: boolean;
  /** The slot the bootloader boots next; differs from `running` after a switch. */
  boot: boolean;
}

export interface SystemInfo {
  project: string;
  version: string;
  built: string;
  /** The id this board's published image is named with, e.g. "funcev". */
  boardId?: string;
  idf: string;
  partition: string;
  /** A second app slot exists, so an update could be installed. */
  updatable: boolean;
  /** The OTA app slots: version + image state per slot. Absent on older firmware. */
  ota?: OtaSlot[];
  /**
   * Seconds until the running update rolls back, 0 when it is not on trial
   * (keepUpdate / rollbackUpdate). Absent on older firmware.
   */
  trialSeconds?: number;
  uptimeSeconds: number;
  heapFree: number;
  psramFree: number;
  /**
   * Size of the crash dump the last panic left in flash, 0 when there is none.
   * Absent on firmware built without the dump, or on a device whose partition
   * table predates it.
   */
  crashDumpBytes?: number;
  /** This install's random id, sent with the update check (see seen.ts). */
  installId?: string;
  /** The P4's silicon revision, major * 100 + minor (301 = v3.1). Sent with installId. */
  chipRev?: number;
  /** The gamepad the USB device carries (Settings -> Input -> Gamepad, from boot): "" none. */
  usbPad?: "" | "switch" | "xinput" | "xbox";
  /** ESP-KVM Tools: the USB serial port is up in tools mode, and the program said hello on it. */
  tools?: { port: boolean; connected: boolean };
  /** A battery-backed clock chip answered on the I2C bus. */
  rtc?: boolean;
  /** Which one: "DS3231", "PCF8563", "PCF85063", "PCF8523". */
  rtcChip?: string;
  /** That chip's thermometer: the air by the board, not the P4's die. Null without one. */
  boardTempC?: number | null;
  /**
   * The Wi-Fi chip's own firmware (esp-hosted on the C6 or C5), on a build that
   * carries an image to install into it. `fw` is "" when the chip cannot say,
   * which only early builds do. Null or absent otherwise.
   */
  coproc?: {
    fw: string;
    bundled: string;
    /** The chip is up; it only is in a Wi-Fi mode. */
    running: boolean;
    /** The carried image is newer than what runs. */
    update: boolean;
    state: "idle" | "updating" | "done" | "failed";
    percent: number;
    msg: string;
    /** The chip that answered, e.g. "esp32c5"; "" when it cannot say. */
    chip?: string;
    /** It is not the chip this image is for: the board is the twin with the other one. */
    wrongChip?: boolean;
    /** The image for that board, e.g. "p4-poe-db"; "" when there is none. */
    wantImage?: string;
  } | null;
  /** 0 when the sensor is unavailable. */
  tempC: number;
  /**
   * Active network link, when the firmware reports it. `up`/`mbps` are the
   * Ethernet link; `mode` is which link is in use, with the WiFi fields filled
   * when it is "wifi" (station) or "ap" (the device's own hotspot).
   */
  net?: {
    up: boolean;
    mbps: number;
    mode?: "ethernet" | "wifi" | "ap" | "auto";
    /**
     * The link carrying traffic now; differs from `mode` in "auto", and is
     * "usb" while the network over the target's cable stands in for a link
     * that is down.
     */
    active?: "ethernet" | "wifi" | "ap" | "usb";
    /** The board has a wired port, so "auto" can be offered. */
    hasEth?: boolean;
    wifiUp?: boolean;
    rssi?: number;
    ssid?: string;
    apClients?: number;
    /** The name the device answers to; `<hostname>.local` over mDNS. */
    hostname?: string;
    /** Where another device holds that name: what this one got instead, "" if its own. */
    nameTaken?: { lan: string; tailnet: string };
    /** The active link's IPv4 address, "" on a network without one. */
    ip4?: string;
    /** In "auto", the standby WiFi station's address while Ethernet carries traffic. */
    ip4Backup?: string;
    /** The active link's MAC - what a DHCP reservation is keyed on. */
    mac?: string;
    /**
     * The IPv6 addresses the active link holds, most routable first. Nobody
     * chose them - they are autoconfigured - so the console is where an operator
     * finds out what they are. Absent on older firmware, empty on a network
     * without IPv6.
     */
    ipv6?: string[];
    /**
     * The network over the target's USB cable, where this boot offers it:
     * `up` once the target has turned the link on, `ip4` once the target's
     * DHCP server gave an address ("" before). Null when the setting is off,
     * absent on older firmware.
     */
    usb?: { up: boolean; ip4: string; dropped?: string; leftOutBy?: string } | null;
  };
  /**
   * ATX power control state, when the firmware reports it.
   * `enabled` - wired and switched on; `known` - a power LED is sensed, so
   * `on` is meaningful rather than a guess.
   */
  atx?: { enabled: boolean; known: boolean; on: boolean };
  /**
   * MQTT bridge state, when the firmware reports it.
   * `enabled` - turned on with a broker set; `connected` - a live session with
   * the broker right now.
   */
  mqtt?: { enabled: boolean; connected: boolean };
  /**
   * Classic WireGuard tunnel state. `enabled` - on and started; `up` - a
   * handshake with the peer completed. `publicKey` is the device's own key.
   * `awg` - it speaks AmneziaWG. `error` - why it is not running, when the
   * settings are at fault.
   */
  wg?: { enabled: boolean; up: boolean; address: string; publicKey: string; awg?: boolean; error?: string };
  /**
   * Native Tailscale state, when the firmware reports it.
   * `enabled` - turned on and started; `up` - registered with the control plane
   * and ready. `address` is the device's tailnet IP (100.x); `peers` is how many
   * tailnet peers are known.
   */
  ts?: {
    enabled: boolean;
    up: boolean;
    address: string;
    peers: number;
    /** When the node key runs out, Unix epoch seconds; 0 when there is none. */
    keyExpiry?: number;
    keyExpired?: boolean;
  };
}

export type Values = Record<string, number | string | boolean>;

const SETTINGS_URL = "/api/v1/settings";
const SCHEMA_URL = "/api/v1/settings/schema";
const CAPS_URL = "/api/capabilities";
const VIDEO_URL = "/api/v1/video/status";

/**
 * The device says "who is asking?" with a 401, and that is not the same thing
 * as being unreachable: sessions live in the device's memory, so every reboot
 * signs everyone out and a console left open overnight will meet this. Telling
 * the two apart is the difference between "sign in again" and an operator
 * hunting for a network fault that is not there.
 */
export class Unauthorized extends Error {
  constructor() {
    super("the session has ended");
    this.name = "Unauthorized";
    noteSignedOut();
  }
}

/** Fired on window whenever the device answers 401 to a signed-in request. */
export const SIGNED_OUT_EVENT = "espkvm:signed-out";

/** Tell the console the session is gone, so it shows the sign-in form. */
export function noteSignedOut(): void {
  globalThis.window?.dispatchEvent(new Event(SIGNED_OUT_EVENT));
}

/**
 * The message to raise from a failed fetch. The device answers errors with a
 * JSON `{ error }` body; when it does not (a bare status, an empty or unreadable
 * body) fall back to @p fallback. Reads the body once - callers must not have
 * consumed it.
 */
/** The device's { error } text in the active language, or @p fallback. */
function errorText(body: unknown, fallback: string): string {
  const error = (body as { error?: string } | null)?.error;
  return error ? t(error) : fallback;
}

async function errorFromResponse(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}));
  const error = (body as { error?: string }).error;
  return error ? t(error) : fallback;
}

/**
 * Build an Error from a finished XMLHttpRequest whose status was not 2xx: the
 * device's JSON `{ error }` message when the response parses and carries one,
 * otherwise @p fallback.
 */
function rejectFromXhr(xhr: XMLHttpRequest, fallback: string): Error {
  try {
    const body = JSON.parse(xhr.responseText) as { error?: string };
    if (body.error) return new Error(t(body.error));
  } catch {
    /* keep the fallback message */
  }
  return new Error(fallback);
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(t("{url} returned {status}", { url, status: res.status }));
  return (await res.json()) as T;
}

/** A section as the device describes it: the tab, its order, what it is for. */
export interface SettingSection {
  id: string;
  title: string;
  blurb?: string;
}

export interface Schema {
  settings: Setting[];
  sections: SettingSection[];
}

/*
 * The device describes its own settings - the sections, their order, the
 * headings inside them - so nothing here has to keep a list that goes stale
 * whenever a setting is added to the firmware.
 */
export async function loadSchema(): Promise<Schema> {
  const body = await getJson<Schema | Setting[]>(SCHEMA_URL);
  if (Array.isArray(body)) {
    /* An older device: settings only, sections named after their ids. */
    const ids = [...new Set(body.map((s) => s.section))];
    return { settings: body, sections: ids.map((id) => ({ id, title: id })) };
  }
  return body;
}

export async function loadValues(): Promise<Values> {
  return getJson<Values>(SETTINGS_URL);
}

/** Default's values, whatever device profile is active (for an export). */
export async function loadDefaultValues(): Promise<Values> {
  return getJson<Values>(`${SETTINGS_URL}?profile=default`);
}

export async function loadCapabilities(): Promise<Record<string, Capability>> {
  return getJson<Record<string, Capability>>(CAPS_URL);
}

export async function loadSystemInfo(): Promise<SystemInfo> {
  return getJson<SystemInfo>("/api/v1/system/info");
}

/**
 * How the target enumerated us over USB, and the OS inferred from it.
 * `trace` is the raw request fingerprint - if `os` is wrong for a machine,
 * that string is what to send so the heuristic can learn it.
 */
export interface UsbProbe {
  os: "windows" | "macos" | "linux" | "android" | "unknown";
  trace: string;
}

export async function loadUsbProbe(): Promise<UsbProbe> {
  return getJson<UsbProbe>("/api/v1/system/usbprobe");
}

export async function loadVideoStatus(): Promise<VideoStatus> {
  return getJson<VideoStatus>(VIDEO_URL);
}

/**
 * The screen read as characters, when the target is in a text mode - a BIOS, a
 * boot loader, a console. `text` is the whole screen with the rows joined by
 * newlines; `cols`/`rows` describe the grid, so it can be laid over the video
 * cell for cell.
 */
export interface ScreenText {
  cols: number;
  rows: number;
  cellWidth: number;
  cellHeight: number;
  /** Where the grid starts in the frame - a UEFI console centres its text. */
  originX: number;
  originY: number;
  /** The frame it was read from, so the grid can be scaled onto any size. */
  width: number;
  height: number;
  confidence: number;
  ageMs: number;
  text: string;
  /**
   * Cells drawn the other way round from the rest of the screen, as runs of
   * [row, column, length] - which on a character screen is what a selection is:
   * the menu row you are on, a highlighted button. Absent when there are none.
   */
  highlight?: number[][];
}

/**
 * Null is the ordinary answer, not a failure: a machine that has finished
 * booting is showing a picture, and there is nothing to read.
 */
export async function loadScreenText(): Promise<ScreenText | null> {
  const res = await fetch("/api/v1/screen/text", { cache: "no-store" });
  if (res.status === 401) throw new Unauthorized();
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(t("/api/v1/screen/text returned {status}", { status: res.status }));
  return (await res.json()) as ScreenText;
}

/**
 * Write settings. The device validates and applies all or none, so a rejected
 * value never leaves the interface showing something the device is not doing.
 * @returns every setting as the device now sees it
 */
export async function saveSettings(patch: Values): Promise<Values> {
  const res = await fetch(SETTINGS_URL, {
    method: "PUT",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (res.status === 401) throw new Unauthorized();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(errorText(body, t("settings write failed ({status})", { status: res.status })));
  }
  return body as Values;
}

/* ---- WebRTC video ------------------------------------------------------ */

/** The device's answer to a WebRTC offer, and the session's number. */
export interface WebrtcAnswer {
  id: number;
  sdp: string;
}

export async function webrtcOffer(sdp: string): Promise<WebrtcAnswer> {
  const res = await fetch("/api/v1/video/webrtc", {
    method: "POST",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ sdp }),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("WebRTC offer failed ({status})", { status: res.status })));
  return (await res.json()) as WebrtcAnswer;
}

/** Best effort, and it survives the page going away. */
export function webrtcClose(id: number): void {
  void fetch(`/api/v1/video/webrtc?id=${id}`, {
    method: "DELETE",
    headers: CONSOLE_HEADER,
    keepalive: true,
  }).catch(() => undefined);
}

/** Sound on or off in a WebRTC session that offered audio. Best effort. */
export function webrtcSound(id: number, on: boolean): void {
  void fetch(`/api/v1/video/webrtc/sound?id=${id}&on=${on ? 1 : 0}`, {
    method: "POST",
    headers: CONSOLE_HEADER,
  }).catch(() => undefined);
}

/* ---- runbooks ---------------------------------------------------------- */

export type RunbookState = "idle" | "running" | "done" | "failed" | "stopped";

export interface RunbookStatus {
  state: RunbookState;
  name: string;
  /** 1-based: the step running, or the one the run ended on. */
  step: number;
  steps: number;
  /** That step as written. */
  line: string;
  message: string;
  elapsedMs: number;
}

export async function loadRunbookStatus(): Promise<RunbookStatus> {
  return getJson<RunbookStatus>("/api/v1/runbooks/status");
}

async function postRunbooks(action: string, body?: unknown): Promise<void> {
  const res = await fetch(`/api/v1/runbooks/${action}`, {
    method: "POST",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ? t(j.error) : t("runbook {action} failed ({status})", { action, status: res.status }));
  }
}

/** Start a saved runbook on the device. Rejects with the device's reason. */
export async function runRunbook(name: string): Promise<void> {
  return postRunbooks("run", { name });
}

export async function stopRunbook(): Promise<void> {
  return postRunbooks("stop");
}

/**
 * Reconnect the HDMI source: a hotplug cycle, or a reset of the capture chip
 * where there is no hotplug line. The target sees a monitor replugged.
 */
export async function reconnectSource(): Promise<void> {
  const res = await fetch("/api/v1/video/reconnect", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ? t(j.error) : t("reconnect failed ({status})", { status: res.status }));
  }
}

/* ---- schedules --------------------------------------------------------- */

export interface ScheduleStatus {
  enabled: boolean;
  /** SNTP has set the clock; nothing fires until it has. */
  clockValid: boolean;
  /** Local time on the device, or "" before the clock is set. */
  now: string;
  tz: string;
  count: number;
  lastName: string;
  lastAction: string;
  lastAt: string;
}

export async function loadScheduleStatus(): Promise<ScheduleStatus> {
  return getJson<ScheduleStatus>("/api/v1/schedules/status");
}

/** Fire a saved schedule's action now, ignoring its clock and enabled flag. */
export async function runSchedule(name: string): Promise<void> {
  const res = await fetch("/api/v1/schedules/run", {
    method: "POST",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ? t(j.error) : t("schedule run failed ({status})", { status: res.status }));
  }
}

/* ---- notifications ----------------------------------------------------- */

export interface NotifyStatus {
  enabled: boolean;
  /** "ok", or why the last send failed; "nothing sent yet" at first. */
  lastResult: string;
  lastAt: string;
  /** Per route setting (notify_tg_ev...), whether that channel is set up. */
  ready?: Record<string, boolean>;
  /** The last "find chats" run; missing on firmware that predates it. */
  telegram?: TelegramChats;
}

export interface TelegramChat {
  /** A string: group ids do not fit a JS number safely in every case. */
  id: string;
  /** private, group, supergroup or channel. */
  type: string;
  name: string;
}

export interface TelegramChats {
  state: "idle" | "running" | "ok" | "error";
  error: string;
  /** The bot's username, without the @. */
  bot: string;
  chats: TelegramChat[];
}

/** The target's USB port: functions, their cost, what is on now (state/usb.ts). */
export async function loadUsb(signal?: AbortSignal): Promise<UsbPort> {
  return getJson<UsbPort>("/api/v1/usb", signal);
}

export async function loadNotifyStatus(): Promise<NotifyStatus> {
  return getJson<NotifyStatus>("/api/v1/notify/status");
}

/** Ask the device to list the chats that wrote to the saved bot. */
export async function findTelegramChats(): Promise<void> {
  const res = await fetch("/api/v1/notify/chats", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(t("finding chats failed ({status})", { status: res.status }));
}

export interface WifiNetwork {
  ssid: string;
  /** dBm. */
  rssi: number;
  /** wifi_auth_mode_t: 0 = open. */
  auth: number;
}

export interface WifiScan {
  status: "idle" | "scanning" | "done" | "error";
  aps: WifiNetwork[];
  /** Why the scan failed; missing on older firmware. */
  error?: string;
}

/** Start a Wi-Fi scan on the device; the results come from loadWifiScan(). */
export async function startWifiScan(): Promise<void> {
  const res = await fetch("/api/v1/wifi/scan", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("scan failed ({status})", { status: res.status })));
}

export async function loadWifiScan(): Promise<WifiScan> {
  return getJson<WifiScan>("/api/v1/wifi/scan");
}

/**
 * Queue a test notification on the device: to every channel set up, or to the
 * one whose routing setting is @p channel ("notify_ntfy_ev").
 */
export async function testNotify(channel?: string): Promise<void> {
  const res = await fetch("/api/v1/notify/test", {
    method: "POST",
    headers: channel ? { ...CONSOLE_HEADER, "Content-Type": "application/json" } : CONSOLE_HEADER,
    body: channel ? JSON.stringify({ channel }) : undefined,
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(t("test failed ({status})", { status: res.status }));
}

export async function resetSettings(): Promise<Values> {
  const res = await fetch(`${SETTINGS_URL}/reset`, { method: "POST", headers: CONSOLE_HEADER });
  if (!res.ok) throw new Error(t("reset failed ({status})", { status: res.status }));
  return (await res.json()) as Values;
}

/**
 * Wake the target with a Wake-on-LAN magic packet. The target's MAC is a
 * setting; the device sends the packet from its own network interface.
 */
export async function wakeTarget(): Promise<void> {
  const res = await fetch("/api/v1/power/wake", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("wake failed ({status})", { status: res.status })));
}

/**
 * Power the target on over USB: the wake signal a keyboard key sends. Wakes a
 * sleeping target, and one that is off when its BIOS powers on from the
 * keyboard. The device waits up to 3 s for the target to answer.
 */
export type UsbPowerResult = "awake" | "woke" | "no answer";

export async function powerOnUsb(): Promise<UsbPowerResult> {
  const res = await fetch("/api/v1/power/usb", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("power on failed ({status})", { status: res.status })));
  return ((await res.json()) as { status: UsbPowerResult }).status;
}

/** The toast for each answer, shared by the power menu and the no-signal screen. */
export const USB_POWER_TEXT: Record<UsbPowerResult, string> = {
  awake: tm("The target is already on: its USB is running"),
  woke: tm("The target woke up"),
  "no answer": tm(
    "Sent the USB wake signal. If the target stays off, its BIOS does not power on from USB",
  ),
};

/** A device on the HDMI-CEC line, as the device last heard it. */
export interface CecDevice {
  la: number;
  name: string;
  type: string;
  physAddr?: string;
  vendor?: string;
  power: string;
  version?: string;
  seenMs: number;
}

export interface CecLogEntry {
  ms: number;
  dir: "tx" | "rx";
  hex: string;
  result?: string;
}

export interface CecStatus {
  available: boolean;
  running: boolean;
  ownAddr: number;
  active: number;
  /** Where an action without an address goes; -1 when nobody is there. */
  target: number;
  devices: CecDevice[];
  log: CecLogEntry[];
}

/** ESP-KVM Tools on the target, as the device sees it. */
export interface ToolsStatus {
  mode: "off" | "console" | "tools";
  port: boolean;
  connected: boolean;
  version?: string;
  os?: "linux" | "windows" | "darwin" | string;
  ops?: string[];
}

/** What ESP-KVM Tools says about its machine. */
export interface ToolsMachine {
  hostname: string;
  os: string;
  osName?: string;
  arch: string;
  uptimeS?: number;
  user?: string;
  ifaces: { name: string; mac?: string; ips: string[] }[];
}

/**
 * A refusal from ESP-KVM Tools, with its code: not_allowed (switched off on the
 * machine), no_desktop, locked, bad_params, failed.
 */
export class ToolsError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

async function toolsFetch<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1/tools${path}`, {
    method: body === undefined ? "GET" : "POST",
    cache: "no-store",
    headers: body === undefined ? {} : { "Content-Type": "application/json", ...CONSOLE_HEADER },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) throw new Unauthorized();
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) throw new ToolsError(data.error ? t(data.error) : t("the ESP-KVM Tools request failed ({status})", { status: res.status }), data.code ?? "failed");
  return data as T;
}

export const getTools = () => toolsFetch<ToolsStatus>("");
export const getToolsMachine = () => toolsFetch<ToolsMachine>("/info");
export const getToolsClipboard = async () => (await toolsFetch<{ text: string }>("/clipboard")).text;
export const setToolsClipboard = async (text: string) => void (await toolsFetch("/clipboard", { text }));
export const toolsPower = async (action: "shutdown" | "reboot") => void (await toolsFetch("/power", { action }));

export async function getCec(): Promise<CecStatus> {
  return getJson<CecStatus>("/api/v1/cec");
}

/** One tailnet peer and how traffic reaches it. */
export interface TailscalePeer {
  ip: string;
  name: string;
  /** Owner's Tailscale login, "" when the netmap did not say. */
  user: string;
  userName: string;
  /** The netmap's view; null when it did not say. */
  online: boolean | null;
  path: "direct" | "relay";
  /** The direct address in use, "" over the relay. */
  endpoint: string;
  /** The peer's home relay region ("fra"). */
  relay: string;
  /** Last probe round trip in ms, absent before the first. */
  ms?: number;
  msDirect?: boolean;
}

export interface TailscaleStatus {
  state: "off" | "waiting" | "connecting" | "login" | "refused" | "up";
  address: string;
  name: string;
  /** Open this to approve the device, while state is "login". */
  loginUrl: string;
  error: string;
  keyExpiry: number;
  keyExpired: boolean;
  relay: { region: string; up: boolean };
  peers: TailscalePeer[];
}

export interface PushBrowser {
  id: number;
  name: string;
  /** The push service, e.g. "fcm.googleapis.com". */
  host: string;
  /** Unix seconds, 0 when the device had no clock. */
  added: number;
}

export interface PushInfo {
  /** The device's VAPID public key, base64url. */
  key: string;
  browsers: PushBrowser[];
}

export async function getPush(): Promise<PushInfo> {
  return getJson<PushInfo>("/api/v1/push");
}

async function pushPost(path: string, body: unknown): Promise<{ id?: number }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...CONSOLE_HEADER },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("Push request failed ({status})", { status: res.status })));
  return res.json();
}

/** Hand a browser's push subscription to the device. Returns its id there. */
export async function pushSubscribe(sub: PushSubscriptionJSON, name: string): Promise<number> {
  const r = await pushPost("/api/v1/push/subscribe", { ...sub, name });
  return r.id ?? -1;
}

export async function pushRemove(which: { id: number } | { endpoint: string }): Promise<void> {
  await pushPost("/api/v1/push/remove", which);
}

export async function getTailscale(): Promise<TailscaleStatus> {
  return getJson<TailscaleStatus>("/api/v1/tailscale");
}

/** Forget this device's tailnet keys and auth key. */
export async function tailscaleLogout(): Promise<void> {
  const res = await fetch("/api/v1/tailscale/logout", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...CONSOLE_HEADER },
    body: "{}",
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("Tailscale logout failed ({status})", { status: res.status })));
}

async function cecPost(path: string, body: unknown): Promise<Response> {
  const res = await fetch(`/api/v1/cec/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...CONSOLE_HEADER },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("HDMI-CEC {path} failed ({status})", { path, status: res.status })));
  return res;
}

/** Press and release one remote key ("up", "select", "play", ...) on a CEC device. */
export async function cecKey(key: string, la?: number): Promise<void> {
  await cecPost("key", la === undefined ? { key } : { key, la });
}

/** Put a CEC device to sleep, or ask it to wake. Without `la`, the active source. */
export async function cecPower(action: "standby" | "wake", la?: number): Promise<void> {
  await cecPost("power", la === undefined ? { action } : { action, la });
}

export async function cecScan(): Promise<void> {
  await cecPost("scan", {});
}

/** One raw frame, e.g. "04 8f"; answers how the line took it ("ok", "nack", ...). */
export async function cecSend(hex: string): Promise<string> {
  const res = await cecPost("send", { hex });
  return ((await res.json()) as { tx: string }).tx;
}

/**
 * ATX power actions: "press" the target's front-panel buttons through the
 * device's optocouplers. Each returns as soon as the press is queued; the
 * device holds the pulse itself. `click` is a normal power tap, `hold` is a
 * five-second hard off, `reset` taps the reset button.
 */
async function powerAction(action: "click" | "hold" | "reset"): Promise<void> {
  const res = await fetch(`/api/v1/power/${action}`, { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("power {action} failed ({status})", { action, status: res.status })));
}

/**
 * Present the keyboard and mouse to the target again, as if the cable had been
 * pulled and put back. What it is for: the device restarted (an update, above
 * all) while the target stayed on, so the target still holds a connection this
 * side has forgotten and input goes nowhere. Neither machine is restarted.
 */
export async function replugUsb(): Promise<void> {
  const res = await fetch("/api/v1/hid/reattach", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("re-plug failed ({status})", { status: res.status })));
}

/** Where the KVM switch is. `machine` counts from 1. */
export interface KvmSwitch {
  /** null while a network switch has not answered yet. */
  machine: number | null;
  machines: number;
  /** Presses or a command are still going out. */
  busy: boolean;
  /** A network switch did not answer the last command. */
  error?: boolean;
}

/** The machines' names from the kvmsw_names setting, "Machine N" where none is given. */
export function machineNames(names: unknown, count: number): string[] {
  const given = String(names ?? "")
    .split(",")
    .map((n) => n.trim());
  return Array.from({ length: count }, (_, i) => given[i] || `Machine ${i + 1}`);
}

/** Move the KVM switch to @p machine (from 1), or to the next one without it. */
export async function selectMachine(machine?: number): Promise<void> {
  const q = machine ? `?machine=${machine}` : "";
  const res = await fetch(`/api/v1/power/switch${q}`, { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("switching failed ({status})", { status: res.status })));
}

export const powerClick = () => powerAction("click");
export const powerHold = () => powerAction("hold");
export const powerReset = () => powerAction("reset");

/**
 * Install the Wi-Fi chip firmware this build carries. Returns at once; the
 * progress is in system info under `coproc`, and the device restarts after.
 */
export async function updateCoproc(): Promise<void> {
  const res = await fetch("/api/v1/wifi/coproc/update", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("the device answered {status}", { status: res.status })));
}

/** Reboot the device itself (not the target). It drops off the network briefly. */
export async function restartDevice(): Promise<void> {
  const res = await fetch("/api/v1/system/restart", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(t("restart failed ({status})", { status: res.status }));
}

/**
 * Point the bootloader at the given OTA slot and restart onto it. The device
 * refuses a slot without a valid image, so this cannot brick it; the caller then
 * waits for it to come back the same way an update does.
 */
/*
 * An update on trial: the device goes back to the previous image unless a
 * console keeps the new one in time. What proves the new image is not that it
 * booted but that the console that installed it can reach it again - through
 * the same VPN, Wi-Fi and TLS.
 */
export const TRIAL_SECONDS = 600;

/** Keep the update that is on trial. */
export async function keepUpdate(): Promise<void> {
  const res = await fetch("/api/v1/system/update/keep", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("could not keep the update ({status})", { status: res.status })));
}

/** Drop the update that is on trial: the device restarts onto the previous image. */
export async function rollbackUpdate(): Promise<void> {
  const res = await fetch("/api/v1/system/update/rollback", { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("could not roll back ({status})", { status: res.status })));
}

export async function switchBootSlot(label: string): Promise<void> {
  const res = await fetch("/api/v1/system/boot-slot", {
    method: "POST",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ label }),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("switch to {label} failed ({status})", { label, status: res.status })));
}

/** Which TLS certificate the device is serving. `custom` is the operator's own. */
export interface TlsStatus {
  https: boolean;
  custom: boolean;
  /** Let's Encrypt over Tailscale; absent on older firmware. */
  acme?: AcmeStatus | null;
}

/** The Let's Encrypt certificate for the tailnet name. Times are Unix seconds. */
export interface AcmeStatus {
  /** The ts_cert setting. */
  enabled: boolean;
  /** Tailscale is connected. */
  tailscale: boolean;
  /** The name Tailscale will help certify; "" when HTTPS certificates are off for the tailnet. */
  domain: string;
  /** The device's tailnet name. */
  name: string;
  busy: boolean;
  step: string;
  error: string;
  /** The name on the certificate being served, "" for none. */
  cert: string;
  expires: number;
  staging: boolean;
  lastTry: number;
  nextTry: number;
}

/** Get or renew the Let's Encrypt certificate now; it runs in the background. */
export async function runAcme(staging = false): Promise<void> {
  const res = await fetch("/api/v1/tls/acme", {
    method: "POST",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ staging }),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("could not start ({status})", { status: res.status })));
}

export async function getTlsStatus(): Promise<TlsStatus> {
  const res = await fetch("/api/v1/tls", { cache: "no-store" });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(t("tls status failed ({status})", { status: res.status }));
  return (await res.json()) as TlsStatus;
}

/**
 * Install an operator certificate: one PEM blob, the certificate chain (leaf
 * first) followed by its private key - exactly `cat fullchain.pem privkey.pem`.
 * The device validates it, stores it, and restarts to apply.
 */
export async function installCert(pem: string): Promise<void> {
  const res = await fetch("/api/v1/tls/cert", {
    method: "PUT",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/x-pem-file" },
    body: pem,
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("certificate rejected ({status})", { status: res.status })));
}

/** Remove the operator certificate and revert to the self-signed one; restarts. */
export async function revertCert(): Promise<void> {
  const res = await fetch("/api/v1/tls/cert", { method: "DELETE", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("revert failed ({status})", { status: res.status })));
}

/** How an upload ended, once every byte of the image was on the wire. */
export interface UpdateOutcome {
  /**
   * The device answered "written" - the image is in the spare slot and the
   * reboot is armed. When false the socket died after the last byte went out
   * without a reply, which is ambiguous: the write may well have succeeded and
   * the restart simply beaten the response out of the door. The caller decides
   * by watching for the device to come back.
   */
  confirmed: boolean;
}

/**
 * Send a firmware image. The device writes it to the inactive slot and
 * restarts; if the new image never comes up, the bootloader returns to this
 * one, so the failure mode is a reboot rather than a dead device.
 *
 * @param trial      seconds the new image stays on trial after it boots
 *                   (TRIAL_SECONDS), 0 for none.
 * @param onProgress fraction of the image handed to the socket, 0..1.
 * @param onSent     the last byte is out; from here the device is writing and
 *                   verifying on its own and there is no progress to report,
 *                   only waiting.
 */
export function uploadFirmware(
  file: Blob,
  trial: number,
  onProgress?: (fraction: number) => void,
  onSent?: () => void,
): Promise<UpdateOutcome> {
  /* XMLHttpRequest, not fetch, for the upload progress: writing a firmware image
     takes seconds and the operator needs to see it move, not wonder if it hung. */
  return new Promise((resolve, reject) => {
    let sent = false;
    const xhr = new XMLHttpRequest();
    xhr.open("POST", trial ? `/api/v1/system/update?trial=${trial}` : "/api/v1/system/update");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-ESP-KVM", "1");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.upload.onload = () => {
      sent = true;
      onProgress?.(1);
      onSent?.();
    };
    xhr.onload = () => {
      if (xhr.status === 401) return reject(new Unauthorized());
      if (xhr.status >= 200 && xhr.status < 300) return resolve({ confirmed: true });
      reject(rejectFromXhr(xhr, t("update failed ({status})", { status: xhr.status })));
    };
    xhr.onerror = () => {
      /* A drop before the image was fully sent is a plain failure; one after it
         is the device restarting on top of its own reply, so report it as an
         unconfirmed success rather than an error the operator cannot act on. */
      if (sent) return resolve({ confirmed: false });
      reject(new Error(t("update failed: the connection dropped")));
    };
    xhr.send(file);
  });
}

/**
 * Wait for the device to answer again after a restart.
 *
 * Any HTTP reply counts as back, 401 included: the reboot wiped the sessions
 * that live in RAM, so a refusal is still proof that a server is listening.
 * The first poll is held back a moment - the old firmware answers for about a
 * second after it promises to restart, and taking that for the new one would
 * declare victory before the reboot even started.
 *
 * @returns true if it came back within @p timeoutMs.
 */
/** How long one attempt may sit on a silent socket before it is abandoned. */
const ATTEMPT_MS = 3000;

export async function waitForDevice(
  timeoutMs = 90_000,
  graceMs = 4000,
  onTick?: (elapsedMs: number) => void,
): Promise<boolean> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const started = Date.now();
  const deadline = started + graceMs + timeoutMs;

  /*
   * The clock runs on its own timer, not on the polling loop.
   *
   * A device that is down does not refuse the connection - it says nothing, and
   * the fetch sits there until the browser gives up on it, which can be most of
   * a minute. Counting inside that loop meant the number on screen froze the
   * moment the first request went out, which looks exactly like the console
   * having crashed. Each attempt gets its own deadline for the same reason:
   * one silent socket must not eat the whole wait.
   */
  const tick = onTick ? window.setInterval(() => onTick(Date.now() - started), 250) : 0;
  onTick?.(0);
  try {
    await sleep(graceMs);
    for (;;) {
      const ctrl = new AbortController();
      const giveUp = window.setTimeout(() => ctrl.abort(), ATTEMPT_MS);
      try {
        const res = await fetch("/api/v1/system/info", { cache: "no-store", signal: ctrl.signal });
        if (res.ok || res.status === 401) return true;
      } catch {
        /* still down - that is the expected answer for most of this loop */
      } finally {
        window.clearTimeout(giveUp);
      }
      if (Date.now() >= deadline) return false;
      await sleep(1000);
    }
  } finally {
    if (tick) window.clearInterval(tick);
  }
}

/**
 * Every published release, straight from GitHub.
 *
 * Only the list comes from the browser. The images cannot: the host serving
 * release assets sends no cross-origin header, so a fetch from this page is
 * refused however the URL is reached - including through the API's own asset
 * route, which redirects to that same host. Which is why installing an earlier
 * release is the device's job, and why it is off until someone turns it on.
 */
export interface PublishedRelease {
  version: string;
  published?: string;
  notes?: string;
  /** False when this release carries no image for the board we are talking to. */
  hasImage: boolean;
}

const RELEASES_URL = "https://api.github.com/repos/espkvm/espkvm/releases?per_page=30";
/*
 * GitHub allows 60 unauthenticated API calls an hour, counted per IP - and the
 * IP here is the operator's, since the browser makes this call, so it is shared
 * with every other tab and machine behind the same address. One request per
 * click is not much, but a page reload would spend another, and a list of
 * releases is not worth being fresh to the second. Held for ten minutes.
 */
const RELEASES_CACHE_KEY = "espkvm.releases";
/* Keyed by board: `hasImage` is answered for one board, not in general. */
const releasesCacheKey = (boardId: string | undefined) => `${RELEASES_CACHE_KEY}.${boardId ?? "any"}`;
const RELEASES_CACHE_MS = 10 * 60 * 1000;

/** What the rate-limit headers say, when they say we have run out. */
function rateLimitMessage(res: Response): string | null {
  if (res.status !== 403 && res.status !== 429) return null;
  if (res.headers.get("x-ratelimit-remaining") !== "0") return null;
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  const when = Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000) : null;
  const text = t(
    "GitHub is rate-limiting this network - 60 requests an hour, counted per address, shared with anything else here that talks to it.",
  );
  return when
    ? `${text} ${t("It resets at {time}.", { time: when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}`
    : text;
}

export async function listReleases(boardId: string | undefined): Promise<PublishedRelease[]> {
  try {
    const held = sessionStorage.getItem(releasesCacheKey(boardId));
    if (held) {
      const { at, list } = JSON.parse(held) as { at: number; list: PublishedRelease[] };
      if (Date.now() - at < RELEASES_CACHE_MS) return list;
    }
  } catch {
    /* private window, or something else wrote nonsense there: just ask */
  }
  const res = await fetch(RELEASES_URL);
  if (!res.ok) throw new Error(rateLimitMessage(res) ?? t("GitHub answered {status}", { status: res.status }));
  const body = (await res.json()) as Array<{
    tag_name?: string;
    published_at?: string;
    html_url?: string;
    prerelease?: boolean;
    draft?: boolean;
    assets?: Array<{ name?: string }>;
  }>;
  const list = body
    .filter((r) => r.tag_name && !r.draft)
    .map((r) => ({
      version: r.tag_name as string,
      published: r.published_at,
      notes: webLink(r.html_url),
      /* Named exactly as the release workflow builds it, so an id this device
         reports and a file that exists are the same test. */
      hasImage: boardId
        ? (r.assets ?? []).some((a) => a.name === `espkvm-${r.tag_name}-${boardId}.bin`)
        : true,
    }));
  try {
    sessionStorage.setItem(releasesCacheKey(boardId), JSON.stringify({ at: Date.now(), list }));
  } catch {
    /* nothing to remember it with; the list still works, it just costs a
       request again after a reload */
  }
  return list;
}

export interface InstallStatus {
  state: "idle" | "running" | "done" | "failed";
  percent: number;
  version: string;
  message: string;
}

/** Ask the device to fetch and install a published release. Returns at once. */
export async function installRelease(version: string, trial = 0): Promise<void> {
  const res = await fetch("/api/v1/system/install", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ESP-KVM": "1" },
    body: JSON.stringify(trial ? { version, trial } : { version }),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ? t(body.error) : t("the device answered {status}", { status: res.status }));
  }
}

export async function installStatus(): Promise<InstallStatus> {
  const res = await fetch("/api/v1/system/install", { cache: "no-store" });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(t("the device answered {status}", { status: res.status }));
  return (await res.json()) as InstallStatus;
}

/**
 * A published build, as described by the manifest the project's CI writes.
 *
 * The check happens here, in the browser, and never on the device: a KVM sits
 * in networks that have no way out, and one that quietly talks to the internet
 * is not what belongs there. The browser fetches the image and hands it to the
 * device through the same endpoint as a manual upload.
 */
export interface FirmwareRelease {
  version: string;
  /** Absolute URL of the image, resolved against the manifest. */
  url: string;
  size?: number;
  released?: string;
  /** Where a human can read what changed. */
  notes?: string;
  /** The board the image is for, and what the project asks its owners (report.ts). */
  board?: string;
  ask?: string;
}

export async function fetchRelease(manifestUrl: string): Promise<FirmwareRelease> {
  const res = await fetch(manifestUrl, { cache: "no-store" });
  if (!res.ok) throw new Error(t("the update manifest returned {status}", { status: res.status }));
  const body = (await res.json()) as {
    version?: string;
    file?: string;
    size?: number;
    released?: string;
    notes?: string;
    board?: string;
    ask?: string;
  };
  if (!body.version || !body.file) throw new Error(t("the update manifest is missing a version"));
  return {
    version: body.version,
    url: new URL(body.file, manifestUrl).href,
    size: body.size,
    released: body.released,
    notes: webLink(body.notes),
    board: body.board,
    ask: body.ask,
  };
}

/** @p url when it is an http(s) link; a manifest is not trusted to give anything else. */
export function webLink(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const p = new URL(url).protocol;
    return p === "https:" || p === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Compare two release versions, e.g. "v1.2.0" against "v1.10.0".
 *
 * @returns a negative number when @p a is older, 0 when they match, positive
 *          when @p a is newer, and null when either side is not a release at
 *          all - an untagged build reports the commit it came from, and no
 *          ordering between that and a version number is meaningful.
 */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string): number[] | null => {
    /* Tags are written v1.2.3, and "v.1.2.3" is common enough to accept. */
    const m = /^v\.?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(v.trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
  };
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

/**
 * Fetch the image itself, so it can be handed to the device.
 *
 * Read as a stream rather than a blob so the download has a progress of its
 * own: it is the first of the three waits in an install and, on a slow link,
 * easily the longest. If the server sends no length to measure against, fall
 * back to the plain read and leave the caller with no fraction to show.
 */
export async function downloadFirmware(
  release: FirmwareRelease,
  onProgress?: (fraction: number) => void,
): Promise<Blob> {
  const res = await fetch(release.url, { cache: "no-store" });
  if (!res.ok) throw new Error(t("downloading {version} returned {status}", { version: release.version, status: res.status }));
  const total = Number(res.headers.get("content-length")) || release.size || 0;
  if (!onProgress || !total || !res.body) return await res.blob();

  const reader = res.body.getReader();
  const parts: BlobPart[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as BlobPart);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  return new Blob(parts);
}

/* ---- virtual media -------------------------------------------------------
 *
 * Images live on the microSD card; the device serves the selected one to the
 * target over USB. The card is the store, so the browser only lists, uploads
 * and deletes - it never holds an image itself.
 */

export interface StorageImage {
  name: string;
  size: number;
}

/**
 * The built-in rescue image, kept in a flash partition and served over the same
 * USB drive as the card's files. It needs no card and, unlike the card, can be
 * written from here. Selected as the active medium by the reserved name
 * "@rescue".
 */
export interface RescueInfo {
  /** The rescue partition exists on this device (absent on an older table). */
  supported: boolean;
  /** It holds an image, so it can be offered to the target. */
  hasImage: boolean;
  /** Partition size - the largest image it can hold. */
  capacityBytes: number;
}

/** The reserved active-medium name that selects the on-flash rescue image. */
export const RESCUE_MEDIUM = "@rescue";

/** The reserved active-medium name that hands the whole microSD card to the target. */
export const WHOLE_SD_MEDIUM = "@wholesd";

/** The reserved active-medium name that serves the image at the msc_url setting. */
export const URL_MEDIUM = "@url";

/** An image the target reads from a web server, without it going onto the card. */
export interface UrlMediumInfo {
  url: string;
  /** "connecting" until the server answered, "error" while it does not (retried). */
  state: "off" | "connecting" | "ready" | "error";
  message: string;
  size: number;
}

export interface StorageInfo {
  mounted: boolean;
  totalBytes: number;
  freeBytes: number;
  /** File name currently offered to the target, or "" when ejected. */
  active: string;
  images: StorageImage[];
  /** Whether the device can upload/delete; false when the card is read-only. */
  writable: boolean;
  /** Why writing is unavailable, when it is. */
  writeReason?: string;
  /** The whole card is handed to the target read-write; the firmware is off the FS. */
  handedOver?: boolean;
  /** The on-flash rescue image, present on devices whose table has it. */
  rescue?: RescueInfo;
  /** The image at a URL, when the firmware has it. */
  url?: UrlMediumInfo;
  /** A file a console tab serves from its computer. */
  browser?: { state: "off" | "serving" | "waiting"; name: string; size: number };
  /** Card clock now, kHz. It starts at the fastest that works and only goes down. */
  busKhz?: number;
  /** Failed transfers since the mount; each one slowed the bus. */
  busErrors?: number;
  /** The clock it started at, and climbs back to. */
  busMaxKhz?: number;
  /** Seconds until it tries one step faster again; 0 when not slowed. */
  busRetryS?: number;
}

export async function loadImages(): Promise<StorageInfo> {
  return getJson<StorageInfo>("/api/v1/storage/images");
}

/** A download the device runs itself, from a URL onto the card or the rescue slot. */
export interface FetchStatus {
  state: "idle" | "running" | "done" | "error" | "cancelled";
  dest?: "card" | "rescue";
  url?: string;
  name?: string;
  bytes: number;
  /** -1 when the server did not say. */
  total: number;
  rateBps: number;
  message: string;
}

/** The netboot.xyz boot menu: small enough for the rescue slot. */
export const NETBOOT_XYZ_ISO = "https://boot.netboot.xyz/ipxe/netboot.xyz.iso";

export function loadFetch(): Promise<FetchStatus> {
  return getJson<FetchStatus>("/api/v1/storage/fetch");
}

async function postFetch(path: string, body?: unknown): Promise<void> {
  const res = await fetch(`/api/v1/storage/fetch${path}`, {
    method: "POST",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("the download did not start ({status})", { status: res.status })));
}

/** Start a download; rejects with the device's reason (no card, too big, busy). */
export function startFetch(url: string, dest: "card" | "rescue", name?: string): Promise<void> {
  return postFetch("", { url, dest, ...(name ? { name } : {}) });
}

export function cancelFetch(): Promise<void> {
  return postFetch("/cancel");
}

/* The device reads a body length as 32 bits, so a file of 4 GB and over goes
   in parts of this size, each appended at its offset. */
const UPLOAD_MAX = 2 ** 32;
const UPLOAD_PART = 2 ** 31;

/**
 * Stream a file to the card. Uses XMLHttpRequest, not fetch, for one reason:
 * an image is measured in gigabytes and the operator needs to see it move.
 * fetch gives no upload progress; XHR does.
 */
export function uploadImage(
  file: File,
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (file.size < UPLOAD_MAX) return uploadPart(file, file.name, 0, file.size, onProgress, signal);
  return (async () => {
    for (let at = 0; at < file.size; at += UPLOAD_PART) {
      const part = file.slice(at, Math.min(at + UPLOAD_PART, file.size));
      await uploadPart(part, file.name, at, file.size, onProgress, signal);
    }
  })();
}

function uploadPart(
  body: Blob,
  name: string,
  offset: number,
  total: number,
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const at = offset ? `&offset=${offset}` : "";
    xhr.open("POST", `/api/v1/storage/upload?name=${encodeURIComponent(name)}${at}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-ESP-KVM", "1");
    trackUpload(xhr, onProgress, offset, total);
    cancelWith(xhr, signal, reject);
    xhr.onload = () => {
      if (xhr.status === 401) return reject(new Unauthorized());
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      reject(rejectFromXhr(xhr, t("upload failed ({status})", { status: xhr.status })));
    };
    xhr.onerror = () => reject(new Error(t("upload failed: the connection dropped")));
    xhr.send(body);
  });
}

/**
 * Write an image into the on-flash rescue partition. Same streaming shape as a
 * card upload, but it POSTs the whole body (no name) and the device writes flash
 * directly - which works here where card writes do not. Returns the refreshed
 * storage state the endpoint echoes back.
 */
export function uploadRescue(
  file: File,
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<StorageInfo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/storage/rescue");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-ESP-KVM", "1");
    trackUpload(xhr, onProgress);
    cancelWith(xhr, signal, reject);
    xhr.onload = () => {
      if (xhr.status === 401) return reject(new Unauthorized());
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          return resolve(JSON.parse(xhr.responseText) as StorageInfo);
        } catch {
          return reject(new Error(t("upload succeeded but the reply was unreadable")));
        }
      }
      reject(rejectFromXhr(xhr, t("upload failed ({status})", { status: xhr.status })));
    };
    xhr.onerror = () => reject(new Error(t("upload failed: the connection dropped")));
    xhr.send(file);
  });
}

/** The operator stopped an upload. Not an error worth a red toast. */
export class UploadCancelled extends Error {
  constructor() {
    super("upload cancelled");
  }
}

/* Stopping the request is the whole cancel: the device sees the connection end
   and throws away what it had (a half-written card file, a rescue write). */
function cancelWith(xhr: XMLHttpRequest, signal: AbortSignal | undefined, reject: (e: Error) => void) {
  if (!signal) return;
  if (signal.aborted) {
    reject(new UploadCancelled());
    return;
  }
  signal.addEventListener("abort", () => xhr.abort(), { once: true });
  xhr.onabort = () => reject(new UploadCancelled());
}

export async function deleteImage(name: string): Promise<StorageInfo> {
  const res = await fetch(`/api/v1/storage/delete?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: CONSOLE_HEADER,
  });
  if (res.status === 401) throw new Unauthorized();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(errorText(body, t("delete failed ({status})", { status: res.status })));
  }
  return body as StorageInfo;
}

/** A card clock as "40 MHz" or "6.7 MHz". */
export function formatMhz(khz: number): string {
  const mhz = khz / 1000;
  return `${Number.isInteger(mhz) ? mhz : mhz.toFixed(1)} MHz`;
}

export function formatBytes(n: number): string {
  if (n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const value = n / Math.pow(1024, i);
  return `${i === 0 ? value : value.toFixed(1)} ${units[i]}`;
}

/** A rough duration as "1h 3m", "2m 40s" or "45s"; "--" when not yet known. */
export function formatDuration(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return "--";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/** Live progress of an upload: fraction done, throughput and a time estimate. */
export interface UploadProgress {
  fraction: number; // 0..1
  loaded: number;
  total: number;
  bytesPerSec: number; // smoothed, 0 until the first sample window closes
  secondsLeft: number; // estimate; Infinity until a rate is known
}

/**
 * Attach a progress handler to an upload that reports not just how far along it
 * is but how fast it is going and how long is left - so a multi-GB card image,
 * which is slow by nature, visibly moves instead of looking hung. The rate is an
 * exponential moving average over ~0.25 s windows, which rides out the bursty
 * way the browser drains its send buffer without lagging real speed changes.
 */
function trackUpload(
  xhr: XMLHttpRequest,
  onProgress?: (p: UploadProgress) => void,
  base = 0,
  whole = 0,
): void {
  if (!onProgress) return;
  let lastT = 0;
  let lastLoaded = 0;
  let rate = 0;
  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const now = performance.now();
    if (!lastT) {
      lastT = now;
      lastLoaded = e.loaded;
    } else if (now - lastT >= 250) {
      const inst = ((e.loaded - lastLoaded) * 1000) / (now - lastT);
      rate = rate ? rate * 0.6 + inst * 0.4 : inst;
      lastT = now;
      lastLoaded = e.loaded;
    }
    // A part of a big file reports against the whole file.
    const loaded = base + e.loaded;
    const total = whole || e.total;
    onProgress({
      fraction: total ? loaded / total : 0,
      loaded,
      total,
      bytesPerSec: rate,
      secondsLeft: rate > 0 ? (total - loaded) / rate : Infinity,
    });
  };
}

/** Resolve an enum setting to its name, e.g. mouse_mode -> "absolute". */
export function enumName(schema: Setting[], values: Values, key: string): string | null {
  const entry = schema.find((s) => s.key === key);
  if (!entry?.choices) return null;
  const index = Number(values[key]);
  return entry.choices[index] ?? null;
}

/** Index for an enum setting's name, for writing it back. */
export function enumIndex(schema: Setting[], key: string, name: string): number | null {
  const entry = schema.find((s) => s.key === key);
  if (!entry?.choices) return null;
  const i = entry.choices.indexOf(name);
  return i < 0 ? null : i;
}

/**
 * Why a setting cannot be changed right now, or null when it can.
 * The device's own wording is used so the interface never invents a reason.
 */
export function settingBlockedReason(
  setting: Setting,
  caps: Record<string, Capability>,
): string | null {
  if (!setting.requires) return null;
  const cap = caps[setting.requires];
  if (!cap) return null;
  if (!cap.compiled) return cap.reason ? t(cap.reason) : t("not built into this firmware");
  if (!cap.available) return cap.reason ? t(cap.reason) : t("not available on this hardware");
  return null;
}

export const SECTION_TITLES: Record<string, string> = {
  video: tm("Video"),
  input: tm("Input"),
  usb: tm("USB"),
  storage: tm("Virtual media"),
  power: tm("Power"),
  network: tm("Network"),
  vpn: tm("VPN"),
  mqtt: tm("MQTT / Home Assistant"),
  notify: tm("Notifications"),
  security: tm("Security"),
  display: tm("Display"),
  system: tm("System"),
  pins: tm("Pins"),
};

export const SECTION_ORDER = [
  "video",
  "input",
  "usb",
  "storage",
  "power",
  "network",
  "vpn",
  "mqtt",
  "notify",
  "security",
  "display",
  "system",
];

/* ---- recording and screenshots ------------------------------------------ */

/*
 * The device names files by its clock, and a device that never synced one would
 * call them "up-000123". The browser always knows the time, so every request
 * carries it; the device only takes it when its own clock was never set.
 */
function withClock(url: string): string {
  return `${url}?t=${Math.floor(Date.now() / 1000)}`;
}

async function postCapture<T>(url: string, fallback: string): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: CONSOLE_HEADER });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, fallback));
  return (await res.json()) as T;
}

export function startRecording(): Promise<RecordStatus> {
  return postCapture(withClock("/api/v1/record/start"), "the recording did not start");
}

/** One frame every @p every seconds, played back at 25 fps, until stopped. */
export function startTimelapse(every: number): Promise<RecordStatus> {
  return postCapture(`${withClock("/api/v1/record/start")}&every=${every}`, "the timelapse did not start");
}

/** Save what the dashcam holds, and a little after, as a clip. */
export function saveClip(): Promise<RecordStatus> {
  return postCapture(withClock("/api/v1/record/event"), "no clip was saved");
}

export function stopRecording(): Promise<RecordStatus> {
  return postCapture("/api/v1/record/stop", "the recording did not stop");
}

/** Save a screenshot to the card; resolves to its path there. */
export async function takeScreenshot(): Promise<string> {
  const r = await postCapture<{ file: string }>(withClock("/api/v1/screenshot"), "no screenshot");
  return r.file;
}

export interface CaptureFile {
  path: string;
  size: number;
  /** A recording's keystroke subtitles (.srt), when it has them. */
  subtitles?: string;
  /** The screen's text saved with the recording (.txt), when it has it. */
  text?: string;
}

/** One place a phrase was on the target's screen during a recording. */
export interface TextHit {
  path: string;
  seconds: number;
  text: string;
}

export async function searchCaptures(phrase: string): Promise<{ hits: TextHit[]; more: boolean }> {
  const res = await fetch(`/api/v1/captures/search?q=${encodeURIComponent(phrase)}`, {
    headers: CONSOLE_HEADER,
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(await errorFromResponse(res, t("the search failed")));
  return (await res.json()) as { hits: TextHit[]; more: boolean };
}

export interface Captures {
  /** Why the files cannot be listed, or null. */
  blocked: string | null;
  video?: CaptureFile[];
  screenshots?: CaptureFile[];
  /** False while a recording runs or the card is not writable. */
  canDelete: boolean;
  /** An upload folder is set (Settings, Video, Upload); missing on older firmware. */
  canUpload?: boolean;
}

/** One file in the upload queue, and how it went. */
export interface UploadItem {
  path: string;
  state: "queued" | "sending" | "done" | "error" | "cancelled";
  bytes: number;
  total: number;
  message: string;
  /** Queued, and the server did not answer: the next try is this many seconds away. */
  retryIn?: number;
  /** Queued by the device itself (Settings, Video, Upload automatically). */
  auto?: boolean;
}

export interface UploadStatus {
  ready: boolean;
  /** Where files go: "WebDAV". */
  dest: string;
  test: { state: "idle" | "running" | "ok" | "error"; message: string };
  items: UploadItem[];
}

export function loadUploads(): Promise<UploadStatus> {
  return getJson<UploadStatus>("/api/v1/captures/upload");
}

/** Queue a file (a recording takes its subtitles with it). */
export function uploadCapture(path: string): Promise<UploadStatus> {
  return postCapture(`/api/v1/captures/upload?path=${encodeURIComponent(path)}`, "could not queue the upload");
}

export function cancelUploads(): Promise<UploadStatus> {
  return postCapture("/api/v1/captures/upload/cancel", "could not cancel");
}

/** Reach the upload folder and make the device's folder there; the answer is in test. */
export function testUpload(): Promise<UploadStatus> {
  return postCapture("/api/v1/captures/upload/test", "could not test the upload folder");
}

export function loadCaptures(): Promise<Captures> {
  return getJson<Captures>("/api/v1/captures");
}

/* The static demo keeps its files in the browser, not on a card, and hands back
   a blob: URL for them. Compiled out of the firmware build. */
function demoUrl(key: string): string | undefined {
  if (import.meta.env.MODE !== "demo") return undefined;
  return (window as unknown as { __espkvmDemoFile?: (k: string) => string | undefined })
    .__espkvmDemoFile?.(key);
}

export function captureUrl(path: string): string {
  return demoUrl(path) ?? `/api/v1/captures/file?path=${encodeURIComponent(path)}`;
}

/** The device's own log, as a file. */
export function logUrl(): string {
  return demoUrl("log") ?? "/api/v1/system/log";
}

export function deleteCapture(path: string): Promise<Captures> {
  return postCapture(`/api/v1/captures/delete?path=${encodeURIComponent(path)}`, "could not delete");
}
