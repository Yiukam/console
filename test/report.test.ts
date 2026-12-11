import { test } from "node:test";
import assert from "node:assert/strict";

import { askFrom, boardUrl, facts, issueUrl, privateValues, redact, reportFile, trouble, URL_MAX } from "../src/state/report.ts";

test("the log loses addresses and names, and keeps what explains a fault", () => {
  const log = [
    '\x1b[0;32mI (3027) eh_wifi: set_config iface=STA ssid="My Home" (7 bytes)\x1b[0m',
    'I (3917) wifi: WiFi joining "My Home"',
    "I (14997) net6: IPv6 link-local address FE80::3A44:BEFF:FE1E:4778",
    "I (15277) esp_netif_handlers: sta ip: 192.168.1.41, mask: 255.255.255.0, gw: 192.168.1.1",
    "I (15287) wifi: WiFi got IP: 192.168.1.41 - open https://192.168.1.41/ or https://attic.local/",
    "I (16000) auth: logged in as 'margaret' from 192.168.1.7",
    "I (16001) auth: signed in me@example.com from laptop (100.101.5.6) over Tailscale",
    "W (16002) auth: failed login as 'margaret' (1 in a row)",
    "I (16003) eth: MAC 30:ae:a4:1b:9c:07, peer 8.8.4.4",
    "W (16004) url: cannot open https://nas.example.org/iso/debian.iso?key=abc",
    "W (16005) fw_install: installing v0.98.0 from https://fw.espkvm.io/firmware/funcev/x.bin",
    "I (16006) wifi: WiFi hotspot \"ESP-KVM-1234\" up (open) - connect and open http://192.168.4.1/",
    "I (16007) eh_init_evt: esp-hosted fw versions: host=3.0.10 coprocessor=2.12.3",
    "I (16007) web: serving on https://, port 80 redirects, open https://[2001:db8::1]/",
    "I (16008) clock: 12:34:56 set, tail.foo-bar.ts.net",
  ].join("\n");
  const r = redact(log);
  for (const s of ["My Home", "4778", "192.168.1.", "attic", "margaret", "me@", "laptop", "100.101", "30:ae", "8.8.4.4", "nas.example", "debian", "key=abc", "ESP-KVM-1234", "foo-bar", "\x1b"])
    assert.ok(!r.includes(s), `${s} is still there:\n${r}`);
  for (const s of ["255.255.255.0", "192.168.4.1", "fw.espkvm.io/firmware/funcev", "3.0.10", "2.12.3", "https://, port 80", "https://[<ipv6-2>]/", "12:34:56", "(1 in a row)"])
    assert.ok(r.includes(s), `${s} is gone:\n${r}`);
  /* The same address is the same label, another one is not. */
  assert.equal(r.match(/<lan-ip-1>/g)?.length, 3);
  assert.match(r, /gw: <lan-ip-2>/);
  assert.match(r, /<tailnet-ip-1>/);
});

test("the operator's own names from the settings go too, the log's words stay", () => {
  const known = privateValues({ net_hostname: "attic-box", sec_user: "admin", mqtt_host: "broker7", wifi_ssid: "abc", upd_url: "https://fw.espkvm.io/x", mqtt_port: 1883 });
  assert.deepEqual(known, ["attic-box", "broker7"]);
  assert.equal(redact("I (1) mqtt: to broker7 as Attic-Box, espkvm: ready", known), "I (1) mqtt: to <private> as <private>, espkvm: ready");
});

test("only warnings and errors, the newest that fit", () => {
  const log = "I (1) a: x\nW (2) b: old\nE (3) c: newer\nI (4) d: y\nE (5) e: newest";
  assert.equal(trouble(log, 1000), "W (2) b: old\nE (3) c: newer\nE (5) e: newest");
  assert.equal(trouble(log, 20), "E (5) e: newest");
});

const system = {
  boardId: "p4-nano-rev3", version: "v.0.99.0", chipRev: 301, partition: "ota_0", uptimeSeconds: 7300, heapFree: 204800, psramFree: 16777216, tempC: 41.26,
  installId: "0123456789abcdef0123456789abcdef",
  net: { up: true, mbps: 100, active: "ethernet", ip4: "192.168.1.42", mac: "30:AE:A4:1B:9C:07", hostname: "attic", ssid: "My Home" },
} as never;
const status = { signal: true, width: 1920, height: 1080, interlaced: false, inputHz: 60, fps: 3, skippedFps: 0, kbps: 4100, encodeUs: 21000, encoderBusyPct: 60, modeChanges: 1, sysStatus: 0x9f, viewers: 1, codec: "h264" } as never;
const input = { system, status, caps: {}, history: [{ t: 0, fps: 24.8, kbps: 1, busyPct: 1 }], shownFps: 3, via: "WebRTC", inputMs: 4, latency: null, log: "I (9) bridge: TC358743 found", browser: "Test" };

test("the facts name the board and its best rate, and nothing private", () => {
  const f = facts(input);
  assert.match(f, /^Board: p4-nano-rev3$/m);
  assert.match(f, /^Chip revision: v3\.1$/m);
  assert.match(f, /^Capture chip: TC358743$/m);
  assert.match(f, /24\.8 at best in the last minute/);
  for (const s of ["192.168", "30:AE", "attic", "My Home", "0123456789abcdef"]) assert.ok(!f.includes(s));
});

test("the issue's address fills the form in and stays short", () => {
  const log = Array.from({ length: 400 }, (_, i) => `E (${i}) video: something went wrong with a frame, number ${i}`).join("\n");
  const url = issueUrl("No picture", facts(input), system, log);
  assert.ok(url.length <= URL_MAX, String(url.length));
  const q = new URL(url).searchParams;
  assert.equal(q.get("template"), "bug.yml");
  assert.equal(q.get("board"), "p4-nano-rev3");
  assert.equal(q.get("revision"), "v3.1");
  assert.equal(q.get("what"), "No picture");
  assert.match(q.get("log") ?? "", /number 399$/);
  /* Many words in any script are cut, not refused. */
  const long = issueUrl("\u{1F4A5}щ ".repeat(2000), facts(input), system, log);
  assert.ok(long.length <= URL_MAX && long.length > URL_MAX - 100, String(long.length));
  assert.match(new URL(long).searchParams.get("what") ?? "", /the rest is in the file/);
});

test("a board report goes to Discussions", () => {
  const u = new URL(boardUrl("All good", facts(input), "p4-nano-rev3"));
  assert.equal(u.searchParams.get("category"), "hardware");
  assert.equal(u.searchParams.get("title"), "Tried it: p4-nano-rev3");
  assert.match(u.searchParams.get("body") ?? "", /^All good\n\n```text\nBoard: /);
});

test("the manifest asks only about its own board", () => {
  assert.equal(askFrom("untested", "viewe-p4-pi", "viewe-p4-pi"), "untested");
  assert.equal(askFrom("fps", "p4-eth", "funcev"), null);
  assert.equal(askFrom("anything", "funcev", "funcev"), null);
  assert.equal(askFrom(undefined, undefined, undefined), null);
});

test("the file has the words, the facts and the log", () => {
  assert.equal(reportFile(" hi ", "Board: x", "I (1) a\n"), "hi\n\nBoard: x\n\n--- device log ---\nI (1) a\n");
});
