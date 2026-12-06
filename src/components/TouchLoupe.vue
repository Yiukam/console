<script setup lang="ts">
/*
 * The loupe of direct touch (useTouch): a circle above the finger with the
 * picture under it, enlarged, and a cross where the click will land. The finger
 * hides what it points at, and a BIOS checkbox is smaller than a fingertip.
 * Drawn from the picture element itself (an <img>, <canvas> or <video>).
 */
import { onUnmounted, ref, watch } from "vue";
import { intrinsicSize, pictureRect, type FitMode } from "../video/picture";

const props = defineProps<{
  at: { x: number; y: number } | null;
  surface: HTMLElement | null;
  fit: FitMode;
}>();

const SIZE = 132; /* px, the loupe's diameter */
const ZOOM = 2.5;
const LIFT = 96; /* px above the finger, so the finger does not cover it */

const canvas = ref<HTMLCanvasElement | null>(null);
let raf = 0;

function draw() {
  raf = 0;
  const c = canvas.value;
  const el = props.surface;
  const at = props.at;
  if (!at) return;
  /* Keep drawing while it is up: the picture under it moves, and the first
     frame may not be there yet. */
  raf = requestAnimationFrame(draw);
  const ctx = c?.getContext("2d");
  if (!c || !ctx) return;
  const px = Math.round(SIZE * (window.devicePixelRatio || 1));
  if (c.width !== px) {
    c.width = px;
    c.height = px;
  }
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#0e1116";
  ctx.fillRect(0, 0, c.width, c.height);
  const p = el ? pictureRect(el, props.fit) : null;
  const src = el ? intrinsicSize(el) : null;
  if (el && p && src && src.w > 0 && p.width > 0) {
    /* The finger in the source's own pixels. */
    const sx = ((at.x - p.rect.left - p.padX) / p.width) * src.w;
    const sy = ((at.y - p.rect.top - p.padY) / p.height) * src.h;
    /* How many source pixels the loupe shows across: screen pixels / zoom. */
    const span = (SIZE / ZOOM) * (src.w / p.width);
    try {
      ctx.drawImage(
        el as CanvasImageSource,
        sx - span / 2,
        sy - span / 2,
        span,
        span,
        0,
        0,
        c.width,
        c.height,
      );
    } catch {
      /* not drawable yet (no frame): the dark circle and the cross still show */
    }
  }
  const dpr = c.width / SIZE;
  ctx.strokeStyle = "#ff8c1a";
  ctx.lineWidth = 1.5 * dpr;
  const m = c.width / 2;
  const g = 6 * dpr;
  ctx.beginPath();
  ctx.moveTo(m - 3 * g, m);
  ctx.lineTo(m - g, m);
  ctx.moveTo(m + g, m);
  ctx.lineTo(m + 3 * g, m);
  ctx.moveTo(m, m - 3 * g);
  ctx.lineTo(m, m - g);
  ctx.moveTo(m, m + g);
  ctx.lineTo(m, m + 3 * g);
  ctx.stroke();
}

watch(
  () => props.at,
  (at) => {
    if (at && !raf) raf = requestAnimationFrame(draw);
    if (!at && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  },
);
onUnmounted(() => raf && cancelAnimationFrame(raf));
</script>

<template>
  <canvas
    v-if="at"
    ref="canvas"
    class="touch-loupe"
    aria-hidden="true"
    :style="{
      left: at.x - SIZE / 2 + 'px',
      top: Math.max(4, at.y - LIFT - SIZE / 2) + 'px',
      width: SIZE + 'px',
      height: SIZE + 'px',
    }"
  />
</template>

<style scoped>
.touch-loupe {
  position: fixed;
  z-index: 65;
  border-radius: 50%;
  border: 2px solid var(--border);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
  pointer-events: none;
}
</style>
