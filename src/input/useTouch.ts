/*
 * Touch control: turns finger gestures on the screen into relative-mouse HID
 * reports, so a phone or tablet drives the target like a laptop trackpad
 * instead of fighting the desktop pointer mapping.
 *
 * Gestures:
 *   one finger drag        move the pointer (relative)
 *   one finger tap         left click
 *   two finger tap         right click
 *   three finger tap       middle click (paste on Linux, open a link in a new tab)
 *   two finger drag        scroll, or move the picture when zoomed in
 *   two finger pinch       zoom the picture
 *   long press then drag   hold left button and drag (select, drag-and-drop)
 *   three finger swipe up  open the on-screen keyboard
 *
 * In direct mode a finger is the pointer itself, on an absolute mouse: a tap
 * clicks where it lands, a drag moves the pointer under the finger, and a
 * finger held still brings up a loupe over it; lifting it then clicks at the
 * loupe's cross. Two and three fingers work as in the trackpad mode.
 *
 * With the stick on, a one-finger drag is a stick instead: its centre is where
 * the finger landed, and the pointer keeps moving while the finger is held off
 * it, faster the further away. Taps, long press and two fingers stay the same.
 * The stick also takes a mouse: press, drag off and hold; a click is a click
 * and the right button a right click.
 *
 * It uses Touch events rather than Pointer events so multi-finger gestures are
 * unambiguous, and it owns the surface only while active - useInput's desktop
 * pointer handling stands down (see its touchActive option) so the two never
 * both act on one touch.
 */

import { hapticTravel, hapticTravelReset } from "../ui/haptic";
import { onScopeDispose, ref, watchEffect, type Ref } from "vue";

import { intrinsicSize, letterbox, type FitMode } from "../video/picture";
import type { Control } from "./control";
import { StickMouse } from "./padMouse";

/** The picture's zoom: scale, and how far its centre is moved, in CSS pixels. */
export interface Zoom {
  z: number;
  x: number;
  y: number;
}

export const NO_ZOOM: Zoom = { z: 1, x: 0, y: 0 };

export interface TouchOptions {
  surface: Ref<HTMLElement | null>;
  control: Control;
  active: Ref<boolean>;
  invertScroll: Ref<boolean>;
  /** Scroll speed, 1 as is. */
  scrollSpeed?: Ref<number>;
  /** Pointer travel per finger travel; higher moves the cursor faster. */
  sensitivity: Ref<number>;
  zoom: Ref<Zoom>;
  fit: Ref<FitMode>;
  /** One-finger drags work as a stick (see above). */
  stick: Ref<boolean>;
  /** The stick's speed, 1 = 100%. */
  stickSpeed: Ref<number>;
  /** Direct mode (see above); off is the trackpad. */
  direct?: Ref<boolean>;
  /** A client point to the target's absolute 0..32767, or null off the picture. */
  mapAbs?: (p: { clientX: number; clientY: number }) => { x: number; y: number } | null;
  /** Three fingers swiped up. */
  onThreeUp?: () => void;
}

/** The stick under the finger: centre in client px, thumb as -1..1 tilt. */
export interface StickAt {
  x: number;
  y: number;
  tx: number;
  ty: number;
}

const TAP_MS = 250; /* a touch shorter than this, with little movement, is a tap */
const TAP_MOVE_PX = 12; /* travel beyond this makes it a drag, not a tap */
const LONG_PRESS_MS = 500; /* hold this long without moving to begin a drag */
const SCROLL_PX_PER_CLICK = 36; /* two-finger travel per wheel click */
/* Pointer acceleration: the faster the finger travels between two moves, the
   more each pixel is worth. A small phone screen otherwise can't cross a large
   desktop without endless swiping, while a slow drag must still stay precise.
   ACCEL_PER_PX raises the gain with finger speed; ACCEL_MAX caps it so a flick
   never launches the pointer across the screen. */
const ACCEL_PER_PX = 0.06;
const ACCEL_MAX = 3.5;
/* Two fingers: a change in their distance beyond this is a pinch; moving
   together beyond TAP_MOVE_PX is a scroll, or a pan when zoomed in. */
const PINCH_PX = 24;
const ZOOM_MAX = 8;
const STICK_RADIUS_PX = 60; /* finger travel for full tilt */
const THREE_UP_PX = 60; /* three fingers travelling up this far open the keyboard */

type TwoFingers = "undecided" | "pinch" | "pan" | "scroll";

function mid(e: TouchEvent) {
  const [a, b] = [e.touches[0], e.touches[1]];
  return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
}

function avgX(e: TouchEvent) {
  let x = 0;
  for (let i = 0; i < e.touches.length; i++) x += e.touches[i].clientX;
  return x / e.touches.length;
}

function avgY(e: TouchEvent) {
  let y = 0;
  for (let i = 0; i < e.touches.length; i++) y += e.touches[i].clientY;
  return y / e.touches.length;
}

function spread(e: TouchEvent) {
  const [a, b] = [e.touches[0], e.touches[1]];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

export function useTouch(opts: TouchOptions) {
  /** The loupe in direct mode: where the finger is, in client px; null when hidden. */
  const loupe = ref<{ x: number; y: number } | null>(null);
  /* Direct mode: the last absolute point the pointer was put at. */
  let absAt: { x: number; y: number } | null = null;
  /* Three fingers: where they started (average y), and whether the swipe fired. */
  let three0 = 0;
  let three0x = 0;
  let threeDone = false;
  let startT = 0;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let moved = false;
  let maxFingers = 0;
  let button = 0; /* left button currently held by a drag */
  let scrollAccum = 0;
  /* Sub-pixel remainder carried between moves. Rounding each delta on its own
     threw away everything below half a unit, so slow, careful drags produced no
     motion at all - the pointer felt stuck and jumpy. Accumulating the fraction
     makes every bit of finger travel count. */
  let accX = 0;
  let accY = 0;
  let longPress: ReturnType<typeof setTimeout> | null = null;
  /* The two-finger gesture, from where it began. */
  let two: TwoFingers = "undecided";
  let spread0 = 0;
  let mid0 = { x: 0, y: 0 };
  let zoom0 = NO_ZOOM;
  let origin = { x: 0, y: 0 }; /* the picture's centre at zoom 1, client px */
  /* The stick, while a finger holds it. */
  const stickAt = ref<StickAt | null>(null);
  const stickMouse = new StickMouse();
  let stickRaf = 0;
  let stickLast = 0;

  function stickFrame(now: number) {
    stickRaf = requestAnimationFrame(stickFrame);
    const s = stickAt.value;
    if (!s) return;
    const ms = stickLast ? now - stickLast : 0;
    stickLast = now;
    const [dx, dy] = stickMouse.move(s.tx, s.ty, ms, opts.stickSpeed.value);
    if (dx || dy) opts.control.mouseRelative(button, dx, dy);
  }

  function stickBegin(x: number, y: number) {
    stickAt.value = { x, y, tx: 0, ty: 0 };
    stickMouse.reset();
    stickLast = 0;
    if (!stickRaf) stickRaf = requestAnimationFrame(stickFrame);
  }

  /* Tilt from the pointer's place: full at STICK_RADIUS_PX from the centre. */
  function stickTilt(x: number, y: number) {
    const st = stickAt.value;
    if (!st) return;
    let tx = (x - st.x) / STICK_RADIUS_PX;
    let ty = (y - st.y) / STICK_RADIUS_PX;
    const len = Math.hypot(tx, ty);
    if (len > 1) {
      tx /= len;
      ty /= len;
    }
    stickAt.value = { ...st, tx, ty };
  }

  function stickEnd() {
    stickAt.value = null;
    cancelAnimationFrame(stickRaf);
    stickRaf = 0;
  }

  /* Keep the zoomed picture over the whole view: no black beyond its edges. */
  function clampZoom(z: number, x: number, y: number): Zoom {
    const el = opts.surface.value;
    if (!el || z <= 1) return NO_ZOOM;
    const W = el.offsetWidth;
    const H = el.offsetHeight;
    const pic = letterbox(
      { width: W, height: H },
      intrinsicSize(el) ?? { w: W, h: H },
      opts.fit.value === "stretch",
    );
    const mx = Math.max(0, (z * pic.width - W) / 2);
    const my = Math.max(0, (z * pic.height - H) / 2);
    return { z, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  }

  function twoBegin(e: TouchEvent, el: HTMLElement) {
    two = "undecided";
    spread0 = spread(e);
    mid0 = mid(e);
    zoom0 = opts.zoom.value;
    /* The picture is scaled about its centre, so the box's centre now is that
       centre moved by the pan. */
    const r = (el.parentElement ?? el).getBoundingClientRect();
    origin = { x: r.left + r.width / 2 - zoom0.x, y: r.top + r.height / 2 - zoom0.y };
  }

  function clearLongPress() {
    if (longPress !== null) {
      clearTimeout(longPress);
      longPress = null;
    }
  }

  function releaseButton() {
    if (button) {
      button = 0;
      opts.control.mouseRelative(0, 0, 0);
    }
  }

  function reset() {
    stickEnd();
    clearLongPress();
    loupe.value = null;
    absAt = null;
    threeDone = false;
    moved = false;
    maxFingers = 0;
    scrollAccum = 0;
    accX = 0;
    accY = 0;
  }

  watchEffect((onCleanup) => {
    const el = opts.surface.value;
    if (!el || !opts.active.value) return;

    const onStart = (e: TouchEvent) => {
      e.preventDefault();
      maxFingers = Math.max(maxFingers, e.touches.length);
      const t = e.touches[0];
      lastX = t.clientX;
      lastY = t.clientY;

      if (e.touches.length === 1) {
        hapticTravelReset();
        startT = performance.now();
        startX = t.clientX;
        startY = t.clientY;
        moved = false;
        scrollAccum = 0;
        if (opts.direct?.value && opts.mapAbs) {
          /* The pointer goes where the finger lands; a still finger brings the
             loupe, and lifting it clicks there. */
          absAt = opts.mapAbs(t);
          if (absAt) opts.control.mouseAbsolute(0, absAt.x, absAt.y);
          clearLongPress();
          longPress = setTimeout(() => {
            if (!moved) loupe.value = { x: lastX, y: lastY };
          }, LONG_PRESS_MS);
          return;
        }
        if (opts.stick.value) stickBegin(t.clientX, t.clientY);
        /* Hold still for a moment to pick up the left button, then drag. */
        clearLongPress();
        longPress = setTimeout(() => {
          if (!moved && !button) {
            button = 1;
            opts.control.mouseRelative(1, 0, 0);
          }
        }, LONG_PRESS_MS);
      } else {
        /* A second finger cancels a pending press-to-drag, and the stick. */
        clearLongPress();
        loupe.value = null;
        stickEnd();
        if (e.touches.length === 2) twoBegin(e, el);
        if (e.touches.length === 3) {
          three0 = avgY(e);
          three0x = avgX(e);
          threeDone = false;
        }
      }
    };

    const onMove = (e: TouchEvent) => {
      e.preventDefault();
      if (e.touches.length >= 3) {
        /* Any travel ends the tap: a sideways swipe must not middle-click
           (paste, on Linux). Up far enough is the keyboard gesture. */
        if (Math.hypot(avgX(e) - three0x, avgY(e) - three0) > TAP_MOVE_PX) moved = true;
        if (!threeDone && three0 - avgY(e) > THREE_UP_PX) {
          threeDone = true; /* acted on when the fingers lift: see onEnd */
        }
        return;
      }
      if (e.touches.length >= 2) {
        const m = mid(e);
        if (two === "undecided") {
          if (Math.abs(spread(e) - spread0) > PINCH_PX) two = "pinch";
          else if (Math.hypot(m.x - mid0.x, m.y - mid0.y) > TAP_MOVE_PX) {
            two = zoom0.z > 1 ? "pan" : "scroll";
          } else return;
          moved = true;
          clearLongPress();
        }
        if (two === "pinch") {
          /* The target's pixel under the fingers stays under them. */
          const z = Math.min(ZOOM_MAX, Math.max(1, (zoom0.z * spread(e)) / spread0));
          const qx = (mid0.x - origin.x - zoom0.x) / zoom0.z;
          const qy = (mid0.y - origin.y - zoom0.y) / zoom0.z;
          opts.zoom.value = clampZoom(z, m.x - origin.x - z * qx, m.y - origin.y - z * qy);
          return;
        }
        if (two === "pan") {
          opts.zoom.value = clampZoom(zoom0.z, zoom0.x + m.x - mid0.x, zoom0.y + m.y - mid0.y);
          return;
        }
        /* Vertical travel scrolls. */
        const y = e.touches[0].clientY;
        scrollAccum += (lastY - y) * (opts.scrollSpeed?.value ?? 1);
        lastY = y;
        lastX = e.touches[0].clientX;
        let clicks = (scrollAccum / SCROLL_PX_PER_CLICK) | 0;
        if (clicks !== 0) {
          scrollAccum -= clicks * SCROLL_PX_PER_CLICK;
          if (opts.invertScroll.value) clicks = -clicks;
          opts.control.mouseRelative(0, 0, 0, clicks);
        }
        return;
      }

      const t = e.touches[0];
      const rawDx = t.clientX - lastX;
      const rawDy = t.clientY - lastY;
      hapticTravel(Math.hypot(rawDx, rawDy));
      lastX = t.clientX;
      lastY = t.clientY;
      if (!moved && Math.hypot(t.clientX - startX, t.clientY - startY) > TAP_MOVE_PX) {
        moved = true;
        clearLongPress();
      }
      if (opts.direct?.value && opts.mapAbs) {
        const p = opts.mapAbs(t);
        if (p) {
          absAt = p;
          opts.control.mouseAbsolute(0, p.x, p.y);
        }
        if (loupe.value) loupe.value = { x: t.clientX, y: t.clientY };
        return;
      }
      if (stickAt.value) {
        /* The frame loop moves the pointer; here only the tilt changes. */
        stickTilt(t.clientX, t.clientY);
        return;
      }
      /* Gain = base sensitivity scaled up with finger speed (acceleration),
         applied to the raw travel and accumulated so no fraction is lost. */
      const speed = Math.hypot(rawDx, rawDy);
      /* Zoomed in, the cursor follows the finger over the bigger picture. */
      const gain =
        (opts.sensitivity.value * Math.min(1 + speed * ACCEL_PER_PX, ACCEL_MAX)) /
        opts.zoom.value.z;
      accX += rawDx * gain;
      accY += rawDy * gain;
      const dx = Math.trunc(accX);
      const dy = Math.trunc(accY);
      accX -= dx;
      accY -= dy;
      if (dx !== 0 || dy !== 0) {
        opts.control.mouseRelative(button, dx, dy);
      }
    };

    const onEnd = (e: TouchEvent) => {
      e.preventDefault();
      clearLongPress();
      if (e.touches.length > 0) {
        /* One of several fingers lifted: keep going, but this is no longer a
           tap, and re-baseline on the finger that remains. */
        if (e.touches.length === 2) twoBegin(e, el);
        /* Fingers of a quick multi-finger tap rarely lift at the same moment:
           within the tap time it can still be one. */
        if (performance.now() - startT >= TAP_MS) moved = true;
        /* The finger left may not be the one that landed first: measure the
           tap's travel from where it is now, not from the first finger. */
        startX = lastX = e.touches[0].clientX;
        startY = lastY = e.touches[0].clientY;
        return;
      }

      if (threeDone) {
        /* On the lift, not mid-swipe: a phone opens its own keyboard only
           from a touch that ends. */
        releaseButton(); /* a long-press drag may have the left button down */
        opts.onThreeUp?.();
        reset();
        return;
      }
      if (opts.direct?.value && maxFingers === 1 && absAt) {
        /* A tap, or a finger lifted off the loupe: click there. */
        if (loupe.value || (!moved && performance.now() - startT < TAP_MS)) {
          opts.control.mouseAbsolute(1, absAt.x, absAt.y);
          opts.control.mouseAbsolute(0, absAt.x, absAt.y);
        }
        reset();
        return;
      }
      if (button) {
        releaseButton();
      } else if (!moved && performance.now() - startT < TAP_MS) {
        /* two fingers: right click; three or more: middle click */
        const b = maxFingers >= 3 ? 4 : maxFingers === 2 ? 2 : 1;
        opts.control.mouseRelative(b, 0, 0);
        opts.control.mouseRelative(0, 0, 0);
      }
      reset();
    };

    const onCancel = (e: TouchEvent) => {
      e.preventDefault();
      releaseButton();
      reset();
    };

    /* A mouse, for the stick only: touch mode leaves it nothing else to do. */
    let mouseId: number | null = null;
    const isStickMouse = (e: PointerEvent) => e.pointerType === "mouse" && opts.stick.value;

    const onMouseDown = (e: PointerEvent) => {
      if (!isStickMouse(e) || mouseId !== null) return;
      e.preventDefault();
      if (e.button === 2) {
        opts.control.mouseRelative(2, 0, 0);
        opts.control.mouseRelative(0, 0, 0);
        return;
      }
      if (e.button !== 0) return;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* the press still counts */
      }
      mouseId = e.pointerId;
      startT = performance.now();
      startX = e.clientX;
      startY = e.clientY;
      moved = false;
      stickBegin(e.clientX, e.clientY);
      clearLongPress();
      longPress = setTimeout(() => {
        if (!moved && !button) {
          button = 1;
          opts.control.mouseRelative(1, 0, 0);
        }
      }, LONG_PRESS_MS);
    };

    const onMouseMove = (e: PointerEvent) => {
      if (e.pointerId !== mouseId) return;
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) > TAP_MOVE_PX) {
        moved = true;
        clearLongPress();
      }
      stickTilt(e.clientX, e.clientY);
    };

    const onMouseUp = (e: PointerEvent) => {
      if (e.pointerId !== mouseId) return;
      mouseId = null;
      if (button) {
        releaseButton();
      } else if (e.type === "pointerup" && !moved && performance.now() - startT < TAP_MS) {
        opts.control.mouseRelative(1, 0, 0);
        opts.control.mouseRelative(0, 0, 0);
      }
      reset();
    };

    /* The right button is the target's, not the browser's menu. */
    const onMenu = (e: MouseEvent) => {
      if (opts.stick.value) e.preventDefault();
    };

    el.addEventListener("pointerdown", onMouseDown);
    el.addEventListener("pointermove", onMouseMove);
    el.addEventListener("pointerup", onMouseUp);
    el.addEventListener("pointercancel", onMouseUp);
    el.addEventListener("contextmenu", onMenu);
    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: false });
    el.addEventListener("touchcancel", onCancel, { passive: false });

    onCleanup(() => {
      releaseButton();
      reset();
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
      el.removeEventListener("pointerdown", onMouseDown);
      el.removeEventListener("pointermove", onMouseMove);
      el.removeEventListener("pointerup", onMouseUp);
      el.removeEventListener("pointercancel", onMouseUp);
      el.removeEventListener("contextmenu", onMenu);
    });
  });

  onScopeDispose(() => {
    stickEnd();
    releaseButton();
  });

  return { stickAt, loupe };
}
