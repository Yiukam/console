/*
 * A WireGuard or AmneziaWG .conf, as a client gets it from a server (the
 * Amnezia app, wg-quick, a router), turned into the device's wg_* settings.
 *
 * The device runs one peer and a split tunnel, so some lines have no setting:
 * DNS, MTU, ListenPort, AllowedIPs and any peer after the first. They are
 * listed back, so the console can say they were not used.
 */

/* The AmneziaWG lines that go into wg_awg as they are. The firmware checks
   their values (kvm_awg.c): a wrong one shows as the tunnel's error. */
const AWG_KEYS = [
  "Jc", "Jmin", "Jmax",
  "S1", "S2", "S3", "S4",
  "H1", "H2", "H3", "H4",
  "I1", "I2", "I3", "I4", "I5",
  "RandomTrailers", "ContentPaddingAddition",
  "RekeyAfterTime", "RekeyTimeout", "RejectAfterTime", "KeepaliveTimeout",
  "MaxHandshakeAttempts", "DisableCookies",
];
/* Read, but with no setting of its own on the device. */
const NOT_USED = ["DNS", "MTU", "ListenPort", "AllowedIPs", "Table", "PreUp", "PostUp", "PreDown", "PostDown", "SaveConfig", "FwMark"];

/* What wg_awg holds at most (kvm_settings_table.c). */
export const AWG_MAX = 1500;

export type WgConfError =
  | "no-interface"
  | "no-peer"
  | "no-private-key"
  | "no-address"
  | "no-public-key"
  | "no-endpoint"
  | "ipv6-endpoint"
  | "too-long";

export interface WgConf {
  /** The settings to write, all at once. */
  settings: Record<string, string | number | boolean>;
  /** Lines that were read but have no setting here, by key. */
  notUsed: string[];
  /** Peers after the first, which the device cannot use. */
  extraPeers: number;
  /** The server speaks AmneziaWG. */
  amnezia: boolean;
}

export function parseWgConf(text: string): WgConf | { error: WgConfError } {
  const iface: Record<string, string> = {};
  const peers: Record<string, string>[] = [];
  const awg: string[] = [];
  const notUsed = new Set<string>();
  let section = "";
  let sawInterface = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const head = /^\[(\w+)\]$/.exec(line);
    if (head) {
      section = head[1].toLowerCase();
      if (section === "interface") sawInterface = true;
      if (section === "peer") peers.push({});
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    const lower = key.toLowerCase();
    const awgKey = AWG_KEYS.find((k) => k.toLowerCase() === lower);
    if (section === "interface") {
      if (awgKey) {
        if (value) awg.push(`${awgKey} = ${value}`);
      } else if (NOT_USED.some((k) => k.toLowerCase() === lower)) {
        notUsed.add(key);
      } else {
        iface[lower] = value;
      }
    } else if (section === "peer") {
      if (lower === "allowedips") notUsed.add("AllowedIPs");
      else peers[peers.length - 1][lower] = value;
    }
  }
  if (!sawInterface) return { error: "no-interface" };
  if (!peers.length) return { error: "no-peer" };
  const peer = peers[0];
  if (!iface.privatekey) return { error: "no-private-key" };
  if (!peer.publickey) return { error: "no-public-key" };
  if (!peer.endpoint) return { error: "no-endpoint" };
  /* The tunnel runs over IPv4. */
  if (peer.endpoint.startsWith("[")) return { error: "ipv6-endpoint" };

  /* Address: the IPv4 one of the list, with its prefix. */
  const address = (iface.address ?? "")
    .split(",")
    .map((a) => a.trim())
    .find((a) => /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(a));
  if (!address) return { error: "no-address" };

  const awgText = awg.join("\n");
  if (awgText.length > AWG_MAX) return { error: "too-long" };

  /* "25" or, from AmneziaWG 3, a range "25-35": its low end. */
  const keepalive = Number.parseInt(peer.persistentkeepalive ?? "0", 10);

  return {
    settings: {
      wg_enable: true,
      wg_address: address,
      wg_private_key: iface.privatekey,
      wg_peer_key: peer.publickey,
      wg_preshared: peer.presharedkey ?? "",
      wg_endpoint: peer.endpoint,
      wg_keepalive: Number.isFinite(keepalive) && keepalive >= 0 ? Math.min(keepalive, 65535) : 0,
      wg_awg: awgText,
      wg_awg_key: iface.headerprotectionkey ?? "",
    },
    notUsed: [...notUsed],
    extraPeers: peers.length - 1,
    amnezia: awg.length > 0 || Boolean(iface.headerprotectionkey),
  };
}
