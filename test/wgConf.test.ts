import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWgConf } from "../src/state/wgConf.ts";

/* Shaped like what the Amnezia app exports for an AmneziaWG 3.1 server; the
   keys are made up. */
const AMNEZIA = `[Interface]
Address = 10.8.1.2/32
DNS = 1.1.1.1, 1.0.0.1
PrivateKey = cHJpdmF0ZXByaXZhdGVwcml2YXRlcHJpdmF0ZXByaXY=
Jc = 5
Jmin = 10
Jmax = 50
S1 = 12
S2 = 12
S3 = 12
S4 = 12
H1 = 1
H2 = 2
H3 = 3
H4 = 4
I1 = <r 2><b 0x8580000100010000>
I2 =
I3 =
I4 =
I5 =
HeaderProtectionKey = aHBrZXlocGtleWhwa2V5aHBrZXlocGtleWhwa2V5aHA=
RekeyAfterTime = 100-120
RandomTrailers = on
DisableCookies = on

[Peer]
PublicKey = cHVibGljcHVibGljcHVibGljcHVibGljcHVibGljcHU=
PresharedKey = cHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHM=
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = 203.0.113.7:55424
PersistentKeepalive = 25-35
`;

test("an AmneziaWG 3.1 .conf from the Amnezia app", () => {
  const r = parseWgConf(AMNEZIA);
  assert.ok(!("error" in r));
  assert.equal(r.amnezia, true);
  assert.equal(r.settings.wg_address, "10.8.1.2/32");
  assert.equal(r.settings.wg_endpoint, "203.0.113.7:55424");
  assert.equal(r.settings.wg_keepalive, 25);
  assert.equal(r.settings.wg_preshared, "cHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHM=");
  assert.equal(r.settings.wg_awg_key, "aHBrZXlocGtleWhwa2V5aHBrZXlocGtleWhwa2V5aHA=");
  const awg = String(r.settings.wg_awg).split("\n");
  assert.ok(awg.includes("Jc = 5"));
  assert.ok(awg.includes("I1 = <r 2><b 0x8580000100010000>"));
  assert.ok(awg.includes("RandomTrailers = on"));
  assert.ok(!awg.some((l) => l.startsWith("I2"))); /* empty ones left out */
  assert.ok(!awg.some((l) => l.startsWith("HeaderProtectionKey"))); /* kept apart: a secret */
  assert.deepEqual(r.notUsed.sort(), ["AllowedIPs", "DNS"]);
  assert.equal(r.extraPeers, 0);
});

test("a plain WireGuard .conf clears what AmneziaWG left", () => {
  const r = parseWgConf(`[Interface]
PrivateKey = a
Address = fd00::2/64, 10.9.0.2/24
[Peer]
PublicKey = b
Endpoint = vpn.example.com:51820
`);
  assert.ok(!("error" in r));
  assert.equal(r.amnezia, false);
  assert.equal(r.settings.wg_address, "10.9.0.2/24");
  assert.equal(r.settings.wg_awg, "");
  assert.equal(r.settings.wg_awg_key, "");
  assert.equal(r.settings.wg_preshared, "");
  assert.equal(r.settings.wg_keepalive, 0);
});

test("what it cannot take", () => {
  const err = (s: string) => {
    const r = parseWgConf(s);
    return "error" in r ? r.error : null;
  };
  assert.equal(err("[Peer]\nPublicKey = b"), "no-interface");
  assert.equal(err("[Interface]\nPrivateKey = a\nAddress = 10.0.0.2"), "no-peer");
  assert.equal(err("[Interface]\nAddress = 10.0.0.2\n[Peer]\nPublicKey = b\nEndpoint = h:1"), "no-private-key");
  assert.equal(err("[Interface]\nPrivateKey = a\nAddress = fd00::2/64\n[Peer]\nPublicKey = b\nEndpoint = h:1"), "no-address");
  assert.equal(err("[Interface]\nPrivateKey = a\nAddress = 10.0.0.2\n[Peer]\nPublicKey = b\nEndpoint = [2001:db8::1]:51820"), "ipv6-endpoint");
  assert.equal(err(`[Interface]\nPrivateKey = a\nAddress = 10.0.0.2\nI1 = <b 0x${"ab".repeat(800)}>\n[Peer]\nPublicKey = b\nEndpoint = h:1`), "too-long");
});

test("a second peer is counted, not used", () => {
  const r = parseWgConf("[Interface]\nPrivateKey = a\nAddress = 10.0.0.2\n[Peer]\nPublicKey = b\nEndpoint = h:1\n[Peer]\nPublicKey = c\nEndpoint = i:2");
  assert.ok(!("error" in r));
  assert.equal(r.extraPeers, 1);
  assert.equal(r.settings.wg_peer_key, "b");
});
