<script setup lang="ts">
/*
 * On-screen controls for touch mode: explicit mouse buttons for the taps that
 * are awkward as gestures, an on-screen keyboard, and the switch that makes a
 * one-finger drag a pointer stick (see useTouch).
 *
 * The keyboard is a hidden text field. Tapping "Keyboard" focuses it, which is
 * what makes the phone's own keyboard appear; each character it produces is
 * translated to a key position through the same layout table the paste feature
 * uses (see layouts.ts), so what the target types matches its own layout. The
 * field never keeps its text - every input is intercepted and re-sent as HID.
 *
 * Chrome on Android hides its keyboard on the system Back gesture and leaves
 * the field focused, so focus alone does not say whether the keyboard is up:
 * the button would then close a keyboard already gone and need a second tap.
 * Where the VirtualKeyboard API exists the field asks for the keyboard itself
 * (virtualkeyboardpolicy="manual") and the keyboard's own geometry says
 * whether it is showing.
 */
import { onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "./Icon.vue";


import { charToStrokes } from "../layouts";
import { usageForCode } from "../input/keymap";
import { keyboardUp, virtualKeyboard } from "../input/keyboardInset";
import type { Control } from "../input/control";
import { haptic } from "../ui/haptic";
import { t } from "../i18n";

const props = defineProps<{
  control: Control;
  layout: string;
  /** The target's OS, where a layout differs between Windows and Linux. */
  os: string;
  stick: boolean;
  /** Direct mode: the finger is the pointer (see useTouch). */
  direct?: boolean;
  /** Direct mode can be had: not in relative pointer mode. */
  canDirect?: boolean;
  /* The keyboard button opens the console's own keyboard (the setting
     ui_touch_kbd), which the page shows and reports as open. */
  consoleKeyboard: boolean;
  consoleKeyboardOpen: boolean;
  /* A bar across the bottom instead of floating over the picture. */
  docked: boolean;
}>();
const emit = defineEmits<{ stick: [on: boolean]; direct: [on: boolean]; keyboard: []; dock: [on: boolean] }>();

/* Key positions that are not characters. */
const ENTER = 0x28;
const BACKSPACE = 0x2a;
const TAB = 0x2b;

const field = ref<HTMLInputElement | null>(null);
const oskOpen = ref(false);

const vk = virtualKeyboard;

/* Hidden by Back or by its own button: let go of the field too, so the next
   tap on the button opens it again. */
watch(keyboardUp, (up) => {
  if (!up && oskOpen.value) field.value?.blur();
});

function tap(button: number) {
  haptic();
  props.control.mouseRelative(button, 0, 0);
  props.control.mouseRelative(0, 0, 0);
}

function sendKey(hid: number, mod = 0) {
  props.control.keyboard(mod, [hid]);
  props.control.keyboard(0, []);
}

function sendChar(ch: string) {
  for (const s of charToStrokes(props.layout, ch, props.os) ?? []) sendKey(s.hid, s.mod);
}

/*
 * Mobile keyboards report edits through beforeinput, not reliable keydown
 * events, so the text is read from there and the field is kept empty. A word
 * can arrive as one insertText; iterate its characters.
 */
function onBeforeInput(e: InputEvent) {
  e.preventDefault();
  switch (e.inputType) {
    case "insertText":
    case "insertCompositionText":
      if (e.data) for (const ch of e.data) sendChar(ch);
      break;
    case "insertLineBreak":
    case "insertParagraph":
      sendKey(ENTER);
      break;
    case "deleteContentBackward":
      sendKey(BACKSPACE);
      break;
  }
}

/* A few control keys the phone keyboard can emit as real keydowns. */
function onKeydown(e: KeyboardEvent) {
  if (e.key === "Backspace") {
    e.preventDefault();
    sendKey(BACKSPACE);
  } else if (e.key === "Enter") {
    e.preventDefault();
    sendKey(ENTER);
  } else if (e.key === "Tab") {
    e.preventDefault();
    sendKey(TAB);
  }
}

/*
 * A pad for the keys a phone keyboard does not have.
 *
 * Arrows are the reason it exists - no soft keyboard offers them, and a BIOS
 * menu or a boot list is unusable without them - and Esc, Tab and Enter come
 * along because they are missing for the same reason and wanted in the same
 * places. Held down, a key repeats, the way it would on a real keyboard: a long
 * list is no fun one tap at a time.
 */
const PAD_REPEAT_DELAY_MS = 400;
const PAD_REPEAT_MS = 90;

/* `area` places each key in the grid below; the arrows keep the shape they have
   on a keyboard so a thumb finds them without reading. */
const PAD_KEYS = [
  { code: "Escape", text: "Esc", label: () => "Escape", area: "esc" },
  { code: "ArrowUp", text: "\u2191", label: () => t("Arrow up"), area: "up" },
  { code: "Tab", text: "Tab", label: () => "Tab", area: "tab" },
  { code: "ArrowLeft", text: "\u2190", label: () => t("Arrow left"), area: "left" },
  { code: "ArrowDown", text: "\u2193", label: () => t("Arrow down"), area: "down" },
  { code: "ArrowRight", text: "\u2192", label: () => t("Arrow right"), area: "right" },
  { code: "Enter", text: "Enter", label: () => "Enter", area: "enter" },
];

const padOpen = ref(false);
let repeatTimer = 0;
let repeatInterval = 0;

function padPress(code: string) {
  haptic();
  const hid = usageForCode(code);
  if (!hid) return;
  sendKey(hid);
  padRelease();
  repeatTimer = window.setTimeout(() => {
    repeatInterval = window.setInterval(() => sendKey(hid), PAD_REPEAT_MS);
  }, PAD_REPEAT_DELAY_MS);
}

function padRelease() {
  clearTimeout(repeatTimer);
  clearInterval(repeatInterval);
  repeatTimer = 0;
  repeatInterval = 0;
}

onUnmounted(padRelease);

/* Three fingers swiped up on the picture (useTouch): open the keyboard. */
function openKeyboard() {
  if (props.consoleKeyboard ? !props.consoleKeyboardOpen : !oskOpen.value) toggleKeyboard();
}
onMounted(() => window.addEventListener("espkvm:keyboard", openKeyboard));
onUnmounted(() => window.removeEventListener("espkvm:keyboard", openKeyboard));

function toggleKeyboard() {
  if (props.consoleKeyboard) {
    emit("keyboard");
    return;
  }
  if (oskOpen.value) {
    vk?.hide();
    field.value?.blur();
  } else {
    field.value?.focus();
    vk?.show();
  }
}
</script>

<template>
  <div :class="['touch-controls', { 'touch-docked': docked }]" role="toolbar" :aria-label="t('Touch controls')">
    <!-- The pad sits above the row so a thumb on it is nowhere near the
         buttons that open and close it. -->
    <div v-if="padOpen" class="touch-pad" role="group" :aria-label="t('Keys')">
      <button
        v-for="k in PAD_KEYS"
        :key="k.code"
        type="button"
        class="touch-btn touch-pad-btn"
        :style="{ gridArea: k.area }"
        :aria-label="k.label()"
        @pointerdown.prevent="padPress(k.code)"
        @pointerup="padRelease"
        @pointercancel="padRelease"
        @pointerleave="padRelease"
      >
        {{ k.text }}
      </button>
    </div>

    <div class="touch-row">
      <button type="button" class="touch-btn" :aria-label="t('Left click')" :title="t('Left click')" @click="tap(1)">
        <Icon name="mouse-left" :size="22" />
      </button>
      <button type="button" class="touch-btn" :aria-label="t('Right click')" :title="t('Right click')" @click="tap(2)">
        <Icon name="mouse-right" :size="22" />
      </button>
      <button
        type="button"
        class="touch-btn"
        :class="{ 'touch-btn-on': padOpen }"
        :aria-label="t('Arrow keys')"
        :title="t('Arrow keys, Esc, Tab and Enter')"
        @click="padOpen = !padOpen"
      >
        <Icon name="arrows" :size="22" />
      </button>
      <button
        type="button"
        class="touch-btn"
        :class="{ 'touch-btn-on': stick }"
        :aria-label="t('Pointer stick')"
        :title="t('A drag works as a stick: the pointer keeps moving while the finger is held off where it landed')"
        :aria-pressed="stick"
        @click="emit('stick', !stick)"
      >
        <Icon name="stick" :size="22" />
      </button>
      <button
        v-if="canDirect !== false"
        type="button"
        class="touch-btn"
        :class="{ 'touch-btn-on': direct }"
        :aria-label="t('Direct touch')"
        :title="t('The finger is the pointer: a tap clicks where it lands, and a finger held still shows a loupe')"
        :aria-pressed="direct"
        @click="emit('direct', !direct)"
      >
        <Icon name="pointer" :size="22" />
      </button>
      <button
        type="button"
        class="touch-btn"
        :class="{ 'touch-btn-on': consoleKeyboard ? consoleKeyboardOpen : oskOpen }"
        :aria-label="t('Keyboard')"
        :title="consoleKeyboard ? t('The console\'s keyboard') : t('The phone\'s keyboard')"
        @click="toggleKeyboard"
      >
        <Icon name="keyboard" :size="22" />
      </button>
      <button
        type="button"
        class="touch-btn touch-btn-dock"
        :aria-label="docked ? t('Let it float over the picture') : t('Dock it under the picture')"
        :title="docked ? t('Let it float over the picture') : t('Dock it under the picture')"
        @click="emit('dock', !docked)"
      >
        <Icon :name="docked ? 'float' : 'dock'" :size="18" />
      </button>
    </div>

    <input
      ref="field"
      class="touch-osk"
      type="text"
      inputmode="text"
      :virtualkeyboardpolicy="vk ? 'manual' : undefined"
      autocapitalize="off"
      autocomplete="off"
      autocorrect="off"
      spellcheck="false"
      :aria-label="t('On-screen keyboard input')"
      :value="''"
      @beforeinput="onBeforeInput"
      @keydown="onKeydown"
      @focus="oskOpen = true"
      @blur="oskOpen = false"
    />
  </div>
</template>

<style scoped>
.touch-controls {
  position: absolute;
  left: 50%;
  bottom: 12px;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 6px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-overlay) 88%, transparent);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-pop, 0 6px 20px rgba(0, 0, 0, 0.4));
  z-index: 5;
}

.touch-row {
  display: flex;
  gap: 8px;
}

/* Docked: a bar under the picture, across the whole width, so it never covers
   the screen. The pad opens above the row, as wide as the bar. */
.touch-docked {
  position: static;
  transform: none;
  align-items: stretch;
  gap: 6px;
  padding: 6px max(8px, env(safe-area-inset-right, 0px)) 6px max(8px, env(safe-area-inset-left, 0px));
  border-radius: 0;
  border-width: 1px 0 0;
  background: var(--bg-raised);
  box-shadow: none;
  flex: none;
}

.touch-docked .touch-row > .touch-btn {
  flex: 1;
  min-width: 0;
}

.touch-docked .touch-row > .touch-btn-dock {
  flex: 0 0 44px;
}

/* A phone on its side (App.vue puts it in the picture's row): a column at the
   right of the picture, which has black bars there anyway. The arrow pad opens
   beside it, over the picture. */
.touch-side.touch-docked {
  position: relative;
  left: auto;
  bottom: auto;
  justify-content: flex-end;
  padding: 6px max(6px, env(safe-area-inset-right, 0px)) 6px 6px;
  border-width: 0 0 0 1px;
}

.touch-side .touch-row {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: 52px;
  grid-auto-rows: 1fr;
  gap: 6px;
}

/* Six buttons stay at least 40px tall: with less height (the browser's own
   bars showing) they stand two or three across. The row they are in is the
   size container (layout.css). */
@container picture-row (max-height: 281px) {
  .touch-side .touch-row {
    grid-template-columns: repeat(2, 52px);
  }
}

@container picture-row (max-height: 143px) {
  .touch-side .touch-row {
    grid-template-columns: repeat(3, 52px);
  }
}

.touch-side.touch-docked .touch-row > .touch-btn {
  min-width: 0;
  min-height: 0;
}

.touch-side .touch-pad {
  position: absolute;
  right: calc(100% + 6px);
  bottom: 6px;
  z-index: 6;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-overlay) 88%, transparent);
}

.touch-btn-dock {
  min-width: 40px;
  padding: 0 8px;
  color: var(--text-muted);
}

/* Arrows in the shape they have on a keyboard, with the three keys a phone
   hides around them. */
.touch-pad {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-template-areas:
    "esc up tab"
    "left down right"
    "enter enter enter";
  gap: 6px;
}

.touch-pad-btn {
  min-width: 56px;
}

.touch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 52px;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--bg-raised);
  color: var(--text);
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
}

.touch-btn-on {
  border-color: var(--accent);
  color: var(--accent);
}

/* Focusable but invisible: focus is what summons the phone's keyboard, so it
   cannot be display:none. */
.touch-osk {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  opacity: 0;
  pointer-events: none;
}
</style>
