/*
 * The report a person sends about the device: what it is, what the video does,
 * and its log with the private parts taken out. The dialog (ReportDialog.vue)
 * shows all of it first, then opens GitHub with the form filled in. Nothing is
 * sent from here: the person presses Submit on GitHub.
 *
 * A problem goes to an issue. How a board works goes to Discussions, where the
 * site's board pages send the same thing.
 *
 * The facts are in English whatever the console's language is, since they are
 * read on an English tracker.
 */
import { ref } from "vue";

import type { Capability, SystemInfo, Values, VideoStatus } from "./device";
import type { VideoSample } from "./videoHistory";

/** "bug": something is wrong. "board": how a board works. */
export type ReportKind = "bug" | "board";

/** The open dialog, null when there is none. */
export const reportOpen = ref<ReportKind | null>(null);

/**
 * What the project wants to know about this board, from the update manifest:
 * nobody has run it yet, or nobody has measured its frame rate. It lives there
 * and not in the firmware, so one answer ends the question on every device.
 */
export type BoardAsk = "untested" | "fps";
export const boardAsk = ref<BoardAsk | null>(null);

/** The manifest's "ask", when the manifest is this board's and the value is known. */
export function askFrom(ask: unknown, manifestBoard: string | undefined, boardId: string | undefined): BoardAsk | null {
  if (!boardId || manifestBoard !== boardId) return null;
  return ask === "untested" || ask === "fps" ? ask : null;
}

/* ---- the log, without what names a person or a network ---- */

/* Settings that hold a name or an address of the operator's own. */
const PRIVATE_KEY = /(ssid|host|user|url|address|endpoint|chat|names?|srv|trust|trust_view)$/;
/* Values that say nothing about anybody, and words the log itself is made of. */
const COMMON = new Set(["admin", "espkvm", "esp-kvm", "homeassistant", "wifi", "video"]);

/** The settings' values that must not show up in a report. */
export function privateValues(values: Values): string[] {
  const out = new Set<string>();
  for (const [key, v] of Object.entries(values)) {
    if (typeof v !== "string" || !PRIVATE_KEY.test(key) || key === "upd_url") continue;
    const s = v.trim();
    if (s.length >= 4 && !COMMON.has(s.toLowerCase())) out.add(s);
  }
  /* The longest first: one may contain another. */
  return [...out].sort((a, b) => b.length - a.length);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Same thing in, same label out, so "the same address twice" still shows. */
function labeller(name: string): (s: string) => string {
  const seen = new Map<string, number>();
  return (s) => {
    const k = s.toLowerCase();
    if (!seen.has(k)) seen.set(k, seen.size + 1);
    return `<${name}-${seen.get(k)}>`;
  };
}

/** The project's own hosts stay readable: a failed download is about them. */
const OWN_HOST = /^(?:[\w-]+\.)*(?:espkvm\.io|github\.com|github\.io|githubusercontent\.com)$/i;

/** @p log without addresses, network and user names, and @p known values. */
export function redact(log: string, known: string[] = []): string {
  const mac = labeller("mac");
  const ip6 = labeller("ipv6");
  const lan = labeller("lan-ip");
  const tailnet = labeller("tailnet-ip");
  const wan = labeller("ip");
  // eslint-disable-next-line no-control-regex
  let s = log.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r/g, "");
  for (const v of known)
    s = s.replace(new RegExp(`(?<![\\w-])${escapeRe(v)}(?![\\w-]|:\\s)`, "gi"), "<private>");
  return (
    s
      .replace(/(ssid=|joining |hotspot )"[^"\n]*"/gi, '$1"<ssid>"')
      .replace(/\b(login as|logged in as|code for) '[^'\n]*'/gi, "$1 '<user>'")
      .replace(/(signed in) \S+ from .+? \(/g, "$1 <user> from <host> (")
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>")
      .replace(/\b((?:https?|wss?|mqtts?|dav|nfs|smb):\/\/)([\w][^\s"'<>)]*)/gi, (all, scheme: string, rest: string) => {
        const host = rest.split(/[/:?#]/)[0];
        return OWN_HOST.test(host) ? `${scheme}${rest.split("?")[0]}` : /^[\d.]+$/.test(host) || /\.local$/i.test(host) ? all : `${scheme}<host>`;
      })
      .replace(/(?<![\w.-])[\w-]+(\.local|\.[\w-]+\.ts\.net)\b/gi, "<host>$1")
      .replace(/(<host>)\.[\w-]+(\.ts\.net)/gi, "$1$2")
      .replace(/\btskey-[\w-]+/g, "<key>")
      .replace(/\b[0-9a-f]{32,}\b/gi, "<hex>")
      .replace(/(?<![\w:])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![\w:])/gi, mac)
      .replace(/(?<![\w:.])[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}(?![\w:])/gi, (m) =>
        /[0-9a-f]/i.test(m) && (m.includes("::") || m.split(":").length === 8) ? ip6(m) : m,
      )
      .replace(/(?<![\w.])(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}(?![\w]|\.\d)/g, (m, a: string, b: string) => {
        const [x, y] = [Number(a), Number(b)];
        if (m.split(".").some((n) => Number(n) > 255)) return m;
        /* Nobody's: none, loopback, netmasks, and the hotspot every device has. */
        if (x === 0 || x === 127 || x === 255 || m === "192.168.4.1") return m;
        if (x === 10 || (x === 192 && y === 168) || (x === 172 && y >= 16 && y < 32) || (x === 169 && y === 254)) return lan(m);
        if (x === 100 && y >= 64 && y < 128) return tailnet(m);
        return wan(m);
      })
  );
}

/** The log's last warnings and errors, newest last, in at most @p max characters. */
export function trouble(log: string, max: number): string {
  const lines = log.split("\n").filter((l) => /^[EW] \(\d+\)|Guru Meditation|abort\(\)|assert failed|Rebooting/.test(l));
  const out: string[] = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].slice(0, 220);
    if (size + line.length + 1 > max) break;
    out.unshift(line);
    size += line.length + 1;
  }
  return out.join("\n");
}

/* ---- the facts ---- */

export interface ReportInput {
  system: SystemInfo | null;
  status: VideoStatus | null;
  caps: Record<string, Capability>;
  history: VideoSample[];
  /** Frames this tab drew per second. */
  shownFps: number;
  via: string;
  inputMs: number;
  latency?: string | null;
  log: string;
  browser: string;
}

/** The silicon revision as it is printed everywhere else: 301 is "v3.1". */
export function chipRevText(rev: number | undefined): string {
  return rev === undefined ? "" : `v${Math.floor(rev / 100)}.${rev % 100}`;
}

/** The capture chip, as the log named it when it was found. */
function captureChip(log: string): string {
  const all = [...log.matchAll(/bridge: (.+?) found/g)];
  return all.length ? all[all.length - 1][1] : "";
}

function uptime(s: number): string {
  const h = Math.floor(s / 3600);
  return h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h} h ${Math.floor((s % 3600) / 60)} min`;
}

/** "Name: value" lines, the ones that apply. */
export function facts(r: ReportInput): string {
  const out: string[] = [];
  const add = (name: string, value: string | number | undefined | null | false) => {
    if (value !== undefined && value !== null && value !== false && value !== "") out.push(`${name}: ${value}`);
  };
  const s = r.system;
  if (s) {
    add("Board", s.boardId);
    add("Firmware", s.version);
    add("Chip revision", chipRevText(s.chipRev));
    add("Slot", s.partition);
    add("Uptime", uptime(s.uptimeSeconds));
    add("Chip temperature", s.tempC > 0 && `${s.tempC.toFixed(1)} C`);
    add("Free memory", `${Math.round(s.heapFree / 1024)} KB heap, ${Math.round(s.psramFree / 1024 / 1024)} MB PSRAM`);
    add("Crash dump", (s.crashDumpBytes ?? 0) > 0 && `yes, ${Math.round((s.crashDumpBytes ?? 0) / 1024)} KB`);
    const link = s.net?.active ?? s.net?.mode;
    add(
      "Network",
      s.net && [link, link === "ethernet" && s.net.mbps ? `${s.net.mbps} Mbit/s` : "", link === "wifi" && s.net.rssi ? `${s.net.rssi} dBm` : ""].filter(Boolean).join(", "),
    );
    add("Wi-Fi chip firmware", s.coproc?.fw);
  }
  add("Capture chip", captureChip(r.log));
  const off = r.caps.video && !r.caps.video.available ? r.caps.video.reason || "unavailable" : "";
  add("Capture", off);
  const v = r.status;
  if (v) {
    add("Signal", v.signal ? `${v.width}x${v.height}${v.interlaced ? "i" : "p"}${v.inputHz ? ` at ${Math.round(v.inputHz)} Hz` : ""}` : "none");
    add("Too fast for the capture link", v.tooFast && "yes");
    add("Codec", v.codec);
    const best = Math.max(0, ...r.history.map((x) => x.fps));
    add("Frames", `${v.fps.toFixed(1)} fps now, ${best.toFixed(1)} at best in the last minute, ${r.shownFps.toFixed(1)} shown`);
    add("Bitrate", `${v.kbps} kbit/s`);
    add("Encoder", `${v.encoderBusyPct}% busy, ${(v.encodeUs / 1000).toFixed(1)} ms a frame`);
    add("Quality for a slow link", (v.linkPct ?? 100) < 100 && `${v.linkPct}%`);
    add("Through the device", v.lagMs && v.lagMs.total > 0 && `${v.lagMs.total} ms, ${v.lagMs.totalMax} at worst`);
    add("Video over", r.via);
    add("Viewers", v.viewers);
    add("Mode changes", v.modeChanges);
    add("Bridge SYS_STATUS", `0x${v.sysStatus.toString(16)}`);
    add("Low memory", v.memLow && `${v.memLow.lowestKb} KB at the lowest`);
  }
  add("Input round trip", r.inputMs > 0 && `${r.inputMs} ms`);
  add("Measured delay", r.latency);
  add("Browser", r.browser);
  return out.join("\n");
}

/** Everything, for the file. */
export function reportFile(words: string, factsText: string, log: string): string {
  return [words.trim(), factsText, log && `--- device log ---\n${log.trim()}`].filter(Boolean).join("\n\n") + "\n";
}

/* ---- the link ---- */

const REPO = "https://github.com/espkvm/espkvm";
const BOARD_POSTS = "https://github.com/orgs/espkvm/discussions/new";

/*
 * GitHub answers 414 to a long address. Somebody who is not signed in goes
 * through the sign-in page, whose own address carries this one encoded once
 * more, so it stays well below the 8 KB servers usually take.
 */
export const URL_MAX = 5000;

const link = (base: string, q: Record<string, string>) =>
  `${base}?${Object.entries(q)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&")}`;

/** @p words cut to fit what @p make leaves free; the file has all of them. */
function fitted(words: string, make: (w: string) => string): string {
  const whole = make(words);
  if (whole.length <= URL_MAX) return whole;
  const chars = [...words];
  let lo = 0;
  let hi = chars.length;
  const cut = (n: number) => make(`${chars.slice(0, n).join("")}... (the rest is in the file)`);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (cut(mid).length <= URL_MAX) lo = mid;
    else hi = mid - 1;
  }
  return cut(lo);
}

/** A new issue with the form filled in. The log's last errors go in as far as they fit. */
export function issueUrl(words: string, factsText: string, system: SystemInfo | null, log: string): string {
  const make = (what: string, tail: string) =>
    link(`${REPO}/issues/new`, {
      template: "bug.yml",
      board: system?.boardId ?? "",
      version: system?.version ?? "",
      revision: chipRevText(system?.chipRev),
      what,
      report: factsText,
      log: tail,
    });
  const bare = fitted(words.trim(), (w) => make(w, ""));
  if (bare !== make(words.trim(), "")) return bare;
  for (let max = 3000; max >= 200; max -= 200) {
    const url = make(words.trim(), trouble(log, max));
    if (url.length <= URL_MAX) return url;
  }
  return bare;
}

/** A new post in Discussions about how this board works. */
export function boardUrl(words: string, factsText: string, boardId: string | undefined): string {
  return fitted(words.trim() || "What works:\n\nWhat does not:\n", (w) =>
    link(BOARD_POSTS, {
      category: "hardware",
      title: `Tried it: ${boardId ?? "my board"}`,
      body: `${w}\n\n\`\`\`text\n${factsText}\n\`\`\`\n`,
    }),
  );
}
