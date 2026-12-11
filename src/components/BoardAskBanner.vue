<script setup lang="ts">
/*
 * On a board nobody has reported on, or whose frame rate nobody has measured:
 * a request for a word about it, once the device has had a picture and ten
 * minutes of work behind it. Asked once per board and question in a browser.
 */
import { computed, ref, watch } from "vue";

import type { SystemInfo, VideoStatus } from "../state/device";
import { boardAsk, reportOpen } from "../state/report";
import { t } from "../i18n";

const props = defineProps<{ system: SystemInfo | null; status: VideoStatus | null }>();

const MIN_UPTIME_S = 600;
const KEY = "espkvm.boardAsked";
const mark = computed(() => `${props.system?.boardId ?? ""} ${boardAsk.value ?? ""}`);

const asked = ref(true);
watch(
  mark,
  (m) => {
    try {
      asked.value = (localStorage.getItem(KEY) ?? "").split("\n").includes(m);
    } catch {
      asked.value = true; /* no storage: keep quiet rather than ask on every load */
    }
  },
  { immediate: true },
);

const show = computed(
  () =>
    !asked.value &&
    boardAsk.value !== null &&
    Boolean(props.status?.signal) &&
    (props.system?.uptimeSeconds ?? 0) >= MIN_UPTIME_S &&
    !(props.system?.trialSeconds ?? 0),
);

function done() {
  asked.value = true;
  try {
    const old = (localStorage.getItem(KEY) ?? "").split("\n").filter(Boolean);
    localStorage.setItem(KEY, [...old, mark.value].join("\n"));
  } catch {
    /* gone for this visit */
  }
}

function tell() {
  done();
  reportOpen.value = "board";
}
</script>

<template>
  <div v-if="show" class="update-banner" role="status">
    <span>
      {{
        boardAsk === "untested"
          ? t("Nobody has told the project yet how ESP-KVM runs on this board. Does it work for you? A short report takes a minute.")
          : t("The project has no frame rate for this board yet. Send yours? It takes a minute.")
      }}
    </span>
    <button type="button" class="btn btn-sm btn-primary" @click="tell">{{ t("Send a report") }}</button>
    <button type="button" class="btn btn-sm" @click="done">{{ t("No, thanks") }}</button>
  </div>
</template>
