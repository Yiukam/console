<script setup lang="ts">
import { useRailPopup } from "../ui/railPopup";
import Icon from "./Icon.vue";
/*
 * Live diagnostics as a rail button above Settings: the button carries the chip
 * temperature at a glance (the one number that says "healthy" or "in trouble"),
 * and a click opens the rest - memory and uptime - in a popup beside the rail.
 * The `side` prop is the rail's edge, so the popup always opens inward, over the
 * stage, whichever side the rail is on.
 */
import { computed, ref } from "vue";

import { CONSOLE_HEADER, logUrl, type SystemInfo } from "../state/device";
import { boardAsk, reportOpen, type ReportKind } from "../state/report";
import { t } from "../i18n";

/* The feedback thread in Discussions. */
const FEEDBACK_URL = "https://github.com/orgs/espkvm/discussions/65";

const props = defineProps<{ system: SystemInfo | null; side: "left" | "right" }>();
const emit = defineEmits<{ liveLog: [] }>();

const open = ref(false);
const root = ref<HTMLElement | null>(null);
useRailPopup(root, open);

function report(kind: ReportKind) {
  open.value = false;
  reportOpen.value = kind;
}

const tempLabel = computed(() => {
  const c = props.system?.tempC ?? 0;
  return c > 0 ? `${Math.round(c)}` : "";
});

/* A single coarse unit is enough at a glance - minutes, then hours, days,
   weeks, months, years - so the label stays two or three characters wide. */
const uptimeLabel = computed(() => {
  const s = props.system?.uptimeSeconds ?? 0;
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}min`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  if (s < 2592000) return `${Math.floor(s / 604800)}w`;
  if (s < 31536000) return `${Math.floor(s / 2592000)}m`;
  return `${Math.floor(s / 31536000)}y`;
});

/*
 * A crash dump kept from a panic. It is offered here rather than announced
 * loudly: by the time anyone reads this the device has been running again for
 * a while, and the one thing worth doing with it is sending it to the project.
 */
const dumpBytes = computed(() => props.system?.crashDumpBytes ?? 0);
const erasing = ref(false);

async function eraseDump() {
  erasing.value = true;
  try {
    await fetch("/api/v1/system/coredump", { method: "DELETE", headers: CONSOLE_HEADER });
  } finally {
    erasing.value = false;
  }
}
</script>

<template>
  <div class="dw" :data-side="side" ref="root" v-if="system">
    <button
      type="button"
      class="rail-btn dw-btn"
      :class="{ 'rail-btn-active': open }"
      :title="tempLabel ? t('Diagnostics - {temp} C, up {uptime}', { temp: tempLabel, uptime: uptimeLabel }) : t('Diagnostics, up {uptime}', { uptime: uptimeLabel })"
      :aria-label="t('Diagnostics')"
      @click="open = !open"
    >
      <span v-if="tempLabel" class="dw-temp mono">{{ tempLabel }}&deg;</span>
      <span class="dw-up mono">{{ uptimeLabel }}</span>
    </button>

    <template v-if="open">
      <div class="dw-backdrop" @click="open = false" />
      <div class="dw-popup">
        <div class="dw-head">
          <h3>{{ t("Diagnostics") }}</h3>
          <button
            type="button"
            class="btn btn-sm btn-icon btn-quiet"
            :aria-label="t('Close')"
            :title="t('Close')"
            @click="open = false"
          >
            <Icon name="close" :size="15" />
          </button>
        </div>
        <dl class="facts">
          <div v-if="system.tempC > 0" class="fact">
            <dt>{{ t("Chip temperature") }}</dt>
            <dd class="mono">{{ system.tempC.toFixed(1) }}&deg;C</dd>
          </div>
          <div class="fact">
            <dt>{{ t("Free memory") }}</dt>
            <dd class="mono">
              {{ t("{heap}K heap, {psram}M PSRAM", { heap: Math.round(system.heapFree / 1024), psram: Math.round(system.psramFree / 1024 / 1024) }) }}
            </dd>
          </div>
          <div class="fact">
            <dt>{{ t("Uptime") }}</dt>
            <dd class="mono">{{ t("{m} min", { m: Math.floor(system.uptimeSeconds / 60) }) }}</dd>
          </div>
          <div class="fact"><dt>ESP-IDF</dt><dd class="mono">{{ system.idf }}</dd></div>
          <div v-if="system.boardTempC != null" class="fact">
            <dt>{{ t("By the board") }}</dt>
            <dd class="mono">{{ system.boardTempC.toFixed(1) }}&deg;C</dd>
          </div>
          <div v-if="system.rtc" class="fact">
            <dt>{{ t("Clock") }}</dt>
            <dd>{{ t("battery-backed ({chip})", { chip: system.rtcChip || t("clock chip") }) }}</dd>
          </div>
        </dl>
        <!--
          The device keeps its own log in memory that survives a restart, which
          is the only way to see what a boot that failed had to say. Offered as
          a file because where it is going is a bug report.
        -->
        <p class="dw-log">
          <span class="dw-row">
            <button type="button" class="btn btn-sm" @click="open = false; emit('liveLog')">
              {{ t("Live log") }}
            </button>
            <a :href="logUrl()" download="espkvm-log.txt" class="btn btn-sm">
              {{ t("Download the log") }}
            </a>
          </span>
          <span class="muted">
            {{ t("The last few hundred lines, including the run before the current one.") }}
            {{ t("No passwords or keys \u2014 but it does name your network, addresses and MAC, so give it a look before posting it in public.") }}
          </span>
        </p>
        <p class="dw-log" v-if="dumpBytes > 0">
          <span class="dw-row">
            <a href="/api/v1/system/coredump" download class="btn btn-sm">
              {{ t("Download the crash dump") }}
            </a>
            <button type="button" class="btn btn-sm" :disabled="erasing" @click="eraseDump">
              {{ t("Throw it away") }}
            </button>
          </span>
          <span class="muted">
            {{ t("The firmware panicked and wrote {kb} KB of registers and stacks before rebooting.", { kb: Math.round(dumpBytes / 1024) }) }}
            {{ t("Worth attaching to a bug report \u2014 it holds no settings and no keys.") }}
          </span>
        </p>
        <!--
          Where to say what works and what does not. The device has no
          telemetry, so this is the only way that reaches the author.
        -->
        <p class="dw-log">
          <span class="dw-row">
            <button type="button" class="btn btn-sm" @click="report('bug')">
              {{ t("Report a problem") }}
            </button>
            <button v-if="boardAsk" type="button" class="btn btn-sm" @click="report('board')">
              {{ t("Say how this board works") }}
            </button>
            <a :href="FEEDBACK_URL" target="_blank" rel="noopener" class="btn btn-sm">
              {{ t("Tell me what you think") }}
            </a>
            <a href="https://github.com/espkvm/espkvm#if-it-does-not-work" target="_blank"
              rel="noopener" class="btn btn-sm btn-quiet">
              {{ t("If it does not work") }}
            </a>
          </span>
          <span class="muted">
            {{ t("What you like, what gets in your way, what is missing \u2014 one line is plenty.") }}
            {{ t("A report comes with the device's figures and log, and you see all of it first.") }}
          </span>
        </p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.dw {
  position: relative;
}

.dw-btn {
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  height: auto;
  padding: 4px 0;
  text-align: center;
}

.dw-log {
  margin: 14px 0 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: flex-start;
}

.dw-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.dw-log .muted {
  font-size: 12px;
  line-height: 1.4;
}

.dw-temp {
  font-size: 12px;
  line-height: 1.1;
}

.dw-up {
  font-size: 10px;
  line-height: 1.1;
  color: var(--text-faint);
}

.dw-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}

/* Anchored to the button and opening inward (away from the rail's edge). Fixed,
   not absolute: the rail scrolls and would clip it (see ui/railPopup.ts). */
.dw-popup {
  position: fixed;
  top: var(--pop-top, auto);
  bottom: var(--pop-bottom, 0);
  max-height: var(--pop-max-h, 80vh);
  overflow-y: auto;
  z-index: 41;
  width: 300px;
  max-width: 80vw;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-raised);
  box-shadow: var(--shadow, 0 8px 24px rgba(0, 0, 0, 0.4));
}

.dw[data-side="left"] .dw-popup {
  left: var(--pop-left);
}

.dw[data-side="right"] .dw-popup {
  right: var(--pop-right);
}

.dw-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dw-head h3 {
  margin: 0;
}

/* On a phone the rail is a row across the top, so "beside the button" points at
   the edge of the screen: the popup opened up and to the right, off the glass on
   both sides. Anchoring to a button that small buys nothing here - centre it. */
@media (max-width: 640px) {
  .dw-popup,
  .dw[data-side="left"] .dw-popup,
  .dw[data-side="right"] .dw-popup {
    position: fixed;
    left: var(--space-3);
    right: var(--space-3);
    top: 50%;
    bottom: auto;
    transform: translateY(-50%);
    width: auto;
    max-width: none;
    max-height: 80dvh;
    overflow-y: auto;
  }
}
</style>
