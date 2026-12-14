<script setup lang="ts">
/*
 * The agent token, for an MCP client (Claude Code, Claude Desktop or any other
 * agent) talking to /mcp on this device. Reading the screen comes with it;
 * typing and power are boxes ticked when it is made. Shown once, with the
 * command that adds the device to Claude Code.
 *
 * The client checks the certificate, so the address in the command is the
 * Tailscale name when there is one: that has a real certificate. A local
 * address works only for a client told to trust this device's own CA.
 */
import { computed, ref } from "vue";

import { createAgentToken, loadAgentToken, revokeAgentToken } from "../state/auth";
import { t } from "../i18n";
import { toast } from "../state/toasts";

const props = defineProps<{ agentApi: boolean }>();

const exists = ref(false);
const had = ref({ input: false, power: false });
const input = ref(false);
const power = ref(false);
const shown = ref("");
const busy = ref(false);
const tailnetName = ref("");

void loadAgentToken()
  .then((a) => {
    exists.value = a.exists;
    had.value = { input: a.input, power: a.power };
  })
  .catch(() => {});
void fetch("/api/v1/tailscale")
  .then((r) => (r.ok ? r.json() : null))
  .then((s: { name?: string; state?: string } | null) => {
    if (s?.name) tailnetName.value = s.name.replace(/\.$/, "");
  })
  .catch(() => {});

const url = computed(() => `https://${tailnetName.value || location.host}/mcp`);
const command = computed(
  () => `claude mcp add --transport http espkvm ${url.value} --header "Authorization: Bearer ${shown.value}"`,
);
const status = computed(() => {
  if (!exists.value) return t("None");
  const can = [t("reads the screen")];
  if (had.value.input) can.push(t("types"));
  if (had.value.power) can.push(t("power"));
  return can.join(", ");
});

async function make() {
  if (exists.value && !confirm(t("Replace the agent token? Whatever uses the old one stops working."))) return;
  busy.value = true;
  try {
    shown.value = await createAgentToken(input.value, power.value);
    exists.value = true;
    had.value = { input: input.value, power: power.value };
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    busy.value = false;
  }
}

async function drop() {
  if (!confirm(t("Revoke the agent token? Whatever uses it stops working."))) return;
  busy.value = true;
  try {
    await revokeAgentToken();
    exists.value = false;
    shown.value = "";
    toast.info(t("Agent token revoked"));
  } catch (err) {
    toast.error(t(err instanceof Error ? err.message : String(err)));
  } finally {
    busy.value = false;
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.info(t("Copied"));
  } catch {
    /* no clipboard over plain HTTP: the text stays on screen to select */
  }
}
</script>

<template>
  <details class="firmware fold">
    <summary>
      <h3>{{ t("Agent token (MCP)") }}</h3>
      <span class="fold-status">{{ status }}</span>
    </summary>
    <div class="fold-body">
      <p class="setting-note">
        {{ t("Lets an AI agent such as Claude Code use this device over MCP, at /mcp: read the screen, and, if you allow it, type and press the power button.") }}
        {{ t("It works only while the agent API is on, and the device keeps only a hash of it, so it is shown once.") }}
      </p>
      <p v-if="!props.agentApi" class="setting-note agent-warn">
        {{ t("The agent API is off, so /mcp answers no one. Turn it on above.") }}
      </p>
      <label class="agent-check">
        <input v-model="input" type="checkbox" :disabled="busy" />
        {{ t("Keyboard and pointer: type, press keys, click, pick a profile or a virtual media image") }}
      </label>
      <label class="agent-check">
        <input v-model="power" type="checkbox" :disabled="busy" />
        {{ t("Power: the power button, reset and Wake-on-LAN") }}
      </label>
      <template v-if="shown">
        <p class="setting-note mono token-shown">{{ shown }}</p>
        <p class="setting-note">
          {{ t("Copy it now. To add the device to Claude Code:") }}
        </p>
        <p class="setting-note mono token-shown">{{ command }}</p>
        <div class="token-buttons">
          <button type="button" class="btn btn-sm" @click="copy(command)">{{ t("Copy the command") }}</button>
        </div>
        <p v-if="!tailnetName" class="setting-note">
          {{ t("The client checks the certificate. Over Tailscale the device has a real one. On the local network, give the client this device's CA first (Device certificate below).") }}
        </p>
      </template>
      <p v-else-if="exists" class="setting-note">
        {{ t("A token exists. Making a new one replaces it; whatever used the old one stops working.") }}
      </p>
      <div class="token-buttons">
        <button type="button" class="btn btn-sm" :disabled="busy" @click="make">
          {{ exists ? t("Replace the token") : t("Create a token") }}
        </button>
        <button v-if="exists" type="button" class="btn btn-sm btn-danger" :disabled="busy" @click="drop">
          {{ t("Revoke") }}
        </button>
      </div>
    </div>
  </details>
</template>

<style scoped>
.agent-check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  margin: var(--space-1) 0;
}
.agent-warn {
  color: var(--warn);
}
</style>
