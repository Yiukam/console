<script setup lang="ts">
/*
 * A report about the device, in one window: what the person has to say, and
 * under it everything that goes along. The button saves the whole report as a
 * file and opens GitHub with the form filled in; the file is for dropping into
 * it, since an address cannot carry a log. What is in it: state/report.ts.
 */
import { computed, onMounted, onUnmounted, ref } from "vue";

import { logUrl, type Capability, type SystemInfo, type Values, type VideoStatus } from "../state/device";
import { boardUrl, facts, issueUrl, privateValues, redact, reportFile, type ReportKind } from "../state/report";
import { toast } from "../state/toasts";
import { videoHistory } from "../state/videoHistory";
import { copyToClipboard } from "../ui/clipboard";
import { inputRtt } from "../input/control";
import { drawn, transport } from "../video/stream";
import { t } from "../i18n";
import Icon from "./Icon.vue";

const props = defineProps<{
  kind: ReportKind;
  system: SystemInfo | null;
  status: VideoStatus | null;
  caps: Record<string, Capability>;
  values: Values;
  latency: string | null;
  /** A view-only sign-in may not read the device's log. */
  logAllowed: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const words = ref("");
const withLog = ref(true);
const rawLog = ref("");
const logState = ref<"loading" | "ready" | "none">("loading");
const sent = ref(false);

onMounted(async () => {
  if (!props.logAllowed) {
    logState.value = "none";
    return;
  }
  try {
    const r = await fetch(logUrl(), { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    rawLog.value = await r.text();
    logState.value = rawLog.value ? "ready" : "none";
  } catch {
    logState.value = "none";
  }
});

/* Frames this tab draws, as the Video readout counts them. */
const shownFps = ref(0);
const inputMs = ref(0);
const via = ref("");
let from = drawn.frames;
let at = performance.now();
const tick = window.setInterval(() => {
  const now = performance.now();
  shownFps.value = ((drawn.frames - from) * 1000) / (now - at);
  from = drawn.frames;
  at = now;
  inputMs.value = Math.round(inputRtt.ms);
  via.value = transport.via;
}, 1000);
onUnmounted(() => window.clearInterval(tick));

const log = computed(() =>
  withLog.value && rawLog.value ? redact(rawLog.value, privateValues(props.values)) : "",
);
const factsText = computed(() =>
  facts({
    system: props.system,
    status: props.status,
    caps: props.caps,
    history: videoHistory.value,
    shownFps: shownFps.value,
    via: via.value,
    inputMs: inputMs.value,
    latency: props.latency,
    log: rawLog.value,
    browser: navigator.userAgent,
  }),
);
const whole = () => reportFile(words.value, factsText.value, log.value);

function save() {
  const url = URL.createObjectURL(new Blob([whole()], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `espkvm-report-${props.system?.boardId ?? "device"}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function copy() {
  if (await copyToClipboard(whole())) toast.info(t("Copied to clipboard"));
  else toast.error(t("The browser would not give this page the clipboard"));
}

/* A plain link, so no popup blocker gets in the way; the file is saved on the
   same click. */
const address = computed(() =>
  props.kind === "bug"
    ? issueUrl(words.value, factsText.value, props.system, log.value)
    : boardUrl(words.value, factsText.value, props.system?.boardId),
);
function go() {
  if (log.value) save();
  sent.value = true;
}
</script>

<template>
  <div class="rp-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')" @keydown.stop @keyup.stop>
    <section class="rp" role="dialog" aria-modal="true" aria-labelledby="rp-title">
      <header class="rp-head">
        <h2 id="rp-title">{{ kind === "bug" ? t("Report a problem") : t("Say how this board works") }}</h2>
        <button type="button" class="btn btn-sm btn-icon btn-quiet" :aria-label="t('Close')" :title="t('Close')" @click="emit('close')">
          <Icon name="close" :size="15" />
        </button>
      </header>

      <label class="rp-words">
        <span>{{ kind === "bug" ? t("What happened, and what did you expect?") : t("What works, and what does not?") }}</span>
        <textarea
          v-model="words"
          rows="4"
          :placeholder="kind === 'bug' ? t('The picture froze after ten minutes, a reload brought it back') : t('Picture, keyboard and mouse, network, microSD, and which capture board')"
        />
      </label>
      <p v-if="kind === 'board'" class="muted">
        {{ t("For a fair frame rate, play a video full screen on the target for ten seconds first: a still screen sends almost no frames.") }}
      </p>

      <details class="rp-what" open>
        <summary>{{ t("What goes with it") }}</summary>
        <pre class="mono">{{ factsText }}</pre>
      </details>
      <template v-if="logState !== 'none'">
        <label class="rp-check">
          <input v-model="withLog" type="checkbox" :disabled="logState === 'loading'" />
          <span>{{ t("The device log, with addresses, network and user names taken out") }}</span>
        </label>
        <details v-if="log" class="rp-what">
          <summary>{{ t("Read the log first") }}</summary>
          <pre class="mono">{{ log }}</pre>
        </details>
      </template>
      <p v-else class="muted">{{ t("Without the device log: this sign-in cannot read it, or the device did not answer.") }}</p>

      <div class="rp-row">
        <a
          :href="address"
          target="_blank"
          rel="noopener"
          class="btn btn-sm btn-primary"
          :class="{ 'rp-wait': logState === 'loading' }"
          :aria-disabled="logState === 'loading'"
          @click="go"
        >
          {{ t("Continue on GitHub") }}
        </a>
        <button type="button" class="btn btn-sm" @click="save">{{ t("Save as a file") }}</button>
        <button type="button" class="btn btn-sm" @click="copy">{{ t("Copy") }}</button>
      </div>
      <p v-if="sent && log" class="rp-sent" role="status">
        {{ t("The report is in your downloads. Drop the file into the form on GitHub, then submit it there.") }}
      </p>
      <p v-else class="muted">
        {{ t("GitHub opens with the form filled in. Nothing is posted until you submit it there, and what you post is public.") }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.rp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: var(--space-3);
  background: rgb(0 0 0 / 45%);
}

.rp {
  width: min(620px, 100%);
  max-height: calc(100dvh - 2 * var(--space-3));
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg-overlay);
  color: var(--text);
  box-shadow: 0 12px 40px rgb(0 0 0 / 35%);
}

.rp p {
  margin: 0;
  font-size: var(--text-sm);
}

.rp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.rp-head h2 {
  margin: 0;
  font-size: var(--text-lg, 1.125rem);
}

.rp-words {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.rp-words textarea {
  width: 100%;
  padding: var(--space-2);
  resize: vertical;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--text);
  font: inherit;
}

.rp-check {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.rp-what summary {
  cursor: pointer;
}

.rp-what pre {
  margin: var(--space-1) 0 0;
  max-height: 30dvh;
  overflow: auto;
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.rp-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rp-row a {
  text-decoration: none;
}

.rp-wait {
  pointer-events: none;
  opacity: 0.5;
}
</style>
