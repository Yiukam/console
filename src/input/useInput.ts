/*
 * Turns browser events into HID reports for the target.
 *
 * Everything here is gated on `engaged`. A pointer that drifts over the video
 * pane is recoverable; keystrokes leaking into a remote machine are not, so
 * the keyboard is never captured without a deliberate click - in either
 * pointer mode.
 */

import { onScopeDispose, ref, watchEffect, type Ref } from "vue";

import {
  ABS_MAX,
  Control,
  type ConnectionState,
  type ControlState,
  type TargetState,
  type UpdateState,
  type UsbVideoState,
} from "./control";
import { isModifierCode, modifierMask, usageForCode } from "./keymap";
import { mediaUsage } from "./mediaKeys";
import { pictureRect } from "../video/picture";
import { createWheel } from "./wheel";

export interface InputOptions {
  engaged: Ref<boolean>;
  /** From the device's ptr_engage setting. */
  engageMode: Ref<"click" | "hover" | "anywhere">;
  /** From the device's mouse_mode setting. */
  pointerMode: Ref<"absolute" | "relative">;
  invertScroll: Ref<boolean>;
  /** Wheel speed, 1 as is. */
  scrollSpeed?: Ref<number>;
  /** Element showing the target's screen; pointer coordinates map onto it. */
  surface: Ref<HTMLElement | null>;
  /** How the picture is sized inside that element - only "stretch" enlarges it. */
  fit: Ref<"fit" | "stretch" | "actual">;
  /** When true, touch mode owns the surface and desktop pointer handling stands down. */
  touchActive?: Ref<boolean>;
  /**
   * The browser holds the keys for us (Keyboard Lock, full screen). Esc then
   * reaches the page even with the pointer locked.
   */
  escToTarget?: Ref<boolean>;
  /** Esc went down (sent to the target, the hold to give control back started) or up. */
  onEsc?(down: boolean): void;
  onDisengage(): void;
}

const MAX_KEYS = 6;
/** How long Esc is held to give control back. A tap goes to the target. */
export const ESC_HOLD_MS = 800;
/** Shortest gap between two pointer moves sent to the device. 8 ms is still
 *  twice the rate a 60 Hz pointermove gives; 4 loaded a device reached over
 *  Tailscale, where every packet is encrypted once more, until its sound
 *  stuttered. */
const MOVE_GAP_MS = 8;

export function useInput(opts: InputOptions) {
  const target = ref<TargetState>({ attached: false, busAlive: false, leds: 0, known: false });
  const connection = ref<ConnectionState>("connecting");
  /* Who holds the single control session. Assume it is ours until the device
     says otherwise, so a lone operator is never told to "take control". */
  const controlState = ref<ControlState>("you");
  /* What the device is doing to itself, as told to every console at once. */
  const updateState = ref<UpdateState | null>(null);
  const usbVideo = ref<UsbVideoState | null>(null);
  const held = new Set<number>();
  const lastPos = { x: 0, y: 0 };
  /* Mouse buttons currently pressed on the target, so a lost up can be undone. */
  let buttonsHeld = 0;

  const control = new Control({
    onTarget: (t) => (target.value = t),
    onConnection: (c) => {
      connection.value = c;
      /* A fresh connection means the device is back: whatever it was last heard
         saying about updating itself is over. Without this the restart notice
         outlived the restart and sat over the sign-in page for good. */
      if (c === "open") updateState.value = null;
      else usbVideo.value = null;
    },
    onControl: (s) => (controlState.value = s),
    onUsbVideo: (s) => (usbVideo.value = s),
    onUpdate: (u) => {
      updateState.value = u;
      /* A failure is news, not a state: say it, then let the page go back to
         being a console. A restart that never reports back clears itself too,
         so nothing can sit over the page for ever. */
      const after = u.phase === "failed" ? 8000 : 120000;
      window.setTimeout(() => {
        if (updateState.value === u) updateState.value = null;
      }, after);
    },
  });
  onScopeDispose(() => control.dispose());

  /*
   * Lift everything held on the target, now, on the caller's stack - not on a
   * later tick. The device is the machine the operator is sitting at, and a
   * button left pressed there is the difference between a working mouse and a
   * dead one. The device's release clears the mouse buttons at its own last
   * position, so this does not send a coordinate - doing so would teleport the
   * target cursor to wherever this page last thought it was, which at start-up
   * is the top-left corner.
   */
  function releaseEverything() {
    held.clear();
    buttonsHeld = 0;
    control.releaseAll();
  }

  /* A backstop: whenever control is not held, nothing should be. This runs
     asynchronously, so the deliberate release paths below do not wait for it. */
  watchEffect(() => {
    if (opts.engaged.value) return;
    releaseEverything();
  });

  function mapToTarget(e: { clientX: number; clientY: number }) {
    const el = opts.surface.value;
    if (!el) return null;
    /*
     * In "fit" and "stretch" the element fills the stage but the picture is
     * letterboxed inside it, so the element box is wider or taller than the
     * video. Mapping against the whole box would put the pointer into the
     * black bars - the cursor drifts on whichever axis is padded, which is
     * what #32 saw on a 4K screen. pictureRect finds the rectangle the video
     * actually occupies; in "actual" the two aspects match and it is a no-op.
     */
    const p = pictureRect(el, opts.fit.value);
    if (!p) return null;
    const { rect: r, width: shownW, height: shownH, padX, padY } = p;

    /* Coordinates are 0..32767, not pixels, so a resolution change on the
       target cannot shift the pointer mid-drag. */
    const x = ((e.clientX - r.left - padX) / shownW) * ABS_MAX;
    const y = ((e.clientY - r.top - padY) / shownH) * ABS_MAX;
    if (x < 0 || y < 0 || x > ABS_MAX || y > ABS_MAX) return null;
    return { x, y };
  }

  function buttonsOf(e: { buttons: number }) {
    let b = 0;
    if (e.buttons & 1) b |= 1;
    if (e.buttons & 2) b |= 2;
    if (e.buttons & 4) b |= 4;
    return b;
  }

  /* ---- pointer ---------------------------------------------------------- */

  /*
   * The handlers read the refs when they fire rather than closing over them.
   * Capturing the values instead means a press and its release can be judged
   * by different closures: clicking to take control sends the button down,
   * then the release is swallowed because the listener still believes control
   * was not held - and the target is left in a drag that never ends.
   */
  watchEffect((onCleanup) => {
    const el = opts.surface.value;
    if (!el) return;
    /* Touch mode drives the surface through useTouch; stay out of its way so a
       single touch is not read as both a gesture and a desktop pointer event. */
    if (opts.touchActive?.value) return;

    const relative = () => opts.pointerMode.value === "relative";
    const tracking = () =>
      opts.engaged.value || (opts.engageMode.value === "hover" && !relative());

    /*
     * Chrome hands out pointermove once per display frame, up to 16 ms after
     * the mouse moved. pointerrawupdate comes as the mouse reports, up to
     * 1000 times a second, so it is sent at most every MOVE_GAP_MS: the first
     * move after a pause goes at once, the last one of a burst after the gap.
     * Relative motion inside the gap is added up; for an absolute position
     * only the last one counts.
     */
    const raw = "onpointerrawupdate" in window;
    const moveEvent = raw ? "pointerrawupdate" : "pointermove";
    let lastSent = 0;
    let pending: PointerEvent | null = null;
    let pendDx = 0;
    let pendDy = 0;
    let timer = 0;
    const flush = () => {
      if (timer) window.clearTimeout(timer);
      timer = 0;
      const e = pending;
      pending = null;
      if (!e) return;
      lastSent = performance.now();
      onMove(e, pendDx, pendDy);
      pendDx = pendDy = 0;
    };
    const onRaw = (e: Event) => {
      const pe = e as PointerEvent;
      pending = pe;
      pendDx += pe.movementX || 0;
      pendDy += pe.movementY || 0;
      if (timer) return;
      const wait = lastSent + MOVE_GAP_MS - performance.now();
      if (!raw || wait <= 0) flush();
      else timer = window.setTimeout(flush, wait);
    };

    const onMove = (e: PointerEvent, dx: number, dy: number) => {
      if (!tracking()) return;
      /* Relative needs no position - and with the pointer locked there is
         none, the browser keeps it pinned where the lock began. */
      if (relative() && opts.engaged.value) {
        control.mouseRelative(buttonsOf(e), dx, dy);
        return;
      }
      const p = mapToTarget(e);
      if (!p) return;
      lastPos.x = p.x;
      lastPos.y = p.y;
      control.mouseAbsolute(buttonsOf(e), p.x, p.y);
    };

    /*
     * A button-down only goes out while engaged, but a button-up must go out
     * whenever one is outstanding - even after control has been handed back,
     * even if the up lands outside the pane. Losing an up leaves the button
     * pressed on the target, which is the machine the operator is sitting at.
     */
    const onButton = (e: PointerEvent) => {
      /* A held-back move carries the buttons as they were before this one;
         sent after it, it would undo the press or the release. */
      flush();
      const b = buttonsOf(e);
      if (!opts.engaged.value && !(buttonsHeld && b === 0)) return;
      buttonsHeld = b;
      e.preventDefault();
      /* A click in relative mode is a click where the target's cursor already
         is; an absolute report would first jump it to the browser's spot. */
      if (relative()) {
        control.mouseRelative(b, 0, 0);
        return;
      }
      const p = mapToTarget(e) ?? lastPos;
      control.mouseAbsolute(b, p.x, p.y);
    };

    /*
     * pointercancel fires instead of pointerup when the OS takes the pointer -
     * a gesture, a window drag, the compositor grabbing it. There is no up to
     * follow, so a button left down here stays down on the target.
     */
    const onCancel = () => {
      if (!buttonsHeld) return;
      buttonsHeld = 0;
      if (relative()) control.mouseRelative(0, 0, 0);
      else control.mouseAbsolute(0, lastPos.x, lastPos.y);
    };

    const wheel = createWheel();
    const onWheel = (e: WheelEvent) => {
      if (!tracking()) return;
      e.preventDefault();
      const clicks = wheel(e, opts.scrollSpeed?.value ?? 1) * (opts.invertScroll.value ? -1 : 1);
      if (clicks === 0) return;
      if (relative()) {
        control.mouseRelative(0, 0, 0, clicks);
        return;
      }
      const p = mapToTarget(e) ?? lastPos;
      control.mouseAbsolute(0, p.x, p.y, clicks);
    };

    const onContext = (e: Event) => e.preventDefault();

    /* A tab that is hidden mid-drag - switched away, minimised - may never see
       the up. Treat losing visibility as losing the pointer. */
    const onHidden = () => {
      if (document.visibilityState === "hidden") onCancel();
    };

    el.addEventListener(moveEvent, onRaw);
    el.addEventListener("pointerdown", onButton);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", onContext);
    /* Release can land outside the pane after a drag. */
    document.addEventListener("pointerup", onButton);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("visibilitychange", onHidden);

    onCleanup(() => {
      el.removeEventListener(moveEvent, onRaw);
      if (timer) window.clearTimeout(timer);
      timer = 0;
      pending = null;
      el.removeEventListener("pointerdown", onButton);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", onContext);
      document.removeEventListener("pointerup", onButton);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("visibilitychange", onHidden);
    });
  });

  /*
   * Pointer lock, in relative mode. The target accelerates the movements it is
   * sent and keeps its own cursor, so two cursors on the page never agree. With
   * the pointer locked the browser hides its own and sends movements only: the
   * one cursor left is the target's, in the picture. Esc ends the lock, and
   * losing the lock any other way hands control back too.
   */
  watchEffect((onCleanup) => {
    const el = opts.surface.value;
    if (!el || !opts.engaged.value || opts.pointerMode.value !== "relative") return;
    if (opts.touchActive?.value || !el.requestPointerLock) return;

    let locked = false;
    const onChange = () => {
      if (document.pointerLockElement === el) {
        locked = true;
      } else if (locked) {
        locked = false;
        releaseEverything();
        opts.onDisengage();
      }
    };
    document.addEventListener("pointerlockchange", onChange);
    /* Chrome returns a promise, and refuses it without a recent click.
       unadjustedMovement asks for the mouse's own counts, without this
       computer's pointer acceleration: the target applies its own, and two
       curves on top of each other make the pointer overshoot. Where it is not
       offered the lock is asked for again without it. */
    const lock = (opt?: { unadjustedMovement: boolean }) =>
      (el.requestPointerLock as (o?: object) => Promise<void> | undefined).call(el, opt);
    try {
      lock({ unadjustedMovement: true })?.catch?.((err: unknown) => {
        if (err instanceof DOMException && err.name === "NotSupportedError") {
          lock()?.catch?.(() => {
            /* refused: relative still works, with the browser's cursor shown */
          });
        }
      });
    } catch {
      /* not allowed here; the same */
    }

    onCleanup(() => {
      document.removeEventListener("pointerlockchange", onChange);
      if (document.pointerLockElement === el) document.exitPointerLock();
    });
  });

  /* ---- keyboard --------------------------------------------------------- */

  watchEffect((onCleanup) => {
    if (!opts.engaged.value) return;

    const send = (e: KeyboardEvent) =>
      control.keyboard(modifierMask(e), [...held].slice(0, MAX_KEYS));

    let escTimer = 0;
    const giveBack = () => {
      clearTimeout(escTimer);
      escTimer = 0;
      /* Release synchronously, before disengaging - not through the async
         watchEffect, which could fire after the channel has moved on. */
      releaseEverything();
      opts.onDisengage();
    };

    const onDown = (e: KeyboardEvent) => {
      /*
       * Esc is a key people press all the time in vim, a shell or a BIOS, so a
       * tap goes to the target and holding it gives control back. The tap is
       * sent as a press and a release at once: a key held to leave must not
       * auto-repeat on the target. With the pointer locked (relative mode) and
       * no Keyboard Lock, the browser ends the lock on Esc by itself, and that
       * gives control back (pointerlockchange above): nothing is sent then.
       */
      if (e.key === "Escape") {
        e.preventDefault();
        if (e.repeat) return;
        if (document.pointerLockElement && !opts.escToTarget?.value) {
          giveBack();
          return;
        }
        const esc = usageForCode("Escape");
        if (esc) {
          control.keyboard(modifierMask(e), [esc, ...held].slice(0, MAX_KEYS));
          send(e);
        }
        clearTimeout(escTimer);
        escTimer = window.setTimeout(giveBack, ESC_HOLD_MS);
        opts.onEsc?.(true);
        return;
      }
      e.preventDefault();
      /* Volume and the player's keys, when the operator's OS lets them through. */
      const media = mediaUsage(e);
      if (media) {
        if (!e.repeat) control.consumer(media);
        return;
      }
      if (!isModifierCode(e.code)) {
        const usage = usageForCode(e.code);
        if (usage) held.add(usage);
      }
      send(e);
    };

    const onUp = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key === "Escape") {
        /* Let go before the hold time: it was a tap, already sent. */
        clearTimeout(escTimer);
        escTimer = 0;
        opts.onEsc?.(false);
        return;
      }
      if (mediaUsage(e)) {
        control.consumer(0);
        return;
      }
      const usage = usageForCode(e.code);
      if (usage) held.delete(usage);
      /* macOS sends no keyup for a key pressed while Cmd is down (Cmd+C, Cmd+Tab),
         so letting go of Cmd lets go of those too, or the target repeats them. */
      if (e.code === "MetaLeft" || e.code === "MetaRight") held.clear();
      send(e);
    };

    /* Losing focus while a key is down would strand it on the target. */
    const onBlur = () => {
      releaseEverything();
      opts.onDisengage();
    };

    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", onBlur);

    onCleanup(() => {
      clearTimeout(escTimer);
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", onBlur);
    });
  });

  /**
   * Taking control positions the pointer but sends no button.
   *
   * The engage prompt is a button that is removed from the page the instant
   * control is taken, and the pointerup that would release a press sent here
   * goes with it - leaving the button held down on the target, which is the
   * machine the operator is sitting at. So the engaging click only moves the
   * pointer to where it landed; the first real click, once engaged, does the
   * clicking. One extra click to take control is a small price against a
   * pointer button stuck down on someone's desktop.
   */
  function engageFromPointer(e: PointerEvent) {
    const p = mapToTarget(e);
    if (!p) return;
    lastPos.x = p.x;
    lastPos.y = p.y;
    /* In relative or touch mode there is no absolute anchor worth seeding:
       sending one warps the cursor to that mapped point - and with a multi-
       monitor target an absolute coordinate spans the whole desktop, so the
       engaging tap jumps the pointer to the middle of all the screens. Just
       take control; relative deltas move the cursor from wherever it sits. */
    if (opts.pointerMode.value === "relative" || opts.touchActive?.value) return;
    control.mouseAbsolute(0, p.x, p.y);
  }

  return { target, connection, controlState, updateState, usbVideo, control, engageFromPointer, mapToTarget };
}
