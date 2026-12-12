<script setup lang="ts">
/*
 * Fill the WireGuard settings from a .conf: the file a server hands a client
 * (the Amnezia app, wg-quick, a router). An AmneziaWG one brings its options
 * too. All the settings go in one write, so the tunnel restarts once.
 *
 * The box holds a private key, so it is emptied once the settings are saved.
 */
import { ref } from "vue";

import { t, tn } from "../i18n";
import { toast } from "../state/toasts";
import { parseWgConf, type WgConfError } from "../state/wgConf";

const props = defineProps<{
  busy: boolean;
  save: (patch: Record<string, string | number | boolean>) => Promise<boolean>;
}>();

const text = ref("");
const note = ref("");

function errorText(e: WgConfError): string {
  switch (e) {
    case "no-interface":
      return t("This is not a WireGuard .conf: it has no [Interface] section.");
    case "no-peer":
      return t("The .conf has no [Peer] section.");
    case "no-private-key":
      return t("The .conf has no PrivateKey.");
    case "no-address":
      return t("The .conf has no IPv4 Address.");
    case "no-public-key":
      return t("The peer has no PublicKey.");
    case "no-endpoint":
      return t("The peer has no Endpoint.");
    case "ipv6-endpoint":
      return t("The peer's Endpoint is an IPv6 address. The tunnel runs over IPv4 only.");
    case "too-long":
      return t("The AmneziaWG lines are longer than the device can keep.");
  }
}

async function loadFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) text.value = await file.text();
  input.value = "";
}

async function doImport() {
  const r = parseWgConf(text.value);
  if ("error" in r) {
    toast.error(errorText(r.error));
    return;
  }
  if (!(await props.save(r.settings))) return;
  text.value = "";
  const parts = [r.amnezia ? t("AmneziaWG settings imported.") : t("WireGuard settings imported.")];
  if (r.notUsed.length) {
    parts.push(
      t("Not used here: {keys}. Only the tunnel's own subnet goes through it.", { keys: r.notUsed.join(", ") }),
    );
  }
  if (r.extraPeers) {
    parts.push(tn("{n} more peer was left out: the device uses the first.", "{n} more peers were left out: the device uses the first.", r.extraPeers));
  }
  note.value = parts.join(" ");
  toast.info(parts[0]);
}
</script>

<template>
  <div class="setting">
    <div class="setting-head">
      <label class="setting-title" for="wg-conf">{{ t("Import a .conf") }}</label>
    </div>
    <p class="setting-note">
      {{ t("Paste the .conf the server gave you, or pick the file. It fills in the fields above, for WireGuard or AmneziaWG.") }}
    </p>
    <textarea
      id="wg-conf"
      v-model="text"
      class="cert-input"
      rows="6"
      spellcheck="false"
      autocapitalize="off"
      autocomplete="off"
      placeholder="[Interface]&#10;PrivateKey = ...&#10;Address = ...&#10;&#10;[Peer]&#10;PublicKey = ...&#10;Endpoint = ..."
    ></textarea>
    <div class="cert-actions">
      <input type="file" accept=".conf,.txt" @change="loadFile" />
      <button type="button" class="btn btn-sm" :disabled="busy || !text.trim()" @click="doImport">
        {{ t("Import") }}
      </button>
    </div>
    <p v-if="note" class="setting-note">{{ note }}</p>
  </div>
</template>
