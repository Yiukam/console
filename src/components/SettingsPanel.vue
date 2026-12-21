<script setup lang="ts">
import UiFeatureList from "./UiFeatureList.vue";
import { hapticTry } from "../ui/haptic";
import Icon from "./Icon.vue";
import { t, tn } from "../i18n";
import type { Control, UsbVideoState } from "../input/control";
/*
 * The settings panel renders itself from the schema the device serves, so a
 * setting added to the firmware table appears here with its title, range and
 * help text without any change in this file.
 *
 * A control whose capability the hardware lacks is shown disabled carrying the
 * device's own reason, rather than hidden. Hiding it would leave the operator
 * wondering whether the feature exists at all.
 */
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";

import {
  type SettingSection,
  type Capability,
  type PinInfo,
  type Setting,
  type TlsStatus,
  type Values,
  getTlsStatus,
  installCert,
  loadPins,
  loadValues,
  loadDefaultValues,
  type HeaderPin,
  resetSettings,
  restartDevice,
  revertCert,
  runAcme,
  saveSettings,
  settingBlockedReason,
  settingShown,
  choiceLabel,
  findTelegramChats,
  loadNotifyStatus,
  loadWifiScan,
  startWifiScan,
  testNotify,
  loadUploads,
  testUpload,
  type TelegramChats,
} from "../state/device";
import MaskTable from "./MaskTable.vue";
import UsbTable from "./UsbTable.vue";
import { networkRows, type NetworkRow } from "../state/wifiScan";
import { changePassword, createViewToken, loadSession, logout, revokeViewToken } from "../state/auth";
import {
  buildFile,
  describePlan,
  fileName,
  planImport,
  readFile,
  type ImportPlan,
} from "../state/settingsFile";
import { runRestart } from "../state/restart";
import { restartPending } from "../state/restartPending";
import { TIME_ZONES, browserZone, zoneName, zoneOptions } from "../state/timezones";
import { toast } from "../state/toasts";
import TwoFactor from "./TwoFactor.vue";
import AgentToken from "./AgentToken.vue";
import PushBrowsers from "./PushBrowsers.vue";
import LanguagePicker from "./LanguagePicker.vue";
import TailscaleStatus from "./TailscaleStatus.vue";
import WgImport from "./WgImport.vue";
import ViewerAccount from "./ViewerAccount.vue";
import ScreenLayout from "./ScreenLayout.vue";
import ProfileBar from "./ProfileBar.vue";
import {
  activeProfile,
  createProfile,
  loadProfiles,
  selectProfile,
  ownValue,
  profiles,
  updateProfile,
} from "../state/profiles";

/* Groups that need something wired, and where the wiring is written up. */
const GROUP_DOCS: Record<string, string> = {
  "ATX wiring": "https://github.com/espkvm/espkvm/blob/main/docs/wiring.md",
};

const props = defineProps<{
  schema: Setting[];
  /** Sections as the device describes them: id, title, what it is for. */
  sections: SettingSection[];
  values: Values;
  caps: Record<string, Capability>;
  /** The device's own WireGuard public key (from system info), to add to the hub. */
  wgPublicKey?: string;
  /** Why the WireGuard tunnel is not running, when its settings are at fault. */
  wgError?: string;
  /** Tailnet state from system info, for the key's expiry date. */
  ts?: { keyExpiry?: number; keyExpired?: boolean };
  /** Firmware version, written into an exported file so it can be read later. */
  firmware?: string;
  /** Finds where the captured screen sits on a multi-screen desktop and saves
      it; reports progress, resolves with what it found. */
  findScreen?: (progress: (text: string) => void) => Promise<string>;
  /** The captured picture's size, to draw where it sits on the desktop. Two
      numbers, not an object: a new object on every status poll would redraw
      the whole panel and put the saved value back into a field being typed in. */
  screenW?: number;
  screenH?: number;
  usbVideo?: UsbVideoState | null;
  usbVideoControl?: Control;
  /** The section to show, when Settings is opened at one (from the overview). */
  startSection?: string;
  /** A group in it to scroll to and mark for a moment. */
  startGroup?: string;
  /** One setting to scroll to and mark (from the command palette). */
  startSetting?: string;
}>();

/* The "Find this screen" button under the several-screens settings. */
const screenResult = ref("");
const findingScreen = ref(false);
async function runFindScreen() {
  if (!props.findScreen) return;
  findingScreen.value = true;
  try {
    screenResult.value = await props.findScreen((text) => (screenResult.value = text));
  } finally {
    findingScreen.value = false;
  }
}

/* What the browser said to the vibration "Try it" button. */
const hapticResult = ref("");
const emit = defineEmits<{ values: [Values]; passwordChanged: []; tour: [] }>();

/*
 * A viewing token, for a dashboard that can only be given a URL.
 *
 * Home Assistant's camera integrations speak basic auth or nothing, and this
 * device speaks a session cookie - so putting a target's screen on a dashboard
 * used to mean turning the login off. The token is the alternative, and it is
 * deliberately narrow: the picture and the figures that describe it, no way to
 * touch the machine. The device keeps only a hash, so it is shown once.
 */
const tokenBusy = ref(false);
const tokenShown = ref("");
const tokenExists = ref(false);
/* Who is signed in, and whether anyone had to be: with the login off there is
   nothing to sign out of, so the button stays away. */
const sessionUser = ref("");
const signedIn = ref(false);
void loadSession()
  .then((s) => {
    tokenExists.value = Boolean(s.viewToken);
    sessionUser.value = s.user;
    signedIn.value = s.required && s.authenticated;
  })
  .catch(() => {
    /* the panel still works; the button simply offers to make one */
  });

async function makeViewToken() {
  tokenBusy.value = true;
  try {
    tokenShown.value = await createViewToken();
    tokenExists.value = true;
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    tokenBusy.value = false;
  }
}

async function dropViewToken() {
  if (!confirm(t("Revoke the viewing token? Anything using it stops working."))) return;
  tokenBusy.value = true;
  try {
    await revokeViewToken();
    tokenExists.value = false;
    tokenShown.value = "";
    toast.info(t("Viewing token revoked"));
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    tokenBusy.value = false;
  }
}

/* ---- time zone ---------------------------------------------------------- */
const tzOptions = zoneOptions();
const browserTz = browserZone();
/* Cities share strings (Berlin and Paris are both CET), so the one picked here,
   or the browser's own, is shown rather than the first in the list. */
const tzPicked = ref("");
/* The list entry for a stored string, or "" when it is not one of the list. */
function tzChoice(posix: string): string {
  if (tzPicked.value && TIME_ZONES[tzPicked.value] === posix) return tzPicked.value;
  if (browserTz.exact && browserTz.posix === posix) return browserTz.name;
  return zoneName(posix) ?? "";
}
function tzLabel(name: string): string {
  return tzOptions.find((z) => z.name === name)?.label ?? name;
}
function onTzPick(key: string, name: string) {
  if (!name) return;
  tzPicked.value = name;
  void write(key, TIME_ZONES[name]);
}

const sections = computed(() => {
  const present = new Set(props.schema.map((s) => s.section));
  const list = props.sections.filter((s) => present.has(s.id));
  /* The pin map is drawn from the board, not from a setting, so it is the one
     tab the device does not describe. A closed box with no free pins has
     nothing to wire, so no map either. */
  if (props.caps.gpio_header?.available === false) return list;
  return [...list, { id: "pins", title: "Pins" }];
});

function sectionTitle(id: string): string {
  return sections.value.find((s) => s.id === id)?.title ?? id;
}

const sectionBlurb = computed(
  () => props.sections.find((s) => s.id === currentSection.value)?.blurb ?? "",
);

/* ---- finding one setting among a hundred ---------------------------------
 * The search runs over what the device published - title, help text and the
 * key itself - so it needs no list of its own and covers settings added to the
 * firmware later. */
const query = ref("");

function isChanged(setting: Setting): boolean {
  const now = props.values[setting.key];
  if (now === undefined) return false;
  if (setting.secret) return false; /* never read back, so never comparable */
  return String(now) !== String(setting.default);
}

const searchHits = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return [];
  return props.schema.filter((entry) => {
    if (entry.section === "storage_hidden") return false;
    /* English and the active language both match, so a translated console
       can still be searched with the words of the English one. */
    const group = entry.group ?? "";
    const help = entry.help ?? "";
    const haystack =
      `${entry.title} ${t(entry.title)} ${group} ${group ? t(group) : ""} ${help} ${help ? t(help) : ""} ${entry.key}`.toLowerCase();
    return haystack.includes(q);
  });
});

/* Which help texts are open. Help is a sentence or three, and a hundred of them
   at once is a wall - so it lives behind a question mark. */
const helpOpen = ref(new Set<string>());

function toggleHelp(key: string) {
  const next = new Set(helpOpen.value);
  if (!next.delete(key)) next.add(key);
  helpOpen.value = next;
}

async function resetSetting(setting: Setting) {
  await write(setting.key, setting.default);
}

/* The active profile's own value dropped: the setting follows Default again. */
async function backToDefault(setting: Setting) {
  const p = activeProfile(profiles.value);
  if (!p) return;
  busy.value = true;
  try {
    await updateProfile(p.id, { unset: [setting.key] });
    emit("values", await loadValues());
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    busy.value = false;
  }
}

const profileName = computed(() => activeProfile(profiles.value)?.name ?? "");

/* ---- GPIO pin map --------------------------------------------------------
 * The device reports which pins its fixed peripherals reserve; the rest of the
 * map is computed here from the "pin"-flagged settings. This feeds both the
 * per-setting pin pickers (free GPIOs only) and the Pins tab's comb view. */
const pinInfo = ref<PinInfo | null>(null);
onMounted(async () => {
  try {
    pinInfo.value = await loadPins();
  } catch {
    /* pins tab and pickers just stay empty if this fails */
  }
});

/*
 * The pin settings that count when working out what is free.
 *
 * A setting the panel hides is one the operator cannot reach, and holding a pin
 * against them for it would be unfair: the round LCD's five pins are stored even
 * on a device running an I2C OLED, where they drive nothing at all. The device
 * applies the same rule when it refuses a pin claimed twice, so the two agree
 * about which pins are really spoken for.
 */
const pinSettings = computed(() =>
  props.schema.filter(
    (s) => s.pin && settingShown(props.schema, props.values, s),
  ),
);

const reservedPins = computed(() => {
  const m = new Map<number, string>();
  for (const r of pinInfo.value?.reserved ?? []) {
    if (!m.has(r.pin)) m.set(r.pin, r.use);
  }
  return m;
});

const assignedPins = computed(() => {
  const m = new Map<number, string>();
  for (const s of pinSettings.value) {
    const v = Number(props.values[s.key] ?? -1);
    if (v >= 0 && !m.has(v)) m.set(v, s.title);
  }
  return m;
});

/* GPIOs a pin setting may take: the usable range minus everything already held,
 * plus its own current value so the select shows it. */
function freePinsFor(key: string): number[] {
  const info = pinInfo.value;
  if (!info) return [];
  const cur = Number(props.values[key] ?? -1);
  const used = new Set<number>(reservedPins.value.keys());
  for (const s of pinSettings.value) {
    if (s.key === key) continue;
    const v = Number(props.values[s.key] ?? -1);
    if (v >= 0) used.add(v);
  }
  const out: number[] = [];
  for (let p = info.usableMin; p <= info.usableMax; p++) {
    if (!used.has(p) || p === cur) out.push(p);
  }
  return out;
}

/*
 * Which of the two Pins views is showing.
 *
 * The header is the one an operator wants when there is a wire in their hand:
 * it is the connector as it is printed on the board, and it leaves out the
 * GPIOs that never reach a pin. The comb of every usable GPIO answers the other
 * question - what is still free - so both are kept.
 */
const pinView = ref<"header" | "gpio">("header");

/** What a pin is doing, for one entry of a header column. */
function describePin(p: HeaderPin, index: number, odd: boolean, numbered: boolean) {
  const n = numbered ? index * 2 + (odd ? 1 : 2) : null;
  if (p.gpio === undefined) {
    const label = p.label ?? "";
    const kind = label === "GND" ? "ground" : label === "NC" || label === "" ? "nc" : "power";
    return { n, gpio: null, label, use: "", kind, note: p.note };
  }
  const g = p.gpio;
  const use = reservedPins.value.get(g) ?? assignedPins.value.get(g) ?? "free";
  const kind = reservedPins.value.has(g)
    ? "reserved"
    : assignedPins.value.has(g)
      ? "assigned"
      : "free";
  return { n, gpio: g, label: `GPIO ${g}`, use, kind, note: p.note };
}

/* Each header as rows of two, so the markup can put them side by side the way
   they sit on the board. */
const headerRows = computed(() => {
  return (pinInfo.value?.headers ?? []).map((h) => ({
    name: h.name,
    numbered: h.numbered,
    rows: h.left.map((l, i) => ({
      left: describePin(l, i, true, h.numbered),
      right: h.right?.[i] ? describePin(h.right[i], i, false, h.numbered) : null,
    })),
  }));
});

const hasHeaders = computed(() => (pinInfo.value?.headers?.length ?? 0) > 0);

/* The whole map for the Pins tab, each GPIO tagged reserved / assigned / free. */
const pinMap = computed(() => {
  const info = pinInfo.value;
  if (!info) return [] as { pin: number; use: string; kind: string }[];
  const rows: { pin: number; use: string; kind: string }[] = [];
  for (let p = info.usableMin; p <= info.usableMax; p++) {
    if (reservedPins.value.has(p)) {
      rows.push({ pin: p, use: reservedPins.value.get(p)!, kind: "reserved" });
    } else if (assignedPins.value.has(p)) {
      rows.push({ pin: p, use: assignedPins.value.get(p)!, kind: "assigned" });
    } else {
      rows.push({ pin: p, use: "free", kind: "free" });
    }
  }
  return rows;
});

const active = ref(props.startSection ?? "");
const root = ref<HTMLElement | null>(null);
/* The heading of the group asked for: scrolled to the top and marked for a
   moment, once the section is drawn. */
async function showGroup(name: string) {
  if (!name) return;
  await nextTick();
  const head = [...(root.value?.querySelectorAll<HTMLElement>(".settings-group") ?? [])].find(
    (h) => h.dataset.group === name,
  );
  if (!head) return;
  head.scrollIntoView({ block: "start", behavior: "smooth" });
  head.classList.remove("settings-group-flash");
  void head.offsetWidth; /* restart the animation */
  head.classList.add("settings-group-flash");
}
/* A setting from another section (the USB table links to them). */
function openSetting(key: string) {
  const section = props.schema.find((s) => s.key === key)?.section;
  if (!section) return;
  active.value = section;
  query.value = "";
  void showSetting(key);
}
/* One setting's row, the same way. A row that is not drawn (its group folded
   because the board lacks it) falls back to the group's heading. */
async function showSetting(key: string) {
  if (!key) return;
  await nextTick();
  const row = root.value?.querySelector<HTMLElement>(`.setting[data-key="${CSS.escape(key)}"]`);
  if (!row) {
    void showGroup(props.schema.find((s) => s.key === key)?.group ?? "");
    return;
  }
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.remove("settings-group-flash");
  void row.offsetWidth; /* restart the animation */
  row.classList.add("settings-group-flash");
  /* Ready to type into: the palette was opened from the keyboard. */
  row.querySelector<HTMLElement>("input, select, textarea, [role=switch]")?.focus({ preventScroll: true });
}
watch(
  () => [props.startSection, props.startGroup, props.startSetting] as const,
  ([id, group, key]) => {
    if (id) {
      active.value = id;
      query.value = "";
      void showGroup(group ?? "");
      void showSetting(key ?? "");
    }
  },
);
onMounted(() => {
  void showGroup(props.startGroup ?? "");
  void showSetting(props.startSetting ?? "");
});
/* The first tab until one is picked - by its id: the list holds whole sections,
   and handing one over as the id matched no setting and drew an empty pane. */
const currentSection = computed(() => active.value || sections.value[0]?.id || "video");
const showUsbVideo = computed(
  () => currentSection.value === "video" && !query.value.trim() && props.usbVideoControl,
);
/* Built in but left out at start-up: say why instead of hiding it. */
const usbVideoBlocked = computed(() => {
  const cap = props.caps.usb_video;
  if (currentSection.value !== "video" || query.value.trim() || !cap?.compiled || cap.available) return null;
  return cap.reason ?? null;
});
const usbDisplayIndex = computed(() => {
  const state = props.usbVideo;
  if (!state?.selected) return 0;
  const index = state.displays.indexOf(state.selected);
  return index < 0 ? -1 : index + 1;
});

watch(showUsbVideo, (control, _previous, onCleanup) => {
  if (!control) return;
  const refresh = () => control.queryUsbVideo(props.usbVideo?.revision ?? 0);
  refresh();
  const timer = window.setInterval(refresh, 2500);
  onCleanup(() => window.clearInterval(timer));
}, { immediate: true });

function setUsbVideo(enabled: boolean, display?: number) {
  const state = props.usbVideo;
  if (state) props.usbVideoControl?.setUsbVideo(state.revision, enabled, display);
}

function selectUsbDisplay(event: Event) {
  const select = event.target as HTMLSelectElement;
  const choice = Number(select.value);
  select.value = String(usbDisplayIndex.value);
  if (props.usbVideo) setUsbVideo(props.usbVideo.enabled, choice);
}
const busy = ref(false);

/* "Changed" is a section of its own: everything that differs from the factory
   value, from every section. A hidden setting shows here too - it differs,
   and this is where one looks for what differs. */
const changedRows = computed(() =>
  props.schema.filter((s) => s.section !== "storage_hidden" && isChanged(s)),
);
const rows = computed(() =>
  currentSection.value === "changed"
    ? changedRows.value
    : props.schema.filter((s) => s.section === currentSection.value),
);

/* Searching: a box at the top of the section list. On a phone the list is a
   row of tabs with no room for it, so a button there opens it in their place. */
const searchBox = ref<HTMLInputElement | null>(null);
const searchOpen = ref(false);
async function openSearch() {
  searchOpen.value = true;
  await nextTick();
  searchBox.value?.focus();
}
function closeSearch() {
  query.value = "";
  searchOpen.value = false;
}
function pickSection(id: string) {
  active.value = id;
  closeSearch();
}
function onSearchKey(e: KeyboardEvent) {
  if (e.key === "Escape" && (query.value || searchOpen.value)) {
    e.preventDefault();
    e.stopPropagation();
    closeSearch();
    searchBox.value?.blur();
  }
}
/* "/" or Ctrl+F while Settings is open goes to the search box. */
function onWindowKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
  const ctrlF = (e.ctrlKey || e.metaKey) && e.code === "KeyF";
  if (ctrlF || (e.key === "/" && !typing)) {
    e.preventDefault();
    void openSearch();
  }
}
onMounted(() => window.addEventListener("keydown", onWindowKey));
onUnmounted(() => window.removeEventListener("keydown", onWindowKey));

/*
 * The VPN section is special. WireGuard and Tailscale are mutually exclusive on
 * the device, and showing every field of both at once means scrolling past the
 * backend you are not using. So the two enable toggles collapse into one
 * Off/WireGuard/Tailscale selector, and only the chosen backend's fields are
 * shown (nothing when Off).
 */
/* Every setting of the chosen VPN, by its prefix. A list of keys kept here
   went stale: the certificate, the key warning and the control server were
   left out of the tab and only search found them. */
const VPN_PREFIX = { wg: "wg_", ts: "ts_" } as const;

type VpnMode = "off" | "wg" | "ts";
const vpnMode = computed<VpnMode>(() =>
  props.values.wg_enable ? "wg" : props.values.ts_enable ? "ts" : "off",
);

/* Tailscale gives a node key six months at most; the device learns the date
   from the control plane and this is where an operator would look for it. */
const tsKeyNote = computed(() => {
  const ts = props.ts;
  if (!ts) return "";
  if (ts.keyExpired) {
    return t("The tailnet key has run out. The device is off the tailnet until you sign in again or save a fresh auth key.");
  }
  if (!ts.keyExpiry) return "";
  const when = new Date(ts.keyExpiry * 1000);
  const days = Math.ceil((when.getTime() - Date.now()) / 86400000);
  return tn(
    "The tailnet key runs out on {when} - in {n} day.",
    "The tailnet key runs out on {when} - in {n} days.",
    days,
    { when: when.toLocaleString() },
  );
});

const displayRows = computed(() => {
  let list = rows.value;
  if (currentSection.value === "vpn") {
    const mode = vpnMode.value;
    list = list.filter((r) => {
      if (r.key === "wg_enable" || r.key === "ts_enable") return false;
      return mode !== "off" && r.key.startsWith(VPN_PREFIX[mode]);
    });
  }
  /* Generic conditional visibility: a setting carrying showIf appears only while
   * the setting it names holds the given value. The GC9A01's SPI pins use this to
   * stay hidden unless the round LCD is the selected display type - an I2C OLED
   * has no pins to configure, so showing them would only mislead. */
  return list.filter((r) => settingShown(props.schema, props.values, r));
});

/*
 * The rows as the device groups them: a heading, then its settings. A setting
 * with no group of its own comes first, under no heading at all. A group the
 * table lists in two places (Pointer, Target) is gathered under one heading,
 * where it first appears: two headings with one name would also give two
 * blocks the same key, and Vue then patches the wrong inputs.
 */
const grouped = computed(() => {
  const rowsNow = query.value.trim() ? searchHits.value : displayRows.value;
  const out: { name: string; rows: Setting[] }[] = [];
  const byName = new Map<string, { name: string; rows: Setting[] }>();
  for (const row of rowsNow) {
    /* Mask settings keep their own group even in a search or under Changed:
       they are drawn as a table, which a block of ordinary rows cannot hold. */
    const name =
      row.mask
        ? (row.group ?? "")
        : query.value.trim() || currentSection.value === "changed"
          ? sectionTitle(row.section)
          : (row.group ?? "");
    let block = byName.get(name);
    if (!block) {
      block = { name, rows: [] };
      byName.set(name, block);
      out.push(block);
    }
    block.rows.push(row);
  }
  return out.map((b) => ({ ...b, blocked: groupBlocked(b.rows) }));
});

/* A group the hardware cannot have at all - WiFi on a board without it - says
   so once and folds up, rather than seven grey fields each saying the same. */
function groupBlocked(list: Setting[]): string | null {
  /* Not in a search or in Changed: there a hit has to show. */
  if (sectionBlocked.value || list.length < 2 || query.value.trim() || currentSection.value === "changed") {
    return null;
  }
  const reasons = list.map((r) => settingBlockedReason(r, props.caps));
  return reasons.every((x) => x !== null && x === reasons[0]) ? reasons[0] : null;
}
const openedBlocked = ref(new Set<string>());
function openBlocked(name: string) {
  openedBlocked.value = new Set([...openedBlocked.value, name]);
}

/* The help's first sentence stays under the title; the rest opens on (i). */
function helpHead(help: string): string {
  /* A sentence ends at . ! or ? and a space - but not inside "e.g." or "i.e.". */
  const m = /^(.+?(?<!\b(?:e\.g|i\.e|etc|vs))[.!?])(\s|$)/s.exec(help.trim());
  return m ? m[1] : help;
}
function helpHasMore(help: string): boolean {
  return helpHead(help).length < help.trim().length;
}

/* Long text (a URL, a list of phrases) takes the whole width; everything else
   sits to the right of its name. */
function wide(s: Setting): boolean {
  return (
    s.key === "ui_hidden" ||
    Boolean(s.lines) ||
    (s.type === "string" && !s.secret && s.key !== "sched_tz" && (s.maxLength ?? 0) > 64)
  );
}

/* The profile picker only where a setting can be held per device. */
const sectionHasProfile = computed(
  () => !query.value.trim() && currentSection.value !== "changed" && rows.value.some((r) => r.profile),
);

/* The I2C OLEDs (SSD1306/SH1106) ride the capture chip's I2C bus rather than pins
 * of their own - so there is nothing to configure, but the operator still needs to
 * know where to wire. Pull the real SDA/SCL out of the reserved-pin map, so the
 * note stays right even when a board overlay moves the capture bus. GC9A01 (index
 * 2) and ST7789 (15) are SPI and have their own pin pickers, so they are excluded. */
const oledI2cNote = computed<{ sda: number; scl: number } | null>(() => {
  if (currentSection.value !== "display" || !props.values.disp_enable) return null;
  if ([2, 15].includes(Number(props.values.disp_type ?? 0))) return null;
  let sda: number | null = null;
  let scl: number | null = null;
  for (const [pin, use] of reservedPins.value) {
    if (/I2C SDA/i.test(use)) sda = pin;
    else if (/I2C SCL/i.test(use)) scl = pin;
  }
  return sda !== null && scl !== null ? { sda, scl } : null;
});

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.info(t("Copied to clipboard"));
  } catch {
    toast.error(t("Could not copy - select and copy it manually"));
  }
}

async function setVpnMode(mode: VpnMode) {
  if (mode === vpnMode.value) return;
  /* Enabling one backend clears the other on the device, so we only ever write a
     single flag; for Off we clear whichever is currently on. write() persists and
     refreshes values, so the visible fields follow the selection. */
  if (mode === "wg") await write("wg_enable", true);
  else if (mode === "ts") await write("ts_enable", true);
  else await write(props.values.wg_enable ? "wg_enable" : "ts_enable", false);
}

/* When one missing capability blocks the whole section, say so once at the top
   rather than repeating the same sentence under every control. */
const sectionBlocked = computed(() => {
  const blockers = rows.value.map((r) => settingBlockedReason(r, props.caps));
  return rows.value.length > 0 && blockers.every((b) => b !== null && b === blockers[0])
    ? blockers[0]
    : null;
});

function blockedFor(s: Setting): string | null {
  return sectionBlocked.value ? null : settingBlockedReason(s, props.caps);
}

/*
 * What is being typed into a field, by key, until it is saved. Every redraw of
 * the panel puts the bound value back into an <input> - and the panel redraws
 * whenever the saved values come back, so text typed into the next field while
 * the last one was being saved went back to the old value (often 0). A field
 * shows its draft while there is one. Number and text fields also stay enabled
 * while another field saves: a field disabled under the cursor drops its focus
 * and the keys typed into it.
 */
const drafts = reactive<Record<string, string>>({});
function shown(key: string, saved: string): string {
  return key in drafts ? drafts[key] : saved;
}
async function commit(key: string, value: number | string) {
  await write(key, value);
  delete drafts[key];
}

/* A cleared or unreadable number is not a 0: put the saved value back. */
function commitNumber(key: string, el: HTMLInputElement) {
  const text = el.value.trim();
  const n = Number(text);
  if (text === "" || !Number.isFinite(n)) {
    delete drafts[key];
    el.value = String(Number(props.values[key] ?? 0));
    return;
  }
  void commit(key, n);
}

async function write(key: string, value: number | string | boolean) {
  /* The EDID, the gamepad and USB legacy apply at boot and stand alone, so
   * the restart can be offered at once. Others that need one come in groups
   * (network, pins): asked after the first, the device would restart half set. */
  const setting = props.schema.find((s) => s.key === key);
  const needsRestart = Boolean(setting?.reboot) && props.values[key] !== value;
  busy.value = true;
  let saved = false;
  try {
    emit("values", await saveSettings({ [key]: value }));
    saved = true;
    /* A write under a profile of one's own may have given it a value. */
    if (profiles.value && profiles.value.active !== 0) {
      await loadProfiles();
    }
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    busy.value = false;
  }
  if (saved && needsRestart && setting && !restartPending.value.includes(setting.title)) {
    restartPending.value = [...restartPending.value, setting.title];
  }
}

/* Several settings in one write: a .conf imported whole. */
async function writeMany(patch: Record<string, string | number | boolean>) {
  busy.value = true;
  try {
    emit("values", await saveSettings(patch));
    return true;
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
    return false;
  } finally {
    busy.value = false;
  }
}

/* A focused native <select> or number <input> changes its value on mouse-wheel,
 * so idly scrolling the settings page while the cursor passes over one silently
 * flips a setting - e.g. the display type, which then leaves the panel driving the
 * wrong controller. Drop focus on wheel so the wheel scrolls the page instead of
 * editing the control (which is what almost everyone actually meant). */
function guardWheel(e: WheelEvent) {
  (e.target as HTMLElement).blur();
}

/*
 * A secret (a VPN key) is write-only: the device never sends it back, so the
 * field always shows empty. Submitting an empty field would clear the stored
 * value, which is never what a blank means here - blank means "keep what's
 * there". So only write when something was typed, and wipe the field afterwards
 * so the secret does not linger in the DOM.
 */
/* A save that failed (the device restarting, say) leaves the value as it
   was, and Vue does not touch a box whose bound value did not change: put
   the box back by hand, or it shows On next to an "Off". */
async function toggle(key: string, e: Event) {
  const box = e.target as HTMLInputElement;
  await write(key, box.checked);
  await nextTick(); /* props.values follow the parent on its next render */
  box.checked = Boolean(props.values[key]);
}

async function writeSecret(s: Setting, el: HTMLInputElement) {
  const value = el.value;
  if (!value) return;
  if (s.ascii && !/^[\x20-\x7e]+$/.test(value)) {
    toast.error(t("Latin letters, digits and symbols only."));
    return;
  }
  el.value = "";
  await write(s.key, value);
}

/*
 * Finding the Telegram chat id. A bot cannot list its chats, but the device
 * can read who wrote to it lately, so the id is picked rather than looked up.
 * The device asks Telegram with the saved token; the token never comes here.
 */
const tgFind = ref<TelegramChats | null>(null);

/*
 * Checking the upload folder: the device makes its own folder there, which
 * proves the address, the password and the certificate in one go.
 */
const upTest = ref<{ state: string; message: string } | null>(null);
async function checkUpload() {
  upTest.value = { state: "running", message: "" };
  try {
    let st = (await testUpload()).test;
    for (let i = 0; i < 30 && st.state === "running"; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      st = (await loadUploads()).test;
    }
    upTest.value = st;
  } catch (err) {
    upTest.value = { state: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

/* A block of mask settings is drawn as one table (MaskTable.vue). */
function isMaskBlock(list: Setting[]): boolean {
  return list.length > 0 && list.every((s) => s.mask);
}

/* Which notification channels are set up, so the table can say which column
   would go nowhere yet. Asked when the section opens and after a save. */
const notifyReady = ref<Record<string, boolean> | null>(null);
/* One channel's test, from its column in the table. */
async function testChannel(key: string): Promise<string> {
  await testNotify(key);
  return t("on its way");
}
async function loadNotifyReady() {
  try {
    notifyReady.value = (await loadNotifyStatus()).ready ?? null;
  } catch {
    notifyReady.value = null; /* the table works without it */
  }
}
watch(
  () => [currentSection.value, props.values],
  () => {
    if (currentSection.value === "notify") void loadNotifyReady();
  },
  { immediate: true },
)
/*
 * Picking a Wi-Fi network from a scan. One scan serves all three name fields:
 * the button sits under each, and a pick fills the field it was pressed under.
 */
const WIFI_SSID_KEYS = ["wifi_ssid", "wifi2_ssid", "wifi3_ssid"];
const wifiScanFor = ref("");
const wifiScanning = ref(false);
const wifiNets = ref<NetworkRow[] | null>(null);
const wifiScanError = ref("");
async function scanWifi(key: string) {
  wifiScanFor.value = key;
  wifiScanning.value = true;
  wifiScanError.value = "";
  try {
    await startWifiScan();
    // A full-channel scan takes a few seconds on the co-processor.
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const st = await loadWifiScan();
      if (st.status === "scanning") continue;
      if (st.status === "error") {
        wifiNets.value = null;
        wifiScanError.value = st.error ? t(st.error) : t("The scan failed.");
      } else {
        wifiNets.value = networkRows(st.aps ?? []);
      }
      return;
    }
    wifiScanError.value = t("The scan took too long. Try again.");
  } catch (err) {
    wifiScanError.value = t(err instanceof Error ? err.message : String(err));
  } finally {
    wifiScanning.value = false;
  }
}
async function pickWifi(key: string, ssid: string) {
  await write(key, ssid);
  wifiNets.value = null;
}
const tgFinding = ref(false);
async function findChats() {
  tgFinding.value = true;
  try {
    await findTelegramChats();
    // Two HTTPS requests on the device; give it up to half a minute.
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const st = (await loadNotifyStatus()).telegram;
      if (!st) break;
      tgFind.value = st;
      if (st.state !== "running") break;
    }
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    tgFinding.value = false;
  }
}

/*
 * Signing out ends this session on the device and reloads the page: the
 * keyboard and video sockets go with the page, so nothing is left knocking on
 * a door that is now shut. Other open consoles keep their own sessions.
 */
const signingOut = ref(false);
async function signOut() {
  signingOut.value = true;
  try {
    await logout();
    location.reload();
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
    signingOut.value = false;
  }
}

/*
 * Changing the password.
 *
 * It is not a setting and deliberately so: the settings API reads and writes
 * plain values, and a password that can be read back is not a password. It
 * goes to its own endpoint, which demands the current one and stores only a
 * salted hash.
 */
const currentPassword = ref("");
const newPassword = ref("");
const repeatPassword = ref("");
const changingPassword = ref(false);

const passwordTooShort = computed(
  () => newPassword.value.length > 0 && newPassword.value.length < 8,
);
const passwordMismatch = computed(
  () => repeatPassword.value.length > 0 && newPassword.value !== repeatPassword.value,
);

async function submitPassword() {
  if (passwordTooShort.value || passwordMismatch.value || !newPassword.value) return;
  changingPassword.value = true;
  try {
    await changePassword(currentPassword.value, newPassword.value);
    currentPassword.value = "";
    newPassword.value = "";
    repeatPassword.value = "";
    /* Every session ended, including this one - the console has to send the
     * operator back to the sign-in form rather than pretend otherwise. */
    emit("passwordChanged");
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    changingPassword.value = false;
  }
}

async function doRestart() {
  if (!confirm(t("Restart the device? It drops off the network for a few seconds. The target is not affected."))) {
    return;
  }
  try {
    if (await runRestart(t("Restarting the device"), restartDevice, { kind: "manual" })) {
      location.reload();
    }
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  }
}

/* Settings to a file and back. The device already decides what may leave it, so
   this is just what is on screen plus a header naming firmware and board. */
const importReport = ref<string[]>([]);
const fileInput = ref<HTMLInputElement | null>(null);

/* Under a device profile the values in effect are not Default's, so those
   are asked for; the profiles go in beside them. */
async function defaultsAndProfiles() {
  try {
    const list = await loadProfiles();
    return {
      defaults: list.active !== 0 ? await loadDefaultValues() : props.values,
      list,
    };
  } catch {
    return { defaults: props.values, list: null }; /* firmware without profiles */
  }
}

async function doExport() {
  const { defaults, list } = await defaultsAndProfiles();
  const file = buildFile(defaults, props.schema, {
    firmware: props.firmware,
    board: pinInfo.value?.board,
    profiles: list?.profiles,
  });
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName(pinInfo.value?.board);
  a.click();
  URL.revokeObjectURL(url);
  toast.info(t("Settings saved to a file"));
}

/* Read, plan, show what it would do, and only then write. The confirm is the
   point: an import that silently skipped half a file would be worse than none. */
async function onSettingsFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const chosen = input.files?.[0];
  input.value = ""; /* so the same file can be picked again after a fix */
  if (!chosen) return;
  let plan: ImportPlan;
  const { defaults, list } = await defaultsAndProfiles();
  try {
    plan = planImport(readFile(await chosen.text()), props.schema, defaults, {
      board: pinInfo.value?.board,
    });
    if (!list) plan.profiles = [];
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
    return;
  }
  importReport.value = [];
  if (!Object.keys(plan.apply).length && !plan.profiles.length) {
    importReport.value = describePlan(plan, false);
    toast.info(t("Nothing in that file to change"));
    return;
  }
  if (!confirm(`${t("Apply this file?")}\n\n${describePlan(plan, false).join("\n\n")}`)) return;
  busy.value = true;
  /* The file's values are Default's: written with Default active, or a
     profile's own keys would take them. */
  const was = list?.active ?? 0;
  let switched = false;
  try {
    if (Object.keys(plan.apply).length) {
      if (was !== 0) {
        await selectProfile(0);
        switched = true;
      }
      await saveSettings(plan.apply);
    }
    for (const p of plan.profiles) {
      const same = list?.profiles.find((x) => x.id !== 0 && x.name === p.name);
      if (same) await updateProfile(same.id, { match: p.match, set: p.set });
      else await createProfile("empty", p.name, p.match, p.set, false);
    }
    if (switched) {
      switched = false;
      await selectProfile(was);
    }
    emit("values", await loadValues());
    importReport.value = describePlan(plan, true);
    toast.info(t("Settings loaded from the file"));
  } catch (err) {
    importReport.value = [];
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    /* A write that failed half way must not leave the device on Default. */
    if (switched) await selectProfile(was).catch(() => undefined);
    busy.value = false;
  }
}

async function doReset() {
  if (!confirm(t("Restore every setting to its default?"))) return;
  busy.value = true;
  try {
    emit("values", await resetSettings());
    toast.info(t("Settings restored to defaults"));
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    busy.value = false;
  }
}

/*
 * Bring-your-own TLS certificate. Not a setting: it is a PEM blob validated and
 * stored on its own endpoint, and installing or removing it restarts the device.
 * `tls` stays null on firmware without the endpoint, so the panel just shows the
 * CA download in that case.
 */
const tls = ref<TlsStatus | null>(null);
const certText = ref("");
const tlsBusy = ref(false);

onMounted(async () => {
  try {
    tls.value = await getTlsStatus();
  } catch {
    /* older firmware without /api/v1/tls: leave null, show the CA download only */
  }
});

/* Let's Encrypt over Tailscale: watched every two seconds while it runs. */
const acme = computed(() => tls.value?.acme ?? null);

/* One line for the folded certificate card. */
const certStatus = computed(() => {
  const parts = [tls.value?.custom ? t("Your own certificate") : t("Self-signed, from the device's own CA")];
  if (acme.value?.cert) parts.push(t("Let's Encrypt over Tailscale"));
  return parts.join(" + ");
});
let acmeTimer: ReturnType<typeof setTimeout> | undefined;

async function refreshTls() {
  try {
    tls.value = await getTlsStatus();
  } catch {
    /* keep what is shown */
  }
  clearTimeout(acmeTimer);
  if (tls.value?.acme?.busy) acmeTimer = setTimeout(refreshTls, 2000);
}
onUnmounted(() => clearTimeout(acmeTimer));

async function doRunAcme() {
  try {
    await runAcme();
    if (tls.value?.acme) tls.value.acme.busy = true;
    acmeTimer = setTimeout(refreshTls, 1000);
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  }
}

/* A translated sentence cut at one {placeholder}, so markup (a link, a
   monospace name) can sit in its place: [before, after]. */
function splitAt(text: string, key: string): [string, string] {
  const i = text.indexOf(`{${key}}`);
  return i < 0 ? [text, ""] : [text.slice(0, i), text.slice(i + key.length + 2)];
}

/* "Use it as ?token=... on /stream", the three names in monospace. */
const TOKEN_CODE: Record<string, string> = {
  query: "?token=...",
  path: "/stream",
  header: "Authorization: Bearer",
};
function tokenUse(): { text: string; code?: string }[] {
  return t("Use it as {query} on {path}, or as an {header} header.")
    .split(/(\{\w+\})/)
    .map((s) => {
      const code = TOKEN_CODE[s.slice(1, -1)];
      return s.startsWith("{") && code ? { text: "", code } : { text: s };
    });
}

function acmeDate(ts: number): string {
  return ts ? new Date(ts * 1000).toLocaleDateString() : "";
}

async function loadCertFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) certText.value = await file.text();
}

async function doInstallCert() {
  if (!certText.value.trim()) return;
  tlsBusy.value = true;
  try {
    await installCert(certText.value);
    certText.value = "";
    if (tls.value) tls.value = { ...tls.value, custom: true };
    toast.info(t("Certificate installed - the device is restarting to apply it"));
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    tlsBusy.value = false;
  }
}

async function doRevertCert() {
  if (
    !confirm(
      t(
      "Remove your certificate and go back to the self-signed one? The device restarts, and a browser " +
        "that does not trust the device's own CA will then refuse it; this console then offers to open " +
        "the page without its saved copy, which shows the browser's warning. To renew a certificate, " +
        "use \"Replace\" instead: no revert needed.",
      ),
    )
  ) {
    return;
  }
  tlsBusy.value = true;
  try {
    await revertCert();
    if (tls.value) tls.value = { ...tls.value, custom: false };
    toast.info(t("Reverting to the self-signed certificate - the device is restarting"));
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    tlsBusy.value = false;
  }
}
</script>

<template>
  <div ref="root" class="settings">
    <nav :class="['settings-nav', { 'search-open': searchOpen }]">
      <div class="nav-search">
        <!-- Named and marked off, or a browser takes the box above a password
             field for a username box and fills in the saved login. -->
        <input
          ref="searchBox"
          v-model="query"
          type="search"
          class="settings-search"
          name="setting-filter"
          autocomplete="off"
          data-1p-ignore
          data-lpignore="true"
          :placeholder="t('Find a setting')"
          :aria-label="t('Find a setting')"
          :title="t('Find a setting ( / )')"
          @keydown="onSearchKey"
        />
        <button type="button" class="btn-link nav-search-back" @click="closeSearch">
          {{ t("Cancel") }}
        </button>
      </div>
      <button
        type="button"
        class="icon-btn nav-search-btn"
        :aria-label="t('Find a setting')"
        :title="t('Find a setting')"
        @click="openSearch"
      >
        <Icon name="search" :size="16" />
      </button>
      <div class="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="!query.trim() && currentSection === 'changed'"
          :class="['tab', 'tab-changed', { 'tab-active': !query.trim() && currentSection === 'changed' }]"
          :title="t('Every setting that differs from the factory value')"
          @click="pickSection('changed')"
        >
          {{ t("Changed") }} <span class="tab-count">{{ changedRows.length }}</span>
        </button>
        <button
          v-for="s in sections"
          :key="s.id"
          type="button"
          role="tab"
          :aria-selected="!query.trim() && s.id === currentSection"
          :class="['tab', { 'tab-active': !query.trim() && s.id === currentSection }]"
          @click="pickSection(s.id)"
        >
          {{ t(s.title) }}
        </button>
      </div>
    </nav>

    <!-- Beside the section list: the settings, and the buttons that act on
         all of them pinned under the scroll. -->
    <div class="settings-right">
      <!-- Everything but the section list: its own column in the window, the
           whole width in the panel. -->
      <div class="settings-main">
        <div v-if="restartPending.length" class="restart-pending" role="status">
          <span
            >{{ t("Applies after a restart:") }}
            <b>{{ restartPending.map((x) => t(x)).join(", ") }}</b></span
          >
          <button type="button" class="btn btn-sm" @click="doRestart">
            {{ t("Restart now") }}
          </button>
        </div>
        <ProfileBar v-if="sectionHasProfile" @values="(v) => emit('values', v)" />

        <p v-if="query.trim()" class="setting-note">
          {{ t("{n} of {total} settings match.", { n: searchHits.length, total: schema.length }) }}
        </p>
        <p v-else-if="currentSection === 'changed'" class="setting-note">
          {{
            changedRows.length
              ? t("Every setting that differs from the factory value. The arrow puts one back.")
              : t("Every setting is at its factory value.")
          }}
        </p>
        <p v-else-if="sectionBlurb" class="setting-note">{{ t(sectionBlurb) }}</p>

        <p v-if="sectionBlocked && !query.trim()" class="section-blocked">
          {{ t(sectionBlocked) }}
        </p>

        <div class="settings-list">
          <LanguagePicker v-if="currentSection === 'ui' && !query.trim()" />
          <template v-if="showUsbVideo && usbVideo">
            <h3 class="settings-group">{{ t("USB screen sharing") }}</h3>
            <div class="setting setting-bool">
              <div class="setting-text">
                <label class="setting-title" for="usb-video-enabled">{{ t("Allow USB video") }}</label>
                <p class="setting-note">{{ t("USB sharing turns off after restart. HDMI returns when sharing stops.") }}</p>
                <p class="setting-note">{{ t("Changing this setting briefly reconnects the target's USB devices. Your computer may ask you to allow them again.") }}</p>
              </div>
              <div class="setting-control">
                <input
                  id="usb-video-enabled"
                  type="checkbox"
                  :checked="usbVideo.enabled"
                  @click.prevent="setUsbVideo(!usbVideo.enabled)"
                />
              </div>
            </div>
            <div class="setting">
              <div class="setting-text">
                <label class="setting-title" for="usb-video-display">{{ t("Display") }}</label>
                <p v-if="!usbVideo.connected" class="setting-note">{{ t("Start OS Services on the connected computer.") }}</p>
                <p v-else-if="usbVideo.oversized" class="setting-note" role="status">
                  {{ t("Choose a display mode up to 1920 × 1200 on the computer.") }}
                </p>
              </div>
              <div class="setting-control">
                <select
                  id="usb-video-display"
                  :value="usbDisplayIndex"
                  :disabled="!usbVideo.displays.length && usbDisplayIndex === 0"
                  @change="selectUsbDisplay"
                >
                  <option v-if="usbDisplayIndex === -1" value="-1" disabled>{{ usbVideo.selected }}</option>
                  <option value="0">{{ t("Let the sender choose") }}</option>
                  <option v-for="(name, index) in usbVideo.displays" :key="index" :value="index + 1">{{ name }}</option>
                </select>
              </div>
            </div>
            <div class="setting">
              <div class="setting-text">
                <p class="setting-title">{{ t("Pairing fingerprint") }}</p>
                <p class="setting-note">{{ t("Compare this fingerprint before approving the device on your computer.") }}</p>
              </div>
              <div class="setting-control"><code>{{ usbVideo.fingerprint }}</code></div>
            </div>
          </template>
          <template v-else-if="usbVideoBlocked">
            <h3 class="settings-group">{{ t("USB screen sharing") }}</h3>
            <p class="setting-note">{{ t(usbVideoBlocked) }}</p>
          </template>
          <template v-if="currentSection === 'usb' && !query.trim()">
            <h3 class="settings-group" data-group="Functions">{{ t("Functions") }}</h3>
            <UsbTable :schema="schema" :values="values" :caps="caps" :disabled="busy" :save="write" @open="openSetting" />
          </template>
          <div v-if="currentSection === 'vpn'" class="setting">
            <div class="setting-head">
              <label class="setting-title" for="vpn-mode">{{ t("VPN backend") }}</label>
            </div>
            <div class="setting-control">
              <select
                id="vpn-mode"
                :value="vpnMode"
                :disabled="busy"
                @change="
                  setVpnMode(
                    ($event.target as HTMLSelectElement).value as VpnMode,
                  )
                "
                @wheel="guardWheel"
              >
                <option value="off">{{ t("Off") }}</option>
                <option value="wg">WireGuard</option>
                <option value="ts">Tailscale</option>
              </select>
            </div>
            <p class="setting-note">
              {{ t("Only one VPN runs at a time; choosing one shows just its settings.") }}
            </p>
          </div>

          <template v-for="block in grouped" :key="block.name || 'first'">
            <h3 v-if="block.name" class="settings-group" :data-group="block.name">
              {{ t(block.name) }}
              <a
                v-if="GROUP_DOCS[block.name]"
                style="margin-left: 0.5em; font-size: 0.75em; font-weight: normal"
                :href="GROUP_DOCS[block.name]"
                target="_blank"
                rel="noopener"
                >{{ t("how to wire it") }}</a
              >
            </h3>
            <p
              v-if="block.blocked && !openedBlocked.has(block.name)"
              class="setting-note group-blocked"
            >
              {{ t(block.blocked) }}
              <button type="button" class="btn-link" @click="openBlocked(block.name)">
                {{ t("Show its settings") }}
              </button>
            </p>
            <MaskTable
              v-if="isMaskBlock(block.rows) && !(block.blocked && !openedBlocked.has(block.name))"
              :columns="block.rows"
              :values="values"
              :ready="notifyReady"
              :disabled="busy || !!sectionBlocked"
              :save="write"
              :test="block.rows.some((r) => r.key.startsWith('notify_')) ? testChannel : undefined"
            />
            <div
              v-for="s in (block.blocked && !openedBlocked.has(block.name)) || isMaskBlock(block.rows) ? [] : block.rows"
              :key="s.key"
              :data-key="s.key"
              :class="[
                'setting',
                {
                  'setting-blocked': busy || sectionBlocked || blockedFor(s),
                  'setting-wide': wide(s),
                  'setting-bool': s.type === 'bool',
                },
              ]"
            >
              <div class="setting-text">
              <div class="setting-head">
                <label class="setting-title" :for="`set-${s.key}`">{{
                  t(s.title)
                }}</label>
                <span
                  v-if="s.reboot"
                  class="setting-flag"
                  :title="t('Applies after a restart')"
                  >{{ t("restart") }}</span
                >
                <span
                  v-if="ownValue(profiles, s.key)"
                  class="badge badge-profile"
                  :title="t('The profile {name} has its own value', { name: profileName })"
                  >{{ profileName }}</span
                >
                <span class="setting-head-actions">
                  <button
                    v-if="s.help && helpHasMore(s.help)"
                    type="button"
                    class="icon-btn"
                    :aria-label="t('What {title} does', { title: t(s.title) })"
                    :aria-expanded="helpOpen.has(s.key)"
                    :title="t('What this does')"
                    @click="toggleHelp(s.key)"
                  >
                    <Icon name="info" :size="14" />
                  </button>
                  <button
                    v-if="ownValue(profiles, s.key)"
                    type="button"
                    class="icon-btn"
                    :aria-label="t('{title} as in Default', { title: t(s.title) })"
                    :title="t('As in Default')"
                    :disabled="busy"
                    @click="backToDefault(s)"
                  >
                    <Icon name="undo" :size="14" />
                  </button>
                  <button
                    v-else-if="isChanged(s) && !blockedFor(s)"
                    type="button"
                    class="icon-btn"
                    :aria-label="t('Put {title} back to the factory value', { title: t(s.title) })"
                    :title="t('Back to the factory value')"
                    :disabled="busy"
                    @click="resetSetting(s)"
                  >
                    <Icon name="undo" :size="14" />
                  </button>
                </span>
              </div>
              <p v-if="blockedFor(s)" class="setting-note setting-note-blocked">
                {{ t(blockedFor(s) ?? "") }}
              </p>
              <p v-else-if="s.help" class="setting-note setting-hint">
                {{ helpOpen.has(s.key) ? t(s.help) : helpHead(t(s.help)) }}
              </p>
              </div>

              <div class="setting-control">
                <label v-if="s.type === 'bool'" class="switch">
                  <input
                    :id="`set-${s.key}`"
                    type="checkbox"
                    :checked="Boolean(values[s.key])"
                    :disabled="busy || !!sectionBlocked || !!blockedFor(s)"
                    @change="toggle(s.key, $event)"
                  />
                  <span class="muted">{{ values[s.key] ? t("On") : t("Off") }}</span>
                </label>

                <select
                  v-else-if="s.type === 'enum'"
                  :id="`set-${s.key}`"
                  :disabled="busy || !!sectionBlocked || !!blockedFor(s)"
                  :value="String(Number(values[s.key] ?? 0))"
                  @change="
                    write(
                      s.key,
                      Number(($event.target as HTMLSelectElement).value),
                    )
                  "
                  @wheel="guardWheel"
                >
                  <option
                    v-for="(c, i) in s.choices ?? []"
                    :key="c"
                    :value="String(i)"
                  >
                    {{ t(choiceLabel(s, i)) }}
                  </option>
                </select>

                <select
                  v-else-if="s.pin"
                  :id="`set-${s.key}`"
                  class="num-input"
                  :disabled="busy || !!sectionBlocked || !!blockedFor(s)"
                  :value="String(Number(values[s.key] ?? -1))"
                  @change="
                    write(
                      s.key,
                      Number(($event.target as HTMLSelectElement).value),
                    )
                  "
                  @wheel="guardWheel"
                >
                  <option value="-1">{{ t("None") }}</option>
                  <option
                    v-for="p in freePinsFor(s.key)"
                    :key="p"
                    :value="String(p)"
                  >
                    GPIO {{ p }}
                  </option>
                </select>

                <span v-else-if="s.type === 'int'" class="num-wrap">
                  <input
                    :id="`set-${s.key}`"
                    type="number"
                    class="num-input"
                    :min="s.min"
                    :max="s.max"
                    :value="shown(s.key, String(Number(values[s.key] ?? 0)))"
                    :disabled="!!sectionBlocked || !!blockedFor(s)"
                    @input="drafts[s.key] = ($event.target as HTMLInputElement).value"
                    @change="commitNumber(s.key, $event.target as HTMLInputElement)"
                    @wheel="guardWheel"
                  />
                  <span class="num-unit">{{ s.unit ? t(s.unit) : "" }}</span>
                </span>

                <!-- Read-only until focused: browsers do not autofill a read-only
                     field, and some ignore "new-password" and fill the console's
                     own password into the MQTT one. -->
                <input
                  v-else-if="s.secret"
                  :id="`set-${s.key}`"
                  type="password"
                  :name="`secret-${s.key}`"
                  autocomplete="new-password"
                  data-1p-ignore
                  data-lpignore="true"
                  data-form-type="other"
                  readonly
                  @focus="($event.target as HTMLInputElement).readOnly = false"
                  :maxlength="s.maxLength"
                  :placeholder="t('Blank keeps the saved one')"
                  :disabled="busy || !!sectionBlocked || !!blockedFor(s)"
                  @change="writeSecret(s, $event.target as HTMLInputElement)"
                />

                <!-- Which of the console's controls are shown: a tick per entry in
                     ui/features.ts over the list of hidden ids the device keeps. -->
                <UiFeatureList
                  v-else-if="s.key === 'ui_hidden'"
                  :value="String(values[s.key] ?? '')"
                  :disabled="busy || !!sectionBlocked || !!blockedFor(s)"
                  @change="write(s.key, $event)"
                />

                <!-- The time zone: one list of cities over the POSIX string the device takes. -->
                <select
                  v-else-if="s.key === 'sched_tz'"
                  :id="`set-${s.key}`"
                  :disabled="busy || !!sectionBlocked || !!blockedFor(s)"
                  :value="tzChoice(String(values[s.key] ?? ''))"
                  @change="
                    onTzPick(s.key, ($event.target as HTMLSelectElement).value)
                  "
                  @wheel="guardWheel"
                >
                  <option v-if="browserTz.exact" :value="browserTz.name">
                    {{ t("This browser: {zone}", { zone: tzLabel(browserTz.name) }) }}
                  </option>
                  <option
                    v-if="!tzChoice(String(values[s.key] ?? ''))"
                    :value="''"
                  >
                    {{ t("{value} (set another way)", { value: String(values[s.key] ?? "") || t("Not set") }) }}
                  </option>
                  <option v-for="z in tzOptions" :key="z.name" :value="z.name">
                    {{ z.label }}
                  </option>
                </select>

                <!-- Several lines (AmneziaWG options): a box that keeps them. -->
                <textarea
                  v-else-if="s.lines"
                  :id="`set-${s.key}`"
                  class="lines-input mono"
                  rows="6"
                  spellcheck="false"
                  autocapitalize="off"
                  autocomplete="off"
                  :maxlength="s.maxLength"
                  :value="shown(s.key, String(values[s.key] ?? ''))"
                  :disabled="!!sectionBlocked || !!blockedFor(s)"
                  @input="drafts[s.key] = ($event.target as HTMLTextAreaElement).value"
                  @change="commit(s.key, ($event.target as HTMLTextAreaElement).value)"
                ></textarea>

                <!-- Not a login form: without these a browser fills the console's
                     own saved user name into fields like the MQTT user. Read-only
                     until focused like the secret field above, since some browsers
                     ignore autocomplete="off" and a text setting commits on change -
                     a silent fill once overwrote the Username and locked the owner out. -->
                <input
                  v-else
                  :id="`set-${s.key}`"
                  type="text"
                  :name="`field-${s.key}`"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-form-type="other"
                  readonly
                  @focus="($event.target as HTMLInputElement).readOnly = false"
                  :maxlength="s.maxLength"
                  :value="shown(s.key, String(values[s.key] ?? ''))"
                  :disabled="!!sectionBlocked || !!blockedFor(s)"
                  @input="drafts[s.key] = ($event.target as HTMLInputElement).value"
                  @change="
                    commit(s.key, ($event.target as HTMLInputElement).value)
                  "
                />
              </div>


              <p v-if="s.key === 'ptr_scr_y' && findScreen" class="setting-note">
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="findingScreen"
                  :title="t('Moves the target\'s pointer across its whole desktop and fills these four in from where it shows up here. Needs the pointer visible and a still screen.')"
                  @click="runFindScreen"
                >
                  {{ findingScreen ? t("Wait...") : t("Find this screen") }}
                </button>
                {{ screenResult }}
              </p>
              <ScreenLayout
                v-if="
                  s.key === 'ptr_scr_y' &&
                  Number(values.ptr_desk_w ?? 0) > 0 &&
                  Number(values.ptr_desk_h ?? 0) > 0 &&
                  (screenW ?? 0) > 0
                "
                :desk-w="Number(values.ptr_desk_w)"
                :desk-h="Number(values.ptr_desk_h)"
                :x="Number(values.ptr_scr_x ?? 0)"
                :y="Number(values.ptr_scr_y ?? 0)"
                :w="screenW ?? 0"
                :h="screenH ?? 0"
              />

              <p v-if="s.key === 'ui_haptic_level'" class="setting-note">
                <button type="button" class="btn btn-sm" @click="hapticResult = hapticTry(s.choices?.[Number(values[s.key] ?? 0)])">
                  {{ t("Try it") }}
                </button>
                {{ hapticResult }}
              </p>

              <div v-if="WIFI_SSID_KEYS.includes(s.key) && !sectionBlocked && !blockedFor(s)" class="tg-find">
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="busy || wifiScanning"
                  @click="scanWifi(s.key)"
                >
                  {{ wifiScanning && wifiScanFor === s.key ? t("Scanning...") : t("Find networks") }}
                </button>
                <template v-if="wifiScanFor === s.key && !wifiScanning">
                  <p v-if="wifiScanError" class="setting-note setting-note-blocked">
                    {{ wifiScanError }}
                  </p>
                  <p v-else-if="wifiNets && !wifiNets.length" class="setting-note">
                    {{ t("No networks in sight.") }}
                  </p>
                  <ul v-else-if="wifiNets" class="tg-chats">
                    <li v-for="n in wifiNets" :key="n.ssid">
                      <button
                        type="button"
                        :class="['btn', 'btn-sm', { 'btn-on': String(values[s.key] ?? '') === n.ssid }]"
                        :disabled="busy"
                        @click="pickWifi(s.key, n.ssid)"
                      >
                        {{ n.ssid }}
                      </button>
                      <span class="muted">{{ t(n.signal) }} &middot; {{ n.rssi }} dBm{{ n.open ? " · " + t("open") : "" }}</span>
                    </li>
                  </ul>
                </template>
              </div>

              <div v-if="s.key === 'up_dav_pass' && values.up_dav_url" class="tg-find">
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="busy || upTest?.state === 'running'"
                  @click="checkUpload"
                >
                  {{ upTest?.state === "running" ? t("Checking...") : t("Check the folder") }}
                </button>
                <p
                  v-if="upTest && upTest.state !== 'running' && upTest.message"
                  :class="['setting-note', { 'setting-note-blocked': upTest.state === 'error' }]"
                >
                  {{ t(upTest.message) }}
                </p>
              </div>

              <div
                v-if="s.key === 'notify_tg_chat' && !blockedFor(s)"
                class="tg-find"
              >
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="busy || tgFinding"
                  @click="findChats"
                >
                  {{ tgFinding ? t("Asking Telegram...") : t("Find chats") }}
                </button>
                <p
                  v-if="tgFind?.state === 'error'"
                  class="setting-note setting-note-blocked"
                >
                  {{ t(tgFind.error ?? "") }}
                </p>
                <template v-else-if="tgFind?.state === 'ok'">
                  <p v-if="!tgFind.chats.length" class="setting-note">
                    {{ splitAt(t("No chats yet. Send any message to {bot}, or add it to a group, then press Find chats again."), "bot")[0] }}<b>@{{ tgFind.bot }}</b>{{ splitAt(t("No chats yet. Send any message to {bot}, or add it to a group, then press Find chats again."), "bot")[1] }}
                  </p>
                  <ul v-else class="tg-chats">
                    <li v-for="c in tgFind.chats" :key="c.id">
                      <button
                        type="button"
                        :class="[
                          'btn',
                          'btn-sm',
                          { 'btn-on': String(values[s.key] ?? '') === c.id },
                        ]"
                        :disabled="busy"
                        @click="write(s.key, c.id)"
                      >
                        {{ c.name || c.id }}
                      </button>
                      <span class="muted">{{ c.type }} &middot; {{ c.id }}</span>
                    </li>
                  </ul>
                </template>
              </div>
            </div>
          </template>

          <p v-if="oledI2cNote" class="setting-note">
            {{ t("This I\u00b2C OLED shares the capture chip's I\u00b2C bus \u2014 wire it to SDA {sda} \u00b7 SCL {scl} (plus 3V3 and GND).", { sda: oledI2cNote.sda, scl: oledI2cNote.scl }) }}
            {{ t("Those are the board's capture pins, so there's nothing to set here; the panel is auto-detected at 0x3C/0x3D.") }}
          </p>

          <div v-if="currentSection === 'pins'" class="pinmap">
            <div v-if="hasHeaders" class="pin-views">
              <button
                type="button"
                :class="['pin-view-btn', { on: pinView === 'header' }]"
                @click="pinView = 'header'"
              >
                {{ t("Header") }}
              </button>
              <button
                type="button"
                :class="['pin-view-btn', { on: pinView === 'gpio' }]"
                @click="pinView = 'gpio'"
              >
                {{ t("All GPIO") }}
              </button>
            </div>

            <template v-if="hasHeaders && pinView === 'header'">
              <p class="setting-note">
                {{ t("The expansion header of the {board}, laid out as it is on the board - so a pin here is a place to put a wire.", { board: pinInfo?.board ?? "" }) }}
                {{ t("Reserved pins are the board's fixed peripherals; assigned are set by the pin pickers on the other tabs; free pins are what those pickers offer.") }}
              </p>
              <p
                v-if="pinInfo?.headerVerified === false"
                class="setting-note pin-caveat"
              >
                {{ t("This pinout comes from the vendor's diagram and has not been checked against a board in hand.") }}
                {{ t("Confirm against the silkscreen before you wire anything.") }}
              </p>
              <div v-for="h in headerRows" :key="h.name" class="pin-header">
                <h4 v-if="h.name" class="pin-header-name">{{ h.name }}</h4>
                <ul class="pin-rows">
                  <li
                    v-for="(row, i) in h.rows"
                    :key="i"
                    :class="['pin-row', { numbered: h.numbered }]"
                  >
                    <span
                      :class="['pin-side', 'pin-left', `pin-${row.left.kind}`]"
                      :title="row.left.note ? t(row.left.note) : undefined"
                    >
                      <span class="pin-name">{{ row.left.label }}</span>
                      <span v-if="row.left.kind !== 'free'" class="pin-use">{{
                        t(row.left.use)
                      }}</span>
                    </span>
                    <span v-if="h.numbered" class="pin-n">{{ row.left.n }}</span>
                    <span v-if="h.numbered" class="pin-n">{{
                      row.right?.n
                    }}</span>
                    <span
                      v-if="row.right"
                      :class="['pin-side', 'pin-right', `pin-${row.right.kind}`]"
                      :title="row.right.note ? t(row.right.note) : undefined"
                    >
                      <span class="pin-name">{{ row.right.label }}</span>
                      <span v-if="row.right.kind !== 'free'" class="pin-use">{{
                        t(row.right.use)
                      }}</span>
                    </span>
                  </li>
                </ul>
              </div>
            </template>

            <template v-else>
              <p class="setting-note">
                {{ t("Every usable GPIO and what holds it.") }}
                {{ t("Reserved pins are the board's fixed peripherals; assigned are set by the pin pickers on the other tabs; free pins are what those pickers offer.") }}
                {{ t("Change a pin on its own tab.") }}
              </p>
              <p v-if="!hasHeaders && pinInfo?.board" class="setting-note">
                {{ t("No pinout is known for the {board}, so there is no header to draw.", { board: pinInfo.board }) }}
              </p>
              <ul class="pin-comb">
                <li
                  v-for="p in pinMap"
                  :key="p.pin"
                  :class="['pin-cell', `pin-${p.kind}`]"
                >
                  <span class="pin-num">{{ p.pin }}</span>
                  <span class="pin-use">{{ p.kind === "free" ? t("free") : t(p.use) }}</span>
                </li>
              </ul>
            </template>
            <p v-if="pinMap.length === 0" class="setting-note">
              {{ t("Reading the pin map...") }}
            </p>
          </div>

          <TailscaleStatus v-if="currentSection === 'vpn' && vpnMode === 'ts'" />
          <PushBrowsers v-if="currentSection === 'notify'" />

          <!-- A tailnet key lasts six months at most, so the date is worth
               saying out loud rather than leaving in the admin console. -->
          <div
            v-if="currentSection === 'vpn' && vpnMode === 'ts' && tsKeyNote"
            class="setting"
          >
            <div class="setting-head">
              <label class="setting-title">{{ t("Key") }}</label>
            </div>
            <p class="setting-note">{{ tsKeyNote }}</p>
          </div>

          <div v-if="currentSection === 'vpn' && vpnMode === 'wg' && !query.trim() && wgError" class="setting">
            <p class="setting-note warn">{{ t(wgError) }}</p>
          </div>
          <WgImport
            v-if="currentSection === 'vpn' && vpnMode === 'wg' && !query.trim()"
            :busy="busy"
            :save="writeMany"
          />

          <div
            v-if="currentSection === 'vpn' && vpnMode === 'wg' && wgPublicKey"
            class="setting"
          >
            <div class="setting-head">
              <label class="setting-title">{{ t("Device public key") }}</label>
            </div>
            <div class="setting-control pubkey-row">
              <input
                class="pubkey-field mono"
                type="text"
                :value="wgPublicKey"
                readonly
              />
              <button
                type="button"
                class="btn btn-sm"
                @click="copyText(wgPublicKey!)"
              >
                {{ t("Copy") }}
              </button>
            </div>
            <p class="setting-note">
              {{ t("Add this to your WireGuard hub as this device's peer public key.") }}
            </p>
          </div>
        </div>

        <div v-if="currentSection === 'system' && !query.trim()" class="firmware">
          <h3>{{ t("What this device can do") }}</h3>
          <p class="setting-note">{{ t("Every feature on one page, with a button to its settings.") }}</p>
          <button type="button" class="btn btn-sm" @click="emit('tour')">{{ t("Show") }}</button>
        </div>

        <div v-if="currentSection === 'security' && signedIn" class="firmware">
          <h3>{{ t("Session") }}</h3>
          <p class="setting-note">
            {{ splitAt(t("Signed in as {user}."), "user")[0] }}<strong>{{ sessionUser }}</strong>{{ splitAt(t("Signed in as {user}."), "user")[1] }}
            {{ t("Signing out ends this session only; other open consoles keep theirs.") }}
          </p>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="signingOut"
            @click="signOut"
          >
            {{ signingOut ? t("Signing out...") : t("Sign out") }}
          </button>
        </div>

        <details v-if="currentSection === 'security'" class="firmware fold">
        <summary><h3>{{ t("Password") }}</h3><span class="fold-status">{{ t("Change the console password") }}</span></summary>
        <form class="fold-body" @submit.prevent="submitPassword">
          <p class="setting-note">
            {{ t("Not listed above with the other settings: those can be read back, and a password that can be read back is not one.") }}
            {{ t("Changing it signs out every open console.") }}
          </p>
          <label class="field">
            <span>{{ t("Current password") }}</span>
            <input
              v-model="currentPassword"
              type="password"
              autocomplete="current-password"
            />
          </label>
          <label class="field">
            <span>{{ t("New password") }}</span>
            <input
              v-model="newPassword"
              type="password"
              autocomplete="new-password"
            />
          </label>
          <label class="field">
            <span>{{ t("Repeat it") }}</span>
            <input
              v-model="repeatPassword"
              type="password"
              autocomplete="new-password"
            />
          </label>
          <p v-if="passwordTooShort" class="setting-note">
            {{ t("At least 8 characters.") }}
          </p>
          <p v-else-if="passwordMismatch" class="setting-note">
            {{ t("The two do not match.") }}
          </p>
          <button
            type="submit"
            class="btn btn-sm"
            :disabled="
              changingPassword ||
              passwordTooShort ||
              passwordMismatch ||
              !newPassword
            "
          >
            {{ changingPassword ? t("Changing...") : t("Change password") }}
          </button>
        </form>
        </details>

        <TwoFactor v-if="currentSection === 'security'" />

        <details v-if="currentSection === 'security'" class="firmware fold">
          <summary><h3>{{ t("Viewing token") }}</h3><span class="fold-status">{{ tokenExists ? t("One exists") : t("None") }}</span></summary>
          <div class="fold-body">
          <p class="setting-note">
            {{ t("One long string that opens the picture and nothing else - the MJPEG stream, a single frame, and the capture's figures.") }}
            {{ t("It is for a dashboard that can only be handed a URL, such as a camera card in Home Assistant.") }}
            {{ t("It cannot press a key, touch the power, or change a setting, and the device keeps only a hash of it, so it is shown once.") }}
          </p>
          <p v-if="tokenShown" class="setting-note mono token-shown">
            {{ tokenShown }}
          </p>
          <p v-if="tokenShown" class="setting-note">
            {{ t("Copy it now.") }}
            <template v-for="(p, i) in tokenUse()" :key="i"
              ><span v-if="p.code" class="mono">{{ p.code }}</span
              ><template v-else>{{ p.text }}</template></template
            >
          </p>
          <p v-else-if="tokenExists" class="setting-note">
            {{ t("A token exists. Making a new one replaces it; whatever used the old one stops working.") }}
          </p>
          <div class="token-buttons">
            <button
              type="button"
              class="btn btn-sm"
              :disabled="tokenBusy"
              @click="makeViewToken"
            >
              {{ tokenExists ? t("Replace the token") : t("Create a token") }}
            </button>
            <button
              v-if="tokenExists"
              type="button"
              class="btn btn-sm btn-danger"
              :disabled="tokenBusy"
              @click="dropViewToken"
            >
              {{ t("Revoke") }}
            </button>
          </div>
          </div>
        </details>

        <AgentToken v-if="currentSection === 'security'" :agent-api="Number(props.values.agent_api ?? 0) !== 0" />

        <ViewerAccount v-if="currentSection === 'security' && signedIn" />

        <details v-if="currentSection === 'security'" class="firmware fold">
          <summary><h3>{{ t("Device certificate") }}</h3><span class="fold-status">{{ certStatus }}</span></summary>
          <div class="fold-body">

          <!-- Let's Encrypt for the tailnet name. Served only to whoever asks
               for that name, so the local name and the IPs below are unchanged. -->
          <div v-if="acme" class="acme">
            <p class="setting-note">
              <template v-if="acme.cert">
                {{ splitAt(t("Over Tailscale the device serves a Let's Encrypt certificate: {name} opens with nothing to import, until {date}.", { date: acmeDate(acme.expires) }), "name")[0]
                }}<a :href="`https://${acme.cert}/`" class="mono">{{ acme.cert }}</a>{{
                  splitAt(t("Over Tailscale the device serves a Let's Encrypt certificate: {name} opens with nothing to import, until {date}.", { date: acmeDate(acme.expires) }), "name")[1]
                }}
                {{ t("It renews itself.") }}
                <template v-if="acme.staging"> {{ t("(a test certificate - browsers do not trust it)") }}</template>
              </template>
              <template v-else-if="!acme.enabled">
                <template v-if="acme.name">{{
                  splitAt(t("Over Tailscale the device can get a certificate every browser trusts, from Let's Encrypt, for its tailnet name {name}."), "name")[0]
                }}<span class="mono">{{ acme.name }}</span>{{
                  splitAt(t("Over Tailscale the device can get a certificate every browser trusts, from Let's Encrypt, for its tailnet name {name}."), "name")[1]
                }}</template>
                <template v-else>{{ t("Over Tailscale the device can get a certificate every browser trusts, from Let's Encrypt, for its tailnet name.") }}</template>
                {{ t('Turn on "Trusted certificate (Let\'s Encrypt)" under VPN, Tailscale.') }}
              </template>
              <template v-else-if="!acme.tailscale">
                {{ t("Waiting for Tailscale to connect to get the Let's Encrypt certificate.") }}
              </template>
              <template v-else-if="!acme.domain">
                {{ t("HTTPS certificates are off for this tailnet.") }}
                {{ t("Turn them on in the Tailscale admin console, DNS page (MagicDNS has to be on too).") }}
              </template>
              <template v-else>
                {{ splitAt(t("No Let's Encrypt certificate yet for {domain}."), "domain")[0]
                }}<span class="mono">{{ acme.domain }}</span>{{
                  splitAt(t("No Let's Encrypt certificate yet for {domain}."), "domain")[1] }}
              </template>
            </p>
            <p v-if="acme.busy" class="setting-note">{{ t(acme.step) }}...</p>
            <p v-else-if="acme.error" class="setting-note acme-error">
              {{ t(acme.error) }}<template v-if="acme.nextTry">
                {{ t("Next try {when}.", { when: new Date(acme.nextTry * 1000).toLocaleString() }) }}</template>
            </p>
            <button
              v-if="acme.enabled && acme.tailscale && acme.domain"
              type="button"
              class="btn btn-sm"
              :disabled="acme.busy"
              @click="doRunAcme"
            >
              {{ acme.busy ? t("Working...") : acme.cert ? t("Renew now") : t("Get the certificate now") }}
            </button>
          </div>

          <template v-if="tls?.custom">
            <p class="setting-note">
              {{ t("The device is serving your own certificate.") }}
              {{ t("Whatever issued it is trusted elsewhere, so there is no CA to import here.") }}
            </p>
            <!-- Renewing is the common case - certificates are heading for
                 47-day lives - so it is a replace in place, not a revert first. -->
            <p class="setting-note" style="margin-top: 12px">
              {{ t("To renew it, paste the new certificate (chain, leaf first) and its private key, or pick a combined PEM file.") }}
              {{ t("It replaces the old one and the device restarts.") }}
              {{ splitAt(t("A script can do the same with {call}."), "call")[0] }}<code>PUT /api/v1/tls/cert</code>{{ splitAt(t("A script can do the same with {call}."), "call")[1] }}
            </p>
            <textarea
              v-model="certText"
              class="cert-input"
              rows="6"
              spellcheck="false"
              autocapitalize="off"
              autocomplete="off"
              placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----&#10;-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY-----"
            ></textarea>
            <div class="cert-actions">
              <input type="file" accept=".pem,.crt,.cer,.key,.txt" @change="loadCertFile" />
              <button
                type="button"
                class="btn btn-sm"
                :disabled="tlsBusy || !certText.trim()"
                @click="doInstallCert"
              >
                {{ tlsBusy ? t("Replacing...") : t("Replace certificate") }}
              </button>
            </div>
            <button
              type="button"
              class="btn btn-sm btn-quiet"
              style="margin-top: 12px"
              :disabled="tlsBusy"
              @click="doRevertCert"
            >
              {{
                tlsBusy ? t("Reverting...") : t("Revert to the self-signed certificate")
              }}
            </button>
          </template>

          <template v-else>
            <p class="setting-note">
              {{ t("The device is its own certificate authority, so a browser warns until you trust it - and refuses the WebSocket and the H.264 decoder until you do.") }}
              {{ t('Download the CA and add it to your operating system or browser\'s trusted authorities (not "your certificates"), then reach the device by its name.') }}
              {{ t("That clears the warning and enables H.264.") }}
            </p>
            <a class="btn btn-sm" href="/cert.pem" download="espkvm-ca.pem"
              >{{ t("Download CA certificate") }}</a
            >

            <template v-if="tls">
              <p class="setting-note" style="margin-top: 16px">
                {{ t("Or install your own certificate - from an internal CA, or a real one for a name that resolves to the device - so the browser trusts it without importing anything.") }}
                {{ t("Paste the certificate (chain, leaf first) followed by its private key, or pick a combined PEM file.") }}
                {{ t("The device restarts to apply it.") }}
              </p>
              <textarea
                v-model="certText"
                class="cert-input"
                rows="6"
                spellcheck="false"
                autocapitalize="off"
                autocomplete="off"
                placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----&#10;-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY-----"
              ></textarea>
              <div class="cert-actions">
                <input
                  type="file"
                  accept=".pem,.crt,.cer,.key,.txt"
                  @change="loadCertFile"
                />
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="tlsBusy || !certText.trim()"
                  @click="doInstallCert"
                >
                  {{ tlsBusy ? t("Installing...") : t("Install certificate") }}
                </button>
              </div>
            </template>
          </template>
          </div>
        </details>

        <p v-for="(line, i) in importReport" :key="i" class="setting-note">
          {{ line }}
        </p>

      </div>

      <div class="settings-footer">
        <button
          type="button"
          class="btn btn-sm"
          :disabled="busy"
          @click="doExport"
        >
          {{ t("Save settings to a file") }}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="busy"
          @click="fileInput?.click()"
        >
          {{ t("Load from a file") }}
        </button>
        <input
          ref="fileInput"
          type="file"
          accept=".json,application/json"
          hidden
          @change="onSettingsFile"
        />
        <button type="button" class="btn btn-sm" @click="doRestart">
          {{ t("Restart device") }}
        </button>
        <button
          type="button"
          class="btn btn-sm btn-danger settings-footer-end"
          :disabled="busy"
          @click="doReset"
        >
          {{ t("Restore defaults") }}
        </button>
      </div>
    </div>
  </div>
</template>
