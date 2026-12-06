<script setup lang="ts">
/*
 * Settings, USB: what the target finds on its USB cable, and how much of the
 * port each function takes. The controls are the same settings as in their
 * own sections (Input, Virtual media...), gathered here; a choice that would
 * not fit is offered disabled. The device sends the weight of every set, so
 * nothing here does the FIFO math (state/usb.ts).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { t } from "../i18n";
import {
  choiceLabel,
  loadUsb,
  settingBlockedReason,
  type Capability,
  type Setting,
  type Values,
} from "../state/device";
import { bit, fitsWith, fnsFromValues, hasMouse, heldNow, heldPoller, inEndpoints, netBlocker, netConflict, weigh, type UsbFn, type UsbPort } from "../state/usb";

const props = defineProps<{
  schema: Setting[];
  values: Values;
  caps: Record<string, Capability>;
  disabled?: boolean;
  save: (key: string, value: number | boolean) => Promise<void>;
}>();
const emit = defineEmits<{ (e: "open", key: string): void }>();

const port = ref<UsbPort | null>(null);
const failed = ref("");
/* usb_net as the port shown was asked for: a save since that turns it off
   counts as a hold until a newer port says otherwise (heldNow). */
const netAsked = ref<unknown>(null);
let netAsking: unknown = null;
/* While turning the USB network off is on trial, nothing else says when that
   is kept: the poller looks again until it is. Only the newest load is shown,
   and each load replaces the one before, so netAsking is the shown one's. */
const poller = heldPoller(
  (signal) => {
    netAsking = props.values.usb_net ?? 0;
    return loadUsb(signal);
  },
  (p, error) => {
    port.value = p;
    failed.value = error;
    if (!error) netAsked.value = netAsking;
  },
  undefined,
  t("no answer"),
);
const refresh = poller.refresh;
onMounted(refresh);
onBeforeUnmount(poller.stop);

interface Row {
  title: string;
  fns: UsbFn[];
  /** The setting that turns it on, if the user has one. */
  key?: string;
}
const ROWS: Row[] = [
  { title: "Keyboard and mouse", fns: ["keyboard", "pointer", "relMouse"], key: "usb_legacy" },
  { title: "Gamepad", fns: ["pad"], key: "usb_pad" },
  { title: "Virtual media", fns: ["msc"], key: "msc_enable" },
  { title: "Serial port", fns: ["serial"], key: "usb_serial" },
  { title: "Sound over USB", fns: ["speaker"], key: "aud_usb" },
  { title: "USB screen sharing", fns: ["video"] },
  { title: "USB network", fns: ["net"], key: "usb_net" },
];

const mask = (fns: UsbFn[]) => fns.reduce((m, f) => m | bit(f), 0);
const setting = (key?: string) => (key ? props.schema.find((s) => s.key === key) : undefined);

const videoBuilt = computed(() => Boolean(props.caps.usb_video?.compiled));
/* What the saved settings put on the cable at the next start. USB screen
   sharing has no setting: it takes the endpoint left over, if there is one. */
const asked = computed(() => fnsFromValues(props.values));
const videoFits = computed(() => {
  const p = port.value;
  return Boolean(p) && videoBuilt.value && hasMouse(asked.value) &&
    weigh(p!, asked.value | bit("video")).fits;
});
const planned = computed(() => asked.value | (videoFits.value ? bit("video") : 0));
const weight = computed(() => (port.value ? weigh(port.value, planned.value) : null));
const pending = computed(() => port.value !== null && port.value.on !== planned.value);

/* Screen sharing where the firmware has it; the network where it has the setting. */
const rows = computed(() =>
  ROWS.filter((r) => (r.fns[0] === "video" ? videoBuilt.value : r.fns[0] !== "net" || setting(r.key))),
);

function endpoints(r: Row): number {
  const p = port.value;
  if (!p) return 0;
  /* The old BIOS keyboard is the keyboard alone, and there is one mouse: the
     one for the pointer mode. */
  const fns = r.key === "usb_legacy" ? mask(r.fns) & (asked.value | bit("keyboard")) : mask(r.fns);
  return inEndpoints(p, fns);
}

function settingOn(key: string): boolean {
  return Number(props.values[key] ?? 0) !== 0;
}

/* A word for each row: on now, off, waiting for a restart, or why not. */
function state(r: Row): { text: string; cls: string } {
  const p = port.value;
  if (!p) return { text: "", cls: "" };
  const m = mask(r.fns);
  const live = (p.on & m) !== 0;
  const next = (planned.value & m) !== 0;
  if (r.fns[0] === "video") {
    if (live) return { text: t("On"), cls: "usb-on" };
    if (!next) return { text: t("No room"), cls: "usb-warn" };
    return { text: t("After a restart"), cls: "usb-pending" };
  }
  if (r.key && r.key !== "usb_legacy" && settingOn(r.key) && !next) {
    if (p.leftOut & m) return { text: t("No room"), cls: "usb-warn" };
    return {
      text: settingOn("usb_legacy") ? t("Not with the old BIOS keyboard") : t("Not with a pad-only gamepad"),
      cls: "usb-warn",
    };
  }
  if (live === next) return live ? { text: t("On"), cls: "usb-on" } : { text: t("Off"), cls: "usb-off" };
  return { text: t("After a restart"), cls: "usb-pending" };
}

function blocked(key: string): string | null {
  const s = setting(key);
  return s ? settingBlockedReason(s, props.caps) : null;
}
/* A choice is offered only if the set still fits with it, and the firmware
   takes it: not the USB network together with a mode that leaves it out. */
function refusal(key: string, value: number | boolean): "" | "net" | "profile" | "held" | "room" {
  /* Under a profile of one's own the old BIOS keyboard and a pad-only gamepad
     are allowed: they leave the USB network out while that profile is active. */
  const mayDrop = port.value?.netProfileMayDrop === true;
  if (!mayDrop && netConflict(props.values, key, Number(value))) return "net";
  if (netBlocker(port.value, key, Number(value))) return "profile";
  if (!mayDrop && netConflict(props.values, key, Number(value), heldNow(port.value, netAsked.value, props.values))) return "held";
  if (port.value && !fitsWith(port.value, props.values, key, Number(value))) return "room";
  return "";
}
function fits(key: string, value: number | boolean): boolean {
  return !refusal(key, value);
}
/* Why a choice is offered disabled: a few words after an option's name. */
function why(key: string, value: number): string {
  const r = refusal(key, value);
  if (r === "net") return t("not with the USB network");
  if (r === "held") return t("not until the USB network is off for good");
  return r === "room" ? t("no room") : "";
}
/* Why a checkbox is disabled, as its tooltip. */
function boxTitle(key: string): string {
  if (settingOn(key)) return "";
  switch (refusal(key, true)) {
    case "net":
      if (key !== "usb_net") return t("Not with the USB network: turn it off first.");
      return settingOn("usb_legacy") ? t("Not with the old BIOS keyboard") : t("Not with a pad-only gamepad");
    case "profile":
      return t("Not with profile \"{name}\": it has the old BIOS keyboard or a pad-only gamepad.", {
        name: netBlocker(port.value, key, true),
      });
    case "held":
      return t("Not until the USB network is off for good: choose this once the device is back after the restart.");
    case "room":
      return t("No room: turn something else off first.");
    default:
      return "";
  }
}

async function pick(key: string, e: Event) {
  const el = e.target as HTMLSelectElement;
  await props.save(key, Number(el.value));
  await nextTick();
  el.value = String(Number(props.values[key] ?? 0));
}
async function flip(key: string, e: Event) {
  const box = e.target as HTMLInputElement;
  await props.save(key, box.checked);
  await nextTick();
  box.checked = settingOn(key);
}

/* The device answers what is on now from boot, so this only changes after a
   restart; reloading on a save keeps the table honest about leftOut. */
watch(() => props.values, refresh);

const kb = (bytes: number) => (bytes / 1024).toFixed(1);
const pct = (used: number, max: number) => `${Math.min(100, (100 * used) / max)}%`;
</script>

<template>
  <div class="usb-table-wrap">
    <p v-if="failed" class="setting-note">{{ t("Could not read the USB port: {error}", { error: failed }) }}</p>
    <template v-if="port && weight">
      <div class="usb-meters">
        <div class="usb-meter">
          <div class="usb-meter-label">
            <span>{{ t("Endpoints") }}</span>
            <span>{{ t("{used} of {max}", { used: weight.inUsed, max: port.inMax }) }}</span>
          </div>
          <div class="usb-meter-bar" :class="{ 'usb-meter-full': weight.inUsed >= port.inMax }">
            <div :style="{ width: pct(weight.inUsed, port.inMax) }"></div>
          </div>
        </div>
        <div class="usb-meter">
          <div class="usb-meter-label">
            <span>{{ t("USB memory") }}</span>
            <span>{{ t("{used} of {max} KB", { used: kb(weight.memUsed), max: kb(port.memMax) }) }}</span>
          </div>
          <div class="usb-meter-bar">
            <div :style="{ width: pct(weight.memUsed, port.memMax) }"></div>
          </div>
        </div>
      </div>
      <p class="setting-note">
        {{ t("The port has {n} endpoints for data going to the target and {kb} KB of memory shared by all of them. A choice that does not fit is greyed out. Changes take effect after a restart.", { n: port.inMax, kb: port.memMax / 1024 }) }}
      </p>
      <p v-if="pending" class="setting-note usb-pending-note">
        {{ t("Restart the device to put these changes on the cable.") }}
      </p>
      <table class="usb-table">
        <thead>
          <tr>
            <th>{{ t("Function") }}</th>
            <th>{{ t("Endpoints") }}</th>
            <th>{{ t("Now") }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.title">
            <th>
              <button v-if="r.key && setting(r.key)" type="button" class="btn-link" @click="emit('open', r.key)">
                {{ t(r.title) }}
              </button>
              <template v-else>{{ t(r.title) }}</template>
            </th>
            <td>{{ endpoints(r) }}</td>
            <td><span :class="['usb-state', state(r).cls]">{{ state(r).text }}</span></td>
            <td class="usb-control">
              <template v-if="r.key && setting(r.key)">
                <span v-if="blocked(r.key)" class="usb-blocked">{{ blocked(r.key) }}</span>
                <label v-else-if="r.key === 'usb_legacy'" class="usb-check">
                  <input
                    type="checkbox"
                    :checked="settingOn(r.key)"
                    :disabled="disabled || (!settingOn(r.key) && !fits(r.key, true))"
                    :title="boxTitle(r.key)"
                    @change="flip(r.key, $event)"
                  />
                  {{ t("Old BIOS keyboard") }}
                </label>
                <select
                  v-else-if="setting(r.key)!.type === 'enum'"
                  :aria-label="t(r.title)"
                  :value="Number(values[r.key] ?? 0)"
                  :disabled="disabled"
                  @change="pick(r.key, $event)"
                >
                  <option
                    v-for="(_, i) in setting(r.key)!.choices ?? []"
                    :key="i"
                    :value="i"
                    :disabled="i !== Number(values[r.key] ?? 0) && !fits(r.key, i)"
                  >
                    {{ t(choiceLabel(setting(r.key)!, i)) }}{{ i !== Number(values[r.key] ?? 0) && !fits(r.key, i) ? " - " + why(r.key, i) : "" }}
                  </option>
                </select>
                <input
                  v-else
                  type="checkbox"
                  :aria-label="t(r.title)"
                  :checked="settingOn(r.key)"
                  :disabled="disabled || (!settingOn(r.key) && !fits(r.key, true))"
                  :title="boxTitle(r.key)"
                  @change="flip(r.key, $event)"
                />
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>

<style scoped>
.usb-table-wrap {
  overflow-x: auto;
  margin-bottom: var(--space-3, 12px);
}
.usb-meters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin-bottom: 8px;
}
.usb-meter-label {
  display: flex;
  justify-content: space-between;
  font-size: 0.9em;
  margin-bottom: 4px;
}
.usb-meter-bar {
  height: 8px;
  border-radius: 4px;
  background: var(--bg-sunken, rgba(127, 127, 127, 0.25));
  overflow: hidden;
}
.usb-meter-bar > div {
  height: 100%;
  background: var(--accent, #4a9eff);
}
.usb-meter-full > div {
  background: var(--warn, #e0a030);
}
.usb-table {
  border-collapse: collapse;
  width: 100%;
  margin-top: 8px;
}
.usb-table th,
.usb-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--border, rgba(127, 127, 127, 0.25));
  text-align: left;
}
.usb-table thead th {
  font-weight: 600;
  white-space: nowrap;
}
.usb-table tbody th {
  font-weight: normal;
}
.usb-table td:nth-child(2) {
  text-align: center;
}
.usb-control {
  text-align: right;
}
.usb-control input[type="checkbox"] {
  width: 18px;
  height: 18px;
}
.usb-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.usb-state {
  white-space: nowrap;
}
.usb-off,
.usb-blocked {
  color: var(--text-muted);
}
.usb-on {
  color: var(--ok);
}
.usb-warn {
  color: var(--warn, #e0a030);
}
.usb-pending,
.usb-pending-note {
  color: var(--accent, #4a9eff);
}
.usb-blocked {
  font-size: 0.85em;
}
</style>
