import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { bit, fitsWith, fnsFromValues, heldNow, heldPoller, HELD_POLL_MS, inEndpoints, LOAD_DEADLINE_MS, netBlocker, netConflict, weigh, type UsbPort } from "../src/state/usb.ts";

/* The demo's weights, printed from usb_budget.c on a host. */
const port = JSON.parse(
  readFileSync(new URL("../src/demo/fixtures/usb.json", import.meta.url), "utf8"),
) as UsbPort;
/* One mouse: the absolute one, unless mouse_mode is relative. */
const HID = bit("keyboard") | bit("pointer");

test("settings map to functions as the firmware maps them", () => {
  assert.equal(fnsFromValues({}), HID);
  assert.equal(fnsFromValues({ usb_pad: 3, msc_enable: true, usb_serial: 2 }), HID | bit("pad") | bit("msc") | bit("serial"));
  /* pad only, and the old BIOS keyboard, stand alone */
  for (const pad of [2, 4, 5]) assert.equal(fnsFromValues({ usb_pad: pad, msc_enable: 1 }), bit("pad"));
  assert.equal(fnsFromValues({ usb_legacy: 1, msc_enable: 1, aud_usb: 1 }), bit("keyboard"));
  assert.equal(fnsFromValues({}, true), HID | bit("video"));
  /* relative mode: the relative mouse in place of the absolute one */
  assert.equal(fnsFromValues({ mouse_mode: 1 }), bit("keyboard") | bit("relMouse"));
});

test("the fixture covers every set", () => {
  assert.equal(port.sets.length, 1 << port.functions.length);
  assert.equal(port.eps.length, port.functions.length);
  /* endpoints in a set are the sum of its functions' */
  for (let m = 0; m < port.sets.length; m++) assert.equal(port.sets[m][0], inEndpoints(port, m));
});

test("gamepad, virtual media and serial fit, and screen sharing takes the last endpoint", () => {
  const all = { usb_pad: 3, msc_enable: 1, usb_serial: 1 };
  const w = weigh(port, fnsFromValues(all));
  assert.equal(w.inUsed, 6);
  assert.ok(w.fits);
  assert.ok(weigh(port, fnsFromValues(all, true)).fits);
  assert.ok(!fitsWith(port, all, "usb_net", 1));
  /* the serial port goes in next to the pad and media, and back out */
  assert.ok(fitsWith(port, { usb_pad: 3, msc_enable: 1 }, "usb_serial", 1));
  assert.ok(fitsWith(port, all, "usb_serial", 0));
});

test("the USB network counts in the set, as the firmware counts it", () => {
  assert.equal(fnsFromValues({ usb_net: 1 }), HID | bit("net"));
  /* pad only and the old BIOS keyboard leave it out, as they leave out the rest */
  assert.equal(fnsFromValues({ usb_pad: 2, usb_net: 1 }), bit("pad"));
  assert.equal(fnsFromValues({ usb_legacy: 1, usb_net: 1 }), bit("keyboard"));
  /* virtual media and the network take five; the serial port's two more fit */
  const media_net = { msc_enable: 1, usb_net: 1 };
  assert.equal(weigh(port, fnsFromValues(media_net)).inUsed, 5);
  assert.ok(fitsWith(port, media_net, "usb_serial", 1));
  assert.ok(fitsWith(port, { msc_enable: 1, usb_serial: 1 }, "usb_net", 1));
  /* and the same in relative mode: either mouse costs one */
  assert.ok(fitsWith(port, { ...media_net, mouse_mode: 1 }, "usb_serial", 1));
  /* but a gamepad as well is one too many */
  assert.ok(!fitsWith(port, { ...media_net, usb_serial: 1 }, "usb_pad", 3));
});

test("the USB network refuses what leaves it out, as the firmware refuses it", () => {
  const on = { usb_net: 1 };
  /* the old BIOS keyboard and the pad-only gamepads, with the network on */
  assert.ok(netConflict(on, "usb_legacy", 1));
  for (const pad of [2, 4, 5]) assert.ok(netConflict(on, "usb_pad", pad), `pad ${pad}`);
  /* the gamepads that sit beside the keyboard and mouse */
  for (const pad of [0, 1, 3]) assert.ok(!netConflict(on, "usb_pad", pad), `pad ${pad}`);
  /* the network itself, next to either */
  assert.ok(netConflict({ usb_legacy: 1 }, "usb_net", 1));
  assert.ok(netConflict({ usb_pad: 4 }, "usb_net", true));
  assert.ok(!netConflict({ usb_pad: 3 }, "usb_net", 1));
  /* with the network off, or turned off, nothing is in the way */
  assert.ok(!netConflict({}, "usb_legacy", 1));
  assert.ok(!netConflict({ usb_net: 1, usb_legacy: 1 }, "usb_net", 0));
  assert.ok(!netConflict({ usb_net: 1, usb_pad: 2 }, "usb_net", false));
});

test("while turning the USB network off is on trial, it counts as on", () => {
  /* the setting says off, the device holds it on */
  assert.ok(!netConflict({}, "usb_legacy", 1));
  assert.ok(netConflict({}, "usb_legacy", 1, true));
  assert.ok(netConflict({}, "usb_pad", 4, true));
  assert.ok(!netConflict({}, "usb_pad", 3, true));
  /* nothing that leaves it out, nothing in the way */
  assert.ok(!netConflict({ usb_pad: 1 }, "msc_enable", 1, true));
});

/* A load the test answers by hand, and timers it fires by hand. */
function pollerRig() {
  const loads: { resolve: (p: UsbPort) => void; reject: (e: Error) => void; signal: AbortSignal }[] = [];
  const pending = new Map<number, () => void>();
  const delays = new Map<number, number>();
  let next = 1;
  const shown: { port: UsbPort | null; error: string }[] = [];
  const poller = heldPoller(
    (signal) => new Promise<UsbPort>((resolve, reject) => loads.push({ resolve, reject, signal })),
    (p, error) => shown.push({ port: p, error }),
    {
      set: (fn, ms) => {
        assert.ok(ms === HELD_POLL_MS || ms === LOAD_DEADLINE_MS, `${ms}`);
        pending.set(next, fn);
        delays.set(next, ms);
        return next++;
      },
      clear: (id) => void pending.delete(id),
    },
  );
  const settle = () => new Promise<void>((r) => setImmediate(r));
  /* Time passes by @p ms: every timer due by then fires. */
  const pass = (ms: number) => {
    for (const [id, fn] of [...pending]) {
      if ((delays.get(id) ?? Infinity) <= ms) {
        pending.delete(id);
        fn();
      }
    }
  };
  return { poller, loads, pending, shown, settle, pass };
}
const held = (netHeld: boolean): UsbPort => ({ ...port, netHeld });

test("a saved profile with no room for the USB network blocks only turning it on", () => {
  const blocked: UsbPort = { ...port, netBlockedBy: "Console" };
  assert.equal(netBlocker(blocked, "usb_net", 1), "Console");
  assert.equal(netBlocker(blocked, "usb_net", true), "Console");
  assert.equal(netBlocker(blocked, "usb_net", 0), "");
  assert.equal(netBlocker(blocked, "usb_legacy", 1), "");
  assert.equal(netBlocker({ ...port, netBlockedBy: "" }, "usb_net", 1), "");
  // Older firmware sends no blocker, and before the first load there is no port.
  assert.equal(netBlocker(port, "usb_net", 1), "");
  assert.equal(netBlocker(null, "usb_net", 1), "");
});

test("the USB table looks again while the network is held, and stops when it is not", async () => {
  const r = pollerRig();
  void r.poller.refresh();
  r.loads[0].resolve(held(true));
  await r.settle();
  assert.equal(r.pending.size, 1);
  [...r.pending.values()][0]();
  r.pending.clear();
  assert.equal(r.loads.length, 2);
  r.loads[1].resolve(held(false));
  await r.settle();
  assert.equal(r.pending.size, 0);
  assert.equal(r.shown.at(-1)?.port?.netHeld, false);
});

test("a failed load keeps the last port and goes on looking", async () => {
  const r = pollerRig();
  void r.poller.refresh();
  r.loads[0].resolve(held(true));
  await r.settle();
  void r.poller.refresh();
  r.loads[1].reject(new Error("offline"));
  await r.settle();
  assert.deepEqual(r.shown.at(-1), { port: held(true), error: "offline" });
  assert.equal(r.pending.size, 1);
});

test("a failed load tries again even when the last port was not held", async () => {
  /* the network was just turned off, so the last port predates the hold */
  const r = pollerRig();
  void r.poller.refresh();
  r.loads[0].resolve(held(false));
  await r.settle();
  assert.equal(r.pending.size, 0);
  void r.poller.refresh();
  r.loads[1].reject(new Error("offline"));
  await r.settle();
  assert.equal(r.pending.size, 1);
  [...r.pending.values()][0]();
  r.pending.clear();
  r.loads[2].resolve(held(true));
  await r.settle();
  assert.equal(r.shown.at(-1)?.port?.netHeld, true);
  assert.equal(r.pending.size, 1);
});

test("a load with no answer fails, and the next one picks up a cleared hold", async () => {
  const r = pollerRig();
  void r.poller.refresh();
  r.loads[0].resolve(held(true));
  await r.settle();
  const fire = () => {
    const [id, fn] = [...r.pending.entries()][0];
    r.pending.delete(id);
    fn();
  };
  fire(); /* the next look */
  assert.equal(r.loads.length, 2); /* and it never answers */
  assert.equal(r.pending.size, 1);
  assert.ok(!r.loads[1].signal.aborted);
  fire(); /* its watchdog */
  await r.settle();
  assert.ok(r.loads[1].signal.aborted); /* the request does not stay open */
  assert.deepEqual(r.shown.at(-1), { port: held(true), error: "no answer" });
  assert.equal(r.pending.size, 1);
  fire();
  r.loads[2].resolve(held(false));
  await r.settle();
  assert.deepEqual(r.shown.at(-1), { port: held(false), error: "" });
  assert.equal(r.pending.size, 0);
  r.loads[1].resolve(held(true)); /* a late answer changes nothing */
  await r.settle();
  assert.equal(r.shown.at(-1)?.port?.netHeld, false);
  assert.equal(r.pending.size, 0);
});

test("the USB table looks again while a profile blocks the network, and stops once it does not", async () => {
  /* another console can fix the profile; nothing else says when */
  const r = pollerRig();
  void r.poller.refresh();
  r.loads[0].resolve({ ...held(false), netBlockedBy: "Console" });
  await r.settle();
  assert.equal(r.pending.size, 1);
  const [id, fn] = [...r.pending.entries()][0];
  r.pending.delete(id);
  fn();
  r.loads[1].resolve({ ...held(false), netBlockedBy: "" });
  await r.settle();
  assert.equal(r.shown.at(-1)?.port?.netBlockedBy, "");
  assert.equal(r.pending.size, 0);
});

test("a load still in flight when the table closes schedules nothing", async () => {
  const r = pollerRig();
  void r.poller.refresh();
  r.poller.stop();
  assert.ok(r.loads[0].signal.aborted);
  r.loads[0].resolve(held(true));
  await r.settle();
  assert.equal(r.pending.size, 0);
  assert.equal(r.shown.length, 0);
  void r.poller.refresh(); /* a watcher firing after close loads nothing */
  assert.equal(r.loads.length, 1);
});

test("overlapping loads leave one poller, from the newest", async () => {
  const r = pollerRig();
  void r.poller.refresh();
  void r.poller.refresh();
  assert.ok(r.loads[0].signal.aborted); /* the newer load replaces it */
  assert.ok(!r.loads[1].signal.aborted);
  r.loads[1].resolve(held(true));
  r.loads[0].resolve(held(true));
  await r.settle();
  assert.equal(r.pending.size, 1);
  assert.equal(r.shown.length, 1);
});

test("a slow device still fills the table", async () => {
  /* an answer after the poll interval but within the deadline is taken */
  const r = pollerRig();
  void r.poller.refresh();
  r.pass(HELD_POLL_MS + 500);
  assert.ok(!r.loads[0].signal.aborted);
  r.loads[0].resolve(held(false));
  await r.settle();
  assert.deepEqual(r.shown.at(-1), { port: held(false), error: "" });
});

test("a save that turns the USB network off counts as a hold until a newer port says", () => {
  /* the port was asked for with the network on; the save turned it off since */
  assert.equal(heldNow(held(false), 1, { usb_net: 0 }), true);
  assert.equal(heldNow(held(false), true, {}), true);
  /* a port asked for after the save decides */
  assert.equal(heldNow(held(false), 0, { usb_net: 0 }), false);
  assert.equal(heldNow(held(true), 0, { usb_net: 0 }), true);
  /* still on, or never on: nothing to hold */
  assert.equal(heldNow(held(false), 1, { usb_net: 1 }), false);
  assert.equal(heldNow(held(false), 0, {}), false);
  /* before any port, and on firmware without the setting */
  assert.equal(heldNow(null, null, { usb_net: 0 }), false);
  assert.equal(heldNow(port, 0, {}), false);
});
