<script setup lang="ts">
/*
 * The console shell: a status strip that never lies about what the device is
 * doing, a rail of panels that slide over the picture rather than displacing
 * it, and the target's screen filling everything else.
 */
import Keys from "./components/Keys.vue";
import { setUiHidden, uiShown } from "./ui/features";
import ActionMenu from "./components/ActionMenu.vue";
import { parseQuick, quickLabel, runQuick, sendBuiltin, type QuickItem } from "./state/quick";
import { loadMacros, runMacroScript } from "./macroScript";
import { macrosForOs, macroLabel } from "./macros";
import { loadRunbooks } from "./runbookScript";
import type { Command } from "./ui/commands";
import CommandPalette from "./components/CommandPalette.vue";
import { useImmersive } from "./ui/immersive";
import { useRotateFullscreen } from "./ui/rotateFullscreen";
import { setHaptic } from "./ui/haptic";
import { pageTitle } from "./ui/title";
import { createFavicon, faviconState } from "./ui/favicon";
import { keyEcho, keyEchoOn } from "./input/keyEcho";
import { computed, nextTick, onMounted, onUnmounted, ref, watch, watchEffect } from "vue";

import Icon from "./components/Icon.vue";
import AutomationPanel from "./components/AutomationPanel.vue";
import RegionOverlay from "./components/RegionOverlay.vue";
import WelcomeProfiles from "./components/WelcomeProfiles.vue";
import FeatureTour from "./components/FeatureTour.vue";
import ReportDialog from "./components/ReportDialog.vue";
import BoardAskBanner from "./components/BoardAskBanner.vue";
import ShortcutHelp from "./components/ShortcutHelp.vue";
import ViewersWidget from "./components/ViewersWidget.vue";
import { TOUR_FEATURES, featureShown, newSince, tourDue } from "./ui/tour";
import CaptureList from "./components/CaptureList.vue";
import InputPanel from "./components/InputPanel.vue";
import LoginView from "./components/LoginView.vue";
import RestartOverlay from "./components/RestartOverlay.vue";
import { installNoPagePull } from "./input/noPagePull";
import { installTouchLabels } from "./ui/touchLabels";
import { installPagePin } from "./input/keepPagePinned";
import { installKeyboardInset } from "./input/keyboardInset";
import { ScreenTextStream } from "./screen/textStream";
import { restartWatch, runRestart, takeRestart, watchStep } from "./state/restart";
import ScreenView from "./components/ScreenView.vue";
import DiagWidget from "./components/DiagWidget.vue";
import OsWidget from "./components/OsWidget.vue";
import MediaPanel from "./components/MediaPanel.vue";
import FileDrop from "./components/FileDrop.vue";
import { useWakeLock } from "./ui/wakeLock";
import PowerWidget from "./components/PowerWidget.vue";
import RemotePanel from "./components/RemotePanel.vue";
import GamepadPanel from "./components/GamepadPanel.vue";
import PointerStick from "./components/PointerStick.vue";
import SerialPanel from "./components/SerialPanel.vue";
import ToolsPanel from "./components/ToolsPanel.vue";
import LogPanel from "./components/LogPanel.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import { downloadScreenshot, pictureOf } from "./ui/picture";
import { pipSupported, pipWindow, togglePip } from "./ui/pip";
import { findScreen } from "./ui/screenCalib";
import { measureLatency } from "./ui/latency";
import VideoWidget from "./components/VideoWidget.vue";
import type { Liveness } from "./video/liveness";
import ToastHost from "./components/ToastHost.vue";
import KeyboardPanel from "./components/KeyboardPanel.vue";
import TouchControls from "./components/TouchControls.vue";
import TouchLoupe from "./components/TouchLoupe.vue";
import UpdateWidget from "./components/UpdateWidget.vue";
import TrialBanner from "./components/TrialBanner.vue";
import BrowserMediaBanner from "./components/BrowserMediaBanner.vue";
import { useInput, ESC_HOLD_MS } from "./input/useInput";
import { soundHeld } from "./video/sound";
import { NO_ZOOM, useTouch, type Zoom } from "./input/useTouch";
import { usePadMouse } from "./input/padMouse";
import { DEFAULT_LAYOUT, LAYOUTS } from "./layouts";
import TranslationEditor from "./components/TranslationEditor.vue";
import { layoutHintWanted, markLayoutHint, operatorLayout, startLayoutGuess } from "./input/layoutGuess";
import {
  type Capability,
  type Setting,
  type SettingSection,
  type Values,
  type SystemInfo,
  type VideoStatus,
  type MemLow,
  type ScreenText,
  enumName,
  powerClick,
  runRunbook,
  enumIndex,
  settingBlockedReason,
  settingShown,
  loadCapabilities,
  loadSchema,
  loadSystemInfo,
  keepUpdate,
  loadUsbProbe,
  loadValues,
  loadVideoStatus,
  loadScreenText,
  loadImages,
  type StorageInfo,
  saveSettings,
  restartDevice,
  replugUsb,
  type UsbProbe,
  Unauthorized,
  SIGNED_OUT_EVENT,
  saveClip,
  startRecording,
  stopRecording,
  takeScreenshot,
  updateCoproc,
  getCec,
  type CecStatus,
  powerOnUsb,
  USB_POWER_TEXT,
} from "./state/device";
import { loadSession, logout, type SessionState } from "./state/auth";
import { toast } from "./state/toasts";
import { reportTracker, usbNetView } from "./state/usbNet";
import { createProfile, dismissAsk, loadProfiles, ownValue, profiles } from "./state/profiles";
import { reportOpen } from "./state/report";
import { recordVideo } from "./state/videoHistory";
import {
  draft as areaDraft,
  drawing as areaDrawing,
  newRegion,
  outlines as areaOutlines,
  type RegionRect,
} from "./state/regions";
import { copyToClipboard } from "./ui/clipboard";
import { editorFromLink, t, tn } from "./i18n";
import { PHONE_SIDEWAYS, useMedia } from "./ui/media";

type PanelId = "input" | "media" | "automation" | "captures" | null;

function panelTitle(id: Exclude<PanelId, null>): string {
  switch (id) {
    case "input":
      return t("Input");
    case "media":
      return t("Virtual media");
    case "automation":
      return t("Automation");
    case "captures":
      return t("Recordings and screenshots");
  }
}

/* Settings are a window, not a rail panel: a hundred of them in a 340 px column
   is a scroll with no shape, and a window has room for the sections beside the
   settings themselves. */
const settingsOpen = ref(false);

const schema = ref<Setting[]>([]);
/* The sections the device describes: their titles, their order, what they are
   for. Nothing here decides that. */
const sections = ref<SettingSection[]>([]);
const values = ref<Values>({});
const caps = ref<Record<string, Capability>>({});
const usbCaptureActive = ref(false);
const status = ref<VideoStatus | null>(null);
const system = ref<SystemInfo | null>(null);
/* The system report shown is current: asked for in contact, and contact has
   not been lost since (usbNet.ts). */
const systemFresh = ref(false);
/* Shows whether the USB report is current, and looks again when it would go
   stale by age: the polls that would otherwise look can hang (usbNet.ts). */
let usbStatusTimer = 0;
function showUsbStatus(): void {
  window.clearTimeout(usbStatusTimer);
  const left = reports.freshFor();
  systemFresh.value = left > 0;
  if (left) usbStatusTimer = window.setTimeout(showUsbStatus, left);
}
const reports = reportTracker();
/* Set once the running firmware version stops matching the one this page loaded
   with - i.e. the device was updated (OTA) under an open tab or installed PWA.
   The page then offers a reload so a stale console can never drive new firmware. */
const firmwareChanged = ref(false);
const usbProbe = ref<UsbProbe | null>(null);
const storage = ref<StorageInfo | null>(null);

/* The remote's "Turn on HDMI-CEC". The capabilities follow the new value. */
async function enableCec() {
  try {
    values.value = await saveSettings({ cec_enable: true });
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : t("the device would not take that"));
  }
}

/* Wake-on-LAN: the target MAC is a setting; the button lives in PowerWidget. */
const wolMac = computed(() => String(values.value.pwr_wol_mac ?? "").trim());
const ready = ref(false);
/* Capabilities follow settings (Allow WebRTC, for one), so read them again
   whenever the settings change. */
watch(values, () => {
  if (!ready.value) return;
  loadCapabilities()
    .then((c) => (caps.value = c))
    .catch(() => {});
});
const loadError = ref<string | null>(null);
const session = ref<SessionState | null>(null);
/* Nothing is loaded until the device says who is asking. */
const locked = computed(
  () => session.value !== null && session.value.required && !session.value.authenticated,
);
const mustChange = computed(() => Boolean(session.value?.mustChange));

/* Sign out from the rail: ends this session on the device and reloads onto the
   sign-in page. Asked first - the button sits next to Settings, and a stray
   click would throw the operator out mid-task. */
const signingOut = ref(false);
async function signOutFromRail() {
  if (!confirm(session.value?.user ? t("Sign out {user}?", { user: session.value.user }) : t("Sign out?"))) return;
  signingOut.value = true;
  try {
    await logout();
    location.reload();
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
    signingOut.value = false;
  }
}

const panel = ref<PanelId>(null);

/* Drawing a screen area: the panel steps aside so the whole picture can be
   dragged over, and comes back with the rectangle in its form. */
watch(areaDrawing, (on) => {
  if (on) panel.value = null;
});
function onAreaDrawn(rect: RegionRect) {
  if (areaDraft.value) Object.assign(areaDraft.value, rect);
  else areaDraft.value = newRegion(rect, areaOutlines.value.length + 1);
  onAreaDone();
}
function onAreaDone() {
  areaDrawing.value = false;
  panel.value = "automation";
}
/* Why there is no video at all, in the device's own words - a capture board
   that never answered, or a pipeline that could not start. Different from "no
   signal", which means the board is there and the target is quiet. */
const videoBlocked = computed(() =>
  !usbCaptureActive.value && caps.value.video && !caps.value.video.available
    ? caps.value.video.reason
      ? t(caps.value.video.reason)
      : t("The capture path did not start.")
    : null,
);
/* How the picture is sized. "fit" shrinks a picture too big for the stage and
   leaves a smaller one alone; "stretch" fills the stage either way; "actual" is
   one screen pixel per browser pixel. */
const fit = ref<"fit" | "stretch" | "actual">("fit");
const engaged = ref(false);

/*
 * Reading the screen as text.
 *
 * The device can only do this while the target is in a character mode - a BIOS,
 * a boot loader, a console - so the buttons key off the resolution the video
 * status already reports, and no extra polling is needed to know whether to
 * offer them. The text itself is fetched when it is wanted.
 *
 * Selecting and controlling are mutually exclusive on purpose: the same drag
 * cannot both move the target's pointer and sweep a selection, and silently
 * stealing the mouse from the target would be the worse surprise of the two.
 */
const screenText = ref<ScreenText | null>(null);
const selectingText = ref(false);
let screenTextPollId = 0;
let screenTextPollEvery = 0;
let textStream: ScreenTextStream | null = null;
/* Whether readings can be pushed to us. False after the socket has refused. */
let textStreamPushes = true;

/*
 * The device decides, because the device is the one that can read the screen.
 *
 * This used to work out the answer here, from the resolution, and it went stale
 * the moment the scanner grew: it recognised 80 columns of 8x16 and nothing
 * else, so a 1024x768 UEFI console - 128 columns of 8x19, which the device reads
 * at 99% - arrived with Select and Copy greyed out. Firmware without the field
 * says nothing, and nothing means no.
 */
const localFramesBlocked = computed(() => {
  if (!usbCaptureActive.value) return null;
  const reason = caps.value.local_frames?.reason;
  return reason ? t(reason) : t("Screen analysis and MJPEG are unavailable during USB screen sharing.");
});
const textModeLikely = computed(() => !localFramesBlocked.value && status.value?.textMode === true);

/*
 * Two ways a text screen stops being one, and both have to hand the picture
 * back by themselves - a mode nobody can read, shown with the video stopped, is
 * a black rectangle and a puzzle.
 *
 * The mode changing is watched below (textModeLikely). The other way is the
 * machine staying at the same resolution and simply drawing something that is
 * not characters - a desktop, a graphical installer - which shows up only as
 * "no text on file". Twice in a row, because one miss can be a screen caught
 * mid-repaint.
 */
const TEXT_MISSES_BEFORE_GIVING_UP = 2;
let textMisses = 0;

/* One reading, however it arrived: pushed over the socket or fetched. */
function applyScreenText(text: ScreenText | null) {
  screenText.value = text;
  if (text) {
    textMisses = 0;
  } else if (textView.value && ++textMisses >= TEXT_MISSES_BEFORE_GIVING_UP) {
    leaveTextView();
    toast.info(t("The screen is a picture again - back to video"));
  }
}

async function refreshScreenText(): Promise<ScreenText | null> {
  try {
    const reading = await loadScreenText();
    applyScreenText(localFramesBlocked.value ? null : reading);
  } catch {
    applyScreenText(null);
  }
  return screenText.value;
}

async function copyScreenText() {
  if (localFramesBlocked.value) {
    toast.info(localFramesBlocked.value);
    return;
  }
  const text = await refreshScreenText();
  if (!text) {
    toast.info(t("Nothing to copy: this screen is not made of text"));
    return;
  }
  if (await copyToClipboard(text.text)) {
    toast.info(tn("Copied {n} line from the screen", "Copied {n} lines from the screen", text.rows));
  } else {
    toast.error(t("The browser would not give this page the clipboard"));
  }
}


/*
 * A key pressed in text mode is somebody walking a menu, and the menu answers
 * at once - so waiting up to a poll for the highlight to catch up makes the
 * whole mode feel like it is not listening. Ask for a fresh reading right after
 * the key instead, with a short wait for the target to repaint.
 */
let textNudgeId = 0;

function nudgeScreenText() {
  if (!textView.value && !selectingText.value) return;
  window.clearTimeout(textNudgeId);
  textNudgeId = window.setTimeout(() => void refreshScreenText(), 120);
}

/*
 * Both ways of using the text - selecting it and reading it instead of the
 * picture - want it kept current.
 *
 * The device pushes readings over the video socket as it makes them, which is
 * what makes a menu answer a keypress: no request per reading, and no waiting
 * for the next tick of a poll. Polling is what happens when that socket will
 * not open - an older firmware, or a browser that cannot have it - and then the
 * mode being read instead of the picture polls faster than the layer over it.
 */
function stopScreenTextPoll() {
  if (!screenTextPollId) return;
  window.clearInterval(screenTextPollId);
  screenTextPollId = 0;
  window.removeEventListener("keydown", nudgeScreenText, true);
}

function keepScreenTextFresh() {
  const wanted = selectingText.value || textView.value;
  if (!wanted) {
    stopScreenTextPoll();
    textStream?.stop();
    textStream = null;
    /* A socket that failed while the last screen was up says nothing about the
       next one - a device that restarted, say. Give it another chance. */
    textStreamPushes = true;
    return;
  }

  if (textStreamPushes) {
    stopScreenTextPoll();
    if (!textStream) {
      textStream = new ScreenTextStream({
        onText: (text) => applyScreenText(text),
        onGone: () => applyScreenText(null),
        onUnavailable: () => {
          textStream?.stop();
          textStream = null;
          textStreamPushes = false;
          keepScreenTextFresh();
        },
      });
    }
    return;
  }

  const every = textView.value ? 700 : 2000;
  if (screenTextPollId && every !== screenTextPollEvery) {
    stopScreenTextPoll();
  }
  if (!screenTextPollId) {
    screenTextPollEvery = every;
    screenTextPollId = window.setInterval(() => void refreshScreenText(), every);
    window.addEventListener("keydown", nudgeScreenText, true);
  }
}

async function toggleSelectText() {
  if (localFramesBlocked.value) {
    toast.info(localFramesBlocked.value);
    return;
  }
  if (selectingText.value) {
    selectingText.value = false;
    keepScreenTextFresh();
    return;
  }
  if (!(await refreshScreenText())) {
    toast.info(t("Nothing to select: this screen is not made of text"));
    return;
  }
  /* Control goes back to the operator's mouse for as long as this lasts. */
  engaged.value = false;
  selectingText.value = true;
  keepScreenTextFresh();
}

/*
 * Text mode: the screen as characters, instead of the picture.
 *
 * A screen is two kilobytes of text and a picture is megabits a second, so this
 * is what makes a machine workable over a phone tether or a link that will not
 * carry video - and the keyboard still goes to the target, which is most of what
 * a BIOS needs. It is an extra way to look, never the default: it pauses the
 * stream while it is on and gives the picture straight back when it is off.
 */
const textView = ref(false);
/* Whether the stream was already stopped when text mode began. Turning it off
   must give back the state the operator left, not the state text mode wanted:
   somebody who had paused the picture on purpose should not find it running. */
let pausedBeforeText = false;

/*
 * The setting behind it: "characters whenever this screen is made of them".
 *
 * A tick rather than a third mode, because it is a standing preference, not a
 * place to be. The operator says once that a BIOS should arrive as text, and
 * the view follows the target through a boot: characters at the boot menu,
 * picture the moment the desktop paints, characters again at the next reboot.
 * Remembered per browser like the pinned panel - it is how this operator likes
 * to work, not something about the device.
 */
const PREFER_TEXT_KEY = "espkvm:prefer-text";
const textPreferred = ref(false);
try {
  textPreferred.value = localStorage.getItem(PREFER_TEXT_KEY) === "1";
} catch {
  /* private window: it simply starts off every time */
}

function leaveTextView() {
  if (!textView.value) return;
  textView.value = false;
  paused.value = pausedBeforeText;
  keepScreenTextFresh();
  watchForTextAgain();
}

/**
 * Show the characters, if there are any.
 *
 * @param auto true when the view decided by itself rather than being asked. An
 *   automatic switch stays out of the way of a deliberate pause and says
 *   nothing when the screen turns out not to be text - that is the normal
 *   answer on a desktop, not a thing worth a toast every few seconds.
 */
async function enterTextView(auto = false): Promise<boolean> {
  if (localFramesBlocked.value) {
    if (!auto) toast.info(localFramesBlocked.value);
    return false;
  }
  if (textView.value) return true;
  if (auto && paused.value) return false;
  if (!(await refreshScreenText())) {
    if (!auto) toast.info(t("Nothing to show: this screen is not made of text"));
    return false;
  }
  textMisses = 0;
  textView.value = true;
  /* The saving is the whole point: no video while the text is being read. The
     encoder only ever starts again when a reading fails. */
  pausedBeforeText = paused.value;
  paused.value = true;
  keepScreenTextFresh();
  watchForTextAgain();
  return true;
}

watch(textPreferred, (on) => {
  try {
    localStorage.setItem(PREFER_TEXT_KEY, on ? "1" : "0");
  } catch {
    /* nothing to remember it with */
  }
  if (on) void enterTextView();
  else leaveTextView();
  watchForTextAgain();
});

/*
 * Coming back to text once the picture has taken over.
 *
 * Leaving is already hysteretic - TEXT_MISSES_BEFORE_GIVING_UP readings in a row
 * must come back empty - and the return has to match it, or the view would flip
 * on every screen that sits near the scanner's 90% accept threshold: a boot
 * splash, a menu drawing a progress bar, a console mid-repaint. Flipping the
 * VIEW is far more jarring than flipping a transport, so it is worth being slow
 * about. Two readings three seconds apart means about six seconds of agreement
 * before the picture gives way, and the same before it comes back.
 *
 * Asking costs the device very little on a screen that is holding still: the
 * scanner reads one settled picture once (`s_done`) and a repeat ask is then
 * served from what is already on file. A screen that keeps changing pays the
 * cheap probe - 48 sample cells - which is what rules a desktop out before the
 * full pass.
 */
const TEXT_RETRY_MS = 3000;
const TEXT_RETRY_MAX_MS = 30000;
const TEXT_HITS_BEFORE_RETURNING = 2;
let textHits = 0;
let textRetryId = 0;
let textRetryEvery = TEXT_RETRY_MS;

/*
 * Backed off, because asking is not free the way the reading is.
 *
 * `/api/v1/screen/text` waits up to 1.2 s for the first reading of a wide mode
 * the device was not scanning before, and it holds one of seven HTTPS sockets
 * while it waits. A desktop left at 1080p would otherwise answer "not text"
 * every three seconds for hours, for nothing. So the gap grows while the answer
 * keeps being no and snaps back to three seconds the moment it is yes - which is
 * the case worth being quick about, since a machine that has just dropped to a
 * console is about to be read.
 */
function watchForTextAgain() {
  const wanted = textPreferred.value && !textView.value && !selectingText.value;
  if (textRetryId) {
    window.clearTimeout(textRetryId);
    textRetryId = 0;
  }
  if (!wanted) {
    textHits = 0;
    textRetryEvery = TEXT_RETRY_MS;
    return;
  }
  textRetryId = window.setTimeout(() => {
    textRetryId = 0;
    void (async () => {
      /* The resolution alone can rule it out, and that check costs nothing -
         it is already in the status this page polls anyway. */
      if (textModeLikely.value && !paused.value && (await refreshScreenText())) {
        textRetryEvery = TEXT_RETRY_MS;
        if (++textHits >= TEXT_HITS_BEFORE_RETURNING) {
          textHits = 0;
          if (await enterTextView(true)) return;
        }
      } else {
        textHits = 0;
        textRetryEvery = Math.min(textRetryEvery * 2, TEXT_RETRY_MAX_MS);
      }
      watchForTextAgain();
    })();
  }, textRetryEvery);
}

/* The target left text behind - booted, or changed mode. The layer would then
   be characters from a screen that is gone, laid over a picture. The preference
   is untouched: the picture is what this screen is, not what the operator asked
   for, and the next text screen brings the characters back. */
watch(textModeLikely, (still) => {
  if (!still && selectingText.value) void toggleSelectText();
  if (!still && textView.value) leaveTextView();
  if (still) {
    /* A mode change is news, so it earns a fresh look rather than whatever the
       back-off had grown to while the last screen was a picture. */
    textRetryEvery = TEXT_RETRY_MS;
    watchForTextAgain();
  }
});
const paused = ref(false);
/* Set while a firmware image is being handed to the device: the stream gives up
   its socket and the device's attention until the update is done. Kept apart
   from `paused` so it neither flips the pause button nor survives the update. */
const updateHoldsStream = ref(false);
/* The screen stays on while there is a picture to watch. */
useWakeLock(computed(() => Boolean(status.value?.signal) && !paused.value && !updateHoldsStream.value));
/* Which connection pill has its detail popover open (tap to toggle). Touch has
   no hover, so the pill title is shown on tap instead. */
const connDetail = ref<string | null>(null);
const theme = ref<"dark" | "light">("dark");
const surface = ref<HTMLElement | null>(null);
const screenView = ref<InstanceType<typeof ScreenView> | null>(null);

const engageMode = computed(
  () => (enumName(schema.value, values.value, "ptr_engage") as "click" | "hover" | "anywhere") ?? "click",
);
const pointerMode = computed(
  () =>
    (enumName(schema.value, values.value, "mouse_mode") as "absolute" | "relative") ??
    "absolute",
);
const invertScroll = computed(() => Boolean(values.value.scroll_inv));
const scrollSpeed = computed(() => Number(values.value.scroll_speed ?? 100) / 100);
/* Your own cursor over the picture while in control (absolute mode; relative
   hides it through pointer lock anyway). A PNG, which every browser can make
   a cursor from, and the plain arrow behind it if one still cannot. */
const DOT_CURSOR =
  "url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAABy0lEQVR42pWTP2tUURDFf3PvdZO4aKIoFiEBQWwMWMhWgoiCkDZfQCxSW9qk9SNExMJaAiJWChYWSiKoECyMf5CIRAJBWVx28+J7795jkX3ZJK4bnPLOnDvnnJmBASHJJBn/G5K8JLfvI9+vNvQBOzOLAG++aLQWcGbWBKIkMzMN6uwAskJXJT2WtCHpp6TFUroxUFYFLkvNSlIm6ckn6dF76fumJElF1D1JbmGhJ8cqzWYWs0KXhwPPX6wS55dQ+zceA2+kmSni9QvUYmQuBLtdYfYYNRy41SrQnVeoTIRjh7GxEaw+hH/wjrC8TvKem6tNjQFJkrmuMXH5K6NAY+kb1trCj9SgTBATOIMhj3v6AYCTp+qc75rpdhgc8jggZDmYgbTbn+23rAQBZtSqnDMzSXLnJmgBnxuTJG+kJPC23d07yAp08TQy6HRyVrr4VDEwMyu3cubH67iZKWIzI7Vz2Cxgo40aE+TXzuCBhyfqttY1sTfPnTEm7gbH7Nt1ePaRlJfQmMRNn4WUeN12TB+FJqA9S7V7QSTNSVpTL35Jui/peFU78IAAXq7oyGauS1mhKz86Gt+fP/CY/nFgf4HtACaVyTKz1K/uD3VVLWDZkR8uAAAAAElFTkSuQmCC) 8 8, default";
watchEffect(() => {
  const el = surface.value;
  if (!el) return;
  const style = enumName(schema.value, values.value, "ptr_cursor") ?? "arrow";
  const on = engaged.value && pointerMode.value === "absolute";
  el.style.cursor = !on || style === "arrow" ? "" : style === "dot" ? DOT_CURSOR : "none";
});

/* The strip of keys sent, in the bottom bar. */
const keysShown = computed(() => Boolean(values.value.ui_keys));
watchEffect(() => {
  keyEchoOn.value = keysShown.value;
  if (!keysShown.value) keyEcho.value = [];
});
/* Which side the rail and its panels sit on, from the ui_side setting. */
const uiRight = computed(() => enumName(schema.value, values.value, "ui_side") === "right");

/*
 * Touch mode: on a phone or tablet the desktop pointer mapping is unusable, so
 * the screen becomes a trackpad instead (see useTouch). Auto-detected from a
 * coarse pointer, but also a manual toggle - a laptop with a touchscreen can
 * want either. The keyboard uses the target's own layout, like paste does.
 */
const touchMode = ref(false);
/* Pinch zoom, touch mode only: the trackpad pointer needs no mapping through it. */
const zoom = ref<Zoom>(NO_ZOOM);
watch(touchMode, (on) => {
  if (!on) zoom.value = NO_ZOOM;
});
/* The target's sound: off until asked for, remembered per browser. */
const soundOn = ref(localStorage.getItem("espkvm.sound") === "1");
watch(soundOn, (on) => {
  try {
    localStorage.setItem("espkvm.sound", on ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});
/* A click on the sound button while the browser holds the sound back starts
   it (the click is the gesture it waits for) instead of turning it off. The
   gesture handler runs first, so whether it was held is read on press. */
let soundWasHeld = false;
function soundPress() {
  soundWasHeld = soundOn.value && soundHeld.value;
}
function soundClick() {
  if (!soundWasHeld) soundOn.value = !soundOn.value;
  soundWasHeld = false;
}
/* The keyboard drawn on the page: closed until asked for, remembered per
   browser because someone who needs it usually needs it every time. */
const oskOpen = ref(localStorage.getItem("espkvm.osk") === "1");
watch(oskOpen, (open) => {
  try {
    localStorage.setItem("espkvm.osk", open ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});
/*
 * HDMI-CEC: who the source says it is. Read every 10 s while CEC runs - the
 * HDMI pill shows it, and the remote is offered only when somebody answers,
 * since a PC that does not speak CEC would leave a button that does nothing.
 */
const cecStatus = ref<CecStatus | null>(null);
let cecTimer: number | null = null;
async function readCec() {
  try {
    cecStatus.value = await getCec();
  } catch {
    /* the next reading will do */
  }
}
watch(
  () => Boolean(caps.value.cec?.active),
  (on) => {
    if (cecTimer !== null) clearInterval(cecTimer);
    cecTimer = null;
    cecStatus.value = null;
    if (!on) return;
    void readCec();
    cecTimer = window.setInterval(() => void readCec(), 10000);
  },
  { immediate: true },
);
onUnmounted(() => {
  if (cecTimer !== null) clearInterval(cecTimer);
});
const cecSource = computed(() => {
  const st = cecStatus.value;
  if (!st?.running) return null;
  return st.devices.find((d) => d.la === st.target) ?? st.devices[0] ?? null;
});

/*
 * Profiles the console offers. On a new device it asks once what the device
 * will be plugged into; later, a device that names itself and has a preset but
 * no profile gets a line offering one. Both answers are kept on the device.
 */
const welcomeClosed = ref(false);
/* Not for the viewer: it cannot save the answers, so they would come back on
   every load. */
const signedInToWatch = computed(() => Boolean(session.value?.viewOnly));
const showWelcome = computed(
  () => !!profiles.value?.welcome && !welcomeClosed.value && !signedInToWatch.value,
);
/*
 * Then what the device can do (ui/tour.ts): right after the question on a new
 * device, on its own on a device updated from before it, and again after an
 * update that adds a feature to it. Settings -> System opens it any time. A
 * button to a panel (on a phone) or to the picture folds it into a small
 * button until that is closed.
 */
const firmwareVersion = computed(() => system.value?.version ?? "");
/* Only what this board has: a new feature it lacks is no reason to come up. */
const tourList = computed(() => TOUR_FEATURES.filter((f) => featureShown(f, caps.value)));
const tourDueNow = computed(
  () =>
    Object.keys(caps.value).length > 0 &&
    tourDue(tourList.value, profiles.value?.tourSeen, firmwareVersion.value),
);
const tourFresh = computed(() =>
  newSince(tourList.value, profiles.value?.tourSeen ?? "", firmwareVersion.value).map((f) => f.title),
);
const tourClosed = ref(false);
const tourAgain = ref(false);
const welcomeSeenHere = ref(false);
watch(showWelcome, (on) => {
  if (on) welcomeSeenHere.value = true;
});
const showTour = computed(
  () =>
    !showWelcome.value &&
    (tourAgain.value || (tourDueNow.value && !tourClosed.value && !signedInToWatch.value)),
);
const tourStep = computed(() => {
  if (tourAgain.value) return "";
  if (welcomeSeenHere.value) return t("Step 2 of 2");
  return tourFresh.value.length ? t("New in {version}", { version: firmwareVersion.value.replace(/^v\.?/, "") }) : "";
});
const tourFoldedBy = ref<"" | "panel" | "select">("");
function closeTour() {
  tourAgain.value = false;
  tourClosed.value = true;
  tourFoldedBy.value = "";
  const seen = profiles.value?.tourSeen;
  if (seen !== undefined && firmwareVersion.value && seen !== firmwareVersion.value) {
    dismissAsk({ tour: firmwareVersion.value }).catch(() => {});
  }
}
function openTour() {
  settingsOpen.value = false;
  tourFoldedBy.value = "";
  tourAgain.value = true;
}
function tourPanel(id: Exclude<PanelId, null>) {
  panel.value = id;
  if (window.matchMedia("(max-width: 640px)").matches) tourFoldedBy.value = "panel";
}
function tourSelect() {
  if (!selectingText.value) void toggleSelectText();
  tourFoldedBy.value = "select";
}
watch(panel, (id) => {
  if (!id && tourFoldedBy.value === "panel") tourFoldedBy.value = "";
});
watch(selectingText, (on) => {
  if (!on && tourFoldedBy.value === "select") tourFoldedBy.value = "";
});
/* A section, and a group in it, to open Settings at, from the overview. */
const settingsSection = ref("");
const settingsGroup = ref("");
const settingsKey = ref("");
function openSettingsAt(section: string, group: string, key = "") {
  settingsSection.value = section;
  settingsGroup.value = group;
  settingsKey.value = key;
  settingsOpen.value = true;
}
watch(settingsOpen, (open) => {
  if (!open) {
    settingsSection.value = "";
    settingsGroup.value = "";
    settingsKey.value = "";
  }
});
const suggestLater = ref("");
const suggested = computed(() => {
  const id = profiles.value?.suggest;
  if (!id || id === suggestLater.value || showWelcome.value || showTour.value) return null;
  return profiles.value?.presets.find((p) => p.id === id) ?? null;
});
const suggestBusy = ref(false);
/* The device settles on what is attached a moment after it shows up. */
let suggestTimer = 0;
watch(
  () => `${cecSource.value?.name ?? ""}|${cecSource.value?.vendor ?? ""}|${usbProbe.value?.os ?? ""}`,
  () => {
    clearTimeout(suggestTimer);
    suggestTimer = window.setTimeout(() => loadProfiles().catch(() => {}), 4000);
  },
);
onUnmounted(() => clearTimeout(suggestTimer));
async function makeSuggested() {
  const p = suggested.value;
  if (!p) return;
  suggestBusy.value = true;
  try {
    const list = await createProfile(p.id);
    values.value = await loadValues();
    if (
      list.reboot &&
      confirm(t("Some settings of this profile apply after a restart (the gamepad, the EDID). Restart now?")) &&
      (await runRestart(t("Restarting the device"), restartDevice, { kind: "manual" }))
    ) {
      location.reload();
    }
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
  } finally {
    suggestBusy.value = false;
  }
}
async function declineSuggested() {
  const p = suggested.value;
  if (!p) return;
  try {
    await dismissAsk({ preset: p.id });
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
  }
}

/* The HDMI-CEC remote floats like the keyboard and opens from beside it. */
const remoteOpen = ref(localStorage.getItem("espkvm.rc") === "1");
watch(remoteOpen, (open) => {
  try {
    localStorage.setItem("espkvm.rc", open ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});
/* The gamepad window, offered only while the device really shows a pad over USB
   (Settings -> Input -> Gamepad, from the next restart). */
const gamepadOpen = ref(localStorage.getItem("espkvm.gp") === "1");
watch(gamepadOpen, (open) => {
  try {
    localStorage.setItem("espkvm.gp", open ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});
const usbPad = computed(() => !!system.value?.usbPad);
const moreOpen = ref(false);
/* The target's serial console, offered once the device has its port up. */
const serialOpen = ref(localStorage.getItem("espkvm.ser") === "1");
watch(serialOpen, (open) => {
  try {
    localStorage.setItem("espkvm.ser", open ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});
const serialReady = computed(() => Boolean(caps.value.serial?.available));
/* ESP-KVM Tools on the target, offered once the device has its port up. */
const toolsOpen = ref(localStorage.getItem("espkvm.tools") === "1");
watch(toolsOpen, (open) => {
  try {
    localStorage.setItem("espkvm.tools", open ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});
const toolsReady = computed(() => Boolean(system.value?.tools?.port));
/* The device's own log, live; opened from the diagnostics popup. */
const logOpen = ref(false);
/* The target's log over the network (netconsole), once the receiver is on. */
const netlogOpen = ref(false);
const netlogReady = computed(() => Boolean(caps.value.netlog?.available));
/* The gamepad drawn over the picture: the engage prompt would sit on its
   controls, and a press on the pad takes control anyway. */
/* GamepadPanel says which look it opened with; overlay is its default. */
const padLook = ref<"window" | "overlay">("overlay");
const padOverlay = computed(() => gamepadOpen.value && !!system.value?.usbPad && padLook.value === "overlay");

/* Touch trackpad speed, driven by the same "Relative sensitivity" slider as the
   desktop relative pointer. A finger crosses a small phone screen but has to
   move the cursor across a large target, so 100% maps to a healthy 4x base (the
   old fixed 1.6 felt glued down); the slider's 10-400% then tunes it from
   precise to very fast. Acceleration in useTouch adds more on quick flicks. */
const touchSensitivity = computed(() => (Number(values.value.mouse_sens ?? 100) / 100) * 4);
/* Full screen without the bars (ui/immersive.ts), when Settings -> UI says so. */
const fsHideBars = computed(() => values.value.ui_fs_hide !== false);
const { immersive, barsShown, show: showBars } = useImmersive({ enabled: fsHideBars, engaged });
useRotateFullscreen({ enabled: computed(() => values.value.ui_fs_rotate !== false) });
/* Settings -> UI -> which controls are shown (see ui/features.ts). */
watchEffect(() => setUiHidden(String(values.value.ui_hidden ?? "")));
/* Settings -> UI -> Vibration on a phone. */
watchEffect(() =>
  setHaptic(
    enumName(schema.value, values.value, "ui_haptic_level") ?? undefined,
    values.value.ui_haptic_keys !== false,
    values.value.ui_haptic_pad !== false,
  ),
);
const layout = computed(() => enumName(schema.value, values.value, "kbd_layout") ?? DEFAULT_LAYOUT);
/* The operator's own keyboard differs from the paste layout: say so once per
   layout. Input -> Paste text offers the switch; the setting never changes by
   itself, because the target's layout is what counts. */
watch([operatorLayout, layout], ([mine, paste]) => {
  if (!mine || mine === paste || !schema.value.length || !layoutHintWanted(mine, "told")) return;
  markLayoutHint(mine, "told");
  toast.info(
    t(
      "Your keyboard looks like {mine}, paste types {paste}. " +
        "If the target has the same layout as you, switch it under Input, Paste text.",
      { mine: LAYOUTS[mine].label, paste: LAYOUTS[paste]?.label ?? paste },
    ),
  );
});

/* The medium the target sees now, for the dot on the disc button. */
const mediumIn = computed(() =>
  values.value.msc_enable && storage.value?.active ? storage.value.active : "",
);

/* The target is off by its own power LED and sends no picture: offer the
   power button right on the black screen. */
const targetOff = computed(
  () =>
    !signedInToWatch.value &&
    !!system.value?.atx?.enabled &&
    !!system.value.atx.known &&
    !system.value.atx.on &&
    status.value?.signal === false,
);
const powering = ref(false);
async function powerOnFromScreen() {
  powering.value = true;
  try {
    await powerClick();
    toast.info(t("Power button pressed"));
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
  } finally {
    window.setTimeout(() => (powering.value = false), 5000);
  }
}

/* Buttons pinned to the bar from the Input panel. */
const quickItems = computed(() => (signedInToWatch.value ? [] : parseQuick(values.value.quick_json)));
/* The target's OS: the setting, or what USB enumeration suggested. */
const targetOs = computed(() => {
  const choice = enumName(schema.value, values.value, "target_os") ?? "auto";
  return choice === "auto" ? (usbProbe.value?.os ?? "unknown") : choice;
});
const quickBusy = ref<string | null>(null);
async function pressQuick(q: QuickItem) {
  if (quickBusy.value) return;
  quickBusy.value = q.t + q.v;
  try {
    await runQuick(q, {
      control: input.control,
      layout: layout.value,
      typeDelay: Math.max(1, Number(values.value.type_delay) || 8),
      os: targetOs.value,
      macros: loadMacros(values.value.macros_json),
      runRunbook,
    });
    if (q.t === "runbook") toast.info(t("Runbook {name} started", { name: q.v }));
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
  } finally {
    quickBusy.value = null;
  }
}

const input = useInput({
  engaged,
  engageMode,
  pointerMode,
  invertScroll,
  scrollSpeed,
  surface,
  fit,
  touchActive: touchMode,
  escToTarget: computed(() => keyLockOn.value),
  onEsc,
  onDisengage: () => (engaged.value = false),
});

watch(() => input.target.value.usbVideo, (usingUsb) => {
  usbCaptureActive.value = Boolean(usingUsb);
  if (ready.value) void loadCapabilities().then((c) => (caps.value = c)).catch(() => {});
  if (usingUsb) {
    selectingText.value = false;
    leaveTextView();
    keepScreenTextFresh();
    applyScreenText(null);
    areaDrawing.value = false;
  }
}, { immediate: true });

/* Several screens on the target: see ptr_desk_w in the settings. The capture
   size is the screen's own size. */
const findingScreen = ref(false);
watchEffect(() => {
  const v = values.value;
  const deskW = Number(v.ptr_desk_w ?? 0);
  /* While the screen is being looked for the pointer must go uncorrected; the
     status poll would otherwise put the old window back mid-sweep. */
  if (findingScreen.value) {
    input.control.setDesktopWindow(null);
    return;
  }
  const st = status.value;
  input.control.setDesktopWindow(
    deskW > 0 && st && st.width > 0
      ? {
          deskW,
          deskH: Number(v.ptr_desk_h ?? 0),
          x: Number(v.ptr_scr_x ?? 0),
          y: Number(v.ptr_scr_y ?? 0),
          w: st.width,
          h: st.height,
        }
      : null,
  );
});

/* A stick as a mouse, both off until asked for: one-finger drags in touch
   mode, and a real controller on this computer (below). */
const stickSpeed = computed(() => Number(values.value.mouse_sens ?? 100) / 100);
const stickOn = ref(localStorage.getItem("espkvm.stick") === "1");
const padMouseOn = ref(localStorage.getItem("espkvm.padmouse") === "1");
/* Direct touch: the finger is the pointer, on the absolute mouse (useTouch). */
const touchDirect = ref(localStorage.getItem("espkvm.touch.direct") === "1");
watch(touchDirect, (on) => {
  try {
    localStorage.setItem("espkvm.touch.direct", on ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});
/* The touch remote floats over the picture, or sits as a bar under it. */
const showRemote = computed(
  () => touchMode.value && (!paused.value || textView.value) && !heldByOther.value,
);
/* A phone on its side: the docked touch bar stands beside the picture, not under it. */
const touchSide = useMedia(PHONE_SIDEWAYS);

const remoteProps = computed(() => ({
  control: input.control,
  layout: layout.value,
  os: targetOs.value,
  stick: stickOn.value,
  direct: touchDirect.value,
  /* In relative mode the port's mouse is relative: a tap could not land
     where the finger is. */
  canDirect: pointerMode.value !== "relative",
  consoleKeyboard: values.value.ui_touch_kbd !== 1,
  consoleKeyboardOpen: oskOpen.value,
  docked: remoteDocked.value,
}));
const remoteDocked = ref(localStorage.getItem("espkvm.touch.docked") === "1");
watch([stickOn, padMouseOn, remoteDocked], ([stick, pad, docked]) => {
  try {
    localStorage.setItem("espkvm.stick", stick ? "1" : "0");
    localStorage.setItem("espkvm.padmouse", pad ? "1" : "0");
    localStorage.setItem("espkvm.touch.docked", docked ? "1" : "0");
  } catch {
    /* a private window; it just will not be remembered */
  }
});

const { stickAt, loupe } = useTouch({
  surface,
  control: input.control,
  active: touchMode,
  invertScroll,
  scrollSpeed,
  sensitivity: touchSensitivity,
  zoom,
  fit,
  stick: stickOn,
  stickSpeed,
  direct: computed(() => touchDirect.value && pointerMode.value !== "relative"),
  mapAbs: (pt) => input.mapToTarget(pt),
  onThreeUp: () => window.dispatchEvent(new Event("espkvm:keyboard")),
});

/* Another browser is driving this target. Input from here is ignored until the
   operator takes control, so say so instead of leaving a dead pointer. */
/* Signed in as the viewer: control can never be had here. Treated like the
   held case everywhere input is guarded, with its own words. */
const viewOnly = computed(
  () => input.controlState.value === "viewonly" || Boolean(session.value?.viewOnly),
);
const heldByOther = computed(() => input.controlState.value === "held" || viewOnly.value);
const NO_CONTROL_TEXT = computed(() =>
  viewOnly.value
    ? t("This sign-in can only watch")
    : t("Another session is in control; take control first"),
);

/* A real controller as a mouse; it gives way to the gamepad window, which
   sends it to the target as a pad. */
const padToPad = computed(() => gamepadOpen.value && usbPad.value);
/* Whether the rail has any floating window to offer, for its separator. */
const railWindows = computed(
  () =>
    serialReady.value ||
    toolsReady.value ||
    netlogReady.value ||
    (!signedInToWatch.value && (Boolean(cecSource.value) || usbPad.value)),
);
const padMouse = usePadMouse({
  control: input.control,
  active: computed(() => padMouseOn.value && !padToPad.value && !heldByOther.value),
  speed: stickSpeed,
  invertScroll,
});
/* Losing control while engaged would strand a captured keyboard doing nothing. */
watch(heldByOther, (held) => {
  if (held) engaged.value = false;
});
/*
 * The same for a session that ends under a captured keyboard. The login screen
 * replaces the console, but useInput lives up here and its window listeners do
 * not go with it: every keystroke would still be swallowed and sent to the
 * target, so the password cannot be typed into the form that just appeared.
 * Esc would have released it, which is no way to find out.
 */
watch([locked, mustChange], ([lock, change]) => {
  if (lock || change) engaged.value = false;
});
/* The whole-way delay, from the Video readout: see ui/latency.ts. */
const latencyMsg = ref<(() => string) | null>(null);
const latencyText = computed(() => latencyMsg.value?.() ?? null);
const measuringLatency = ref(false);
async function measureDelay() {
  const canvas = pictureOf(surface.value);
  if (!canvas) {
    latencyMsg.value = () => t("There is no picture to watch yet");
    return;
  }
  if (padAlone.value) {
    latencyMsg.value = () => t("The target sees {pad} only - no mouse to move", { pad: padAloneLabel.value });
    return;
  }
  if (heldByOther.value) {
    latencyMsg.value = () => NO_CONTROL_TEXT.value;
    return;
  }
  /* Always: the console assumes control is its own until told otherwise, and
     the device drops input from a session that is not in control. */
  input.control.takeControl();
  measuringLatency.value = true;
  try {
    /* A moment to let go of the mouse: a hand on it moves the pointer too. */
    for (let s = 5; s > 0; s--) {
      latencyMsg.value = () => t("Starting in {n} - hands off the mouse", { n: s });
      await new Promise((r) => setTimeout(r, 1000));
    }
    const r = await measureLatency(input.control, canvas, (n, of) => {
      latencyMsg.value = () => t("Measuring {n} of {total}...", { n, total: of });
    });
    latencyMsg.value = () =>
      t("{median} ms ({min}-{max}; each: {samples})", {
        median: r.median,
        min: r.min,
        max: r.max,
        samples: r.samples.join(", "),
      });
  } catch (err) {
    latencyMsg.value = () =>
      err instanceof Error ? err.message.charAt(0).toUpperCase() + err.message.slice(1) : t("Could not measure");
  } finally {
    measuringLatency.value = false;
  }
}

/*
 * A gamepad-only USB mode leaves the target with no keyboard and no mouse. That
 * is right for a Switch, and baffling once the device is plugged into a
 * computer again - the pointer simply does not move. Say so where it shows.
 */
const padAlone = computed(() => {
  const name = enumName(schema.value, values.value, "usb_pad") ?? "";
  if (name === "xbox") return "xbox"; /* the original Xbox pad is always alone */
  return name.endsWith("_alone") ? name.replace("_alone", "") : null;
});
const padAloneLabel = computed(() =>
  padAlone.value === "xinput"
    ? t("an Xbox 360 gamepad")
    : padAlone.value === "xbox"
      ? t("an original Xbox gamepad")
      : t("a Switch gamepad"),
);
/* A device profile that set it meant it: no banner then. Otherwise it can be
   closed for this visit. */
const padAloneDismissed = ref(false);
const showPadAlone = computed(
  () => !!padAlone.value && !padAloneDismissed.value && !ownValue(profiles.value, "usb_pad"),
);
const bringingBack = ref(false);
async function bringBackKeyboard() {
  const back = padAlone.value === "xbox" ? "off" : padAlone.value;
  const index = enumIndex(schema.value, "usb_pad", back ?? "off");
  if (index === null) return;
  bringingBack.value = true;
  try {
    values.value = await saveSettings({ usb_pad: index });
    await runRestart(t("Restarting with the keyboard and mouse"), restartDevice, { kind: "manual" });
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : t("the device would not take that"));
  } finally {
    bringingBack.value = false;
  }
}

/*
 * A screen that went dark after idling sends no HDMI at all, and the console
 * then shows "No signal" for a machine that is fine. One nudge of the mouse -
 * a pixel there and back, so the pointer ends where it was - wakes it. Done
 * once by itself when the console opens to no signal, and on the button.
 */
function wakeTarget(auto: boolean) {
  if (padAlone.value) return;
  if (heldByOther.value) {
    if (!auto) toast.info(viewOnly.value ? NO_CONTROL_TEXT.value : t("Another session is in control; take control to wake the target"));
    return;
  }
  input.control.mouseRelative(0, 1, 0);
  setTimeout(() => input.control.mouseRelative(0, -1, 0), 60);
  if (!auto) toast.info(t("Nudged the mouse - a dark screen should wake in a few seconds"));
}
/* The USB wake signal, for a target that is off or asleep. Asks the device, not
   the input channel: it has to go out while the target's USB is not running. */
async function usbPowerOn() {
  if (signedInToWatch.value) {
    toast.info(NO_CONTROL_TEXT.value);
    return;
  }
  try {
    toast.info(t(USB_POWER_TEXT[await powerOnUsb()]));
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
  }
}
let wokeOnOpen = false;
let noSignalSince = 0;
watch(
  () => status.value?.signal,
  (sig) => {
    if (sig !== false) {
      noSignalSince = 0;
      return;
    }
    if (wokeOnOpen) return;
    if (!noSignalSince) noSignalSince = Date.now();
    setTimeout(() => {
      if (!wokeOnOpen && status.value?.signal === false && Date.now() - noSignalSince >= 3000) {
        wokeOnOpen = true;
        wakeTarget(true);
      }
    }, 3100);
  },
  { immediate: true },
);

const hasWorker = "serviceWorker" in navigator;
async function openWithoutCopy() {
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* nothing to drop: the reload alone */
  }
  location.reload();
}

/* Several screens: find where the captured one sits, and save it. */
async function findThisScreen(progress: (t: string) => void): Promise<string> {
  const canvas = pictureOf(surface.value);
  if (!canvas) return t("There is no picture to watch yet");
  if (padAlone.value) return t("The target sees {pad} only - no mouse to move", { pad: padAloneLabel.value });
  if (heldByOther.value) return NO_CONTROL_TEXT.value;
  /* Always: the console assumes control is its own until told otherwise, and
     the device drops input from a session that is not in control. */
  input.control.takeControl();
  /* Sweep in the target's own coordinates, not through the current setting. */
  findingScreen.value = true;
  try {
    for (let s = 5; s > 0; s--) {
      progress(t("Starting in {n} - hands off the mouse", { n: s }));
      await new Promise((r) => setTimeout(r, 1000));
    }
    const win = await findScreen(input.control, canvas, (n, of) => progress(t("Looking {n} of {total}...", { n, total: of })));
    const next = win
      ? { ptr_desk_w: win.deskW, ptr_desk_h: win.deskH, ptr_scr_x: win.x, ptr_scr_y: win.y }
      : { ptr_desk_w: 0, ptr_desk_h: 0, ptr_scr_x: 0, ptr_scr_y: 0 };
    values.value = await saveSettings(next);
    return win
      ? t("Found: desktop {w}x{h}, this screen at {x}, {y}. Saved.", { w: win.deskW, h: win.deskH, x: win.x, y: win.y })
      : t("This is the target's only screen - nothing to correct.");
  } catch (err) {
    const m = err instanceof Error ? err.message : t("could not find the screen");
    return m.charAt(0).toUpperCase() + m.slice(1);
  } finally {
    /* The watch puts the saved window back. */
    findingScreen.value = false;
  }
}

function takeControl() {
  input.control.takeControl();
}

/* What is actually being encoded, not what was asked for: an encoder that
   fails to start falls back, and the status bar should show the truth. */
const codec = computed(
  () => status.value?.codec || enumName(schema.value, values.value, "vid_codec") || "-",
);
const online = computed(() => status.value !== null);
/* Whether frames arrive, from the video widget: the "Online" dot pulses while
   they do and turns amber when the device sends but nothing reaches the tab. */
const liveness = ref<Liveness>("unknown");
const livePulse = ref(0);
function onLiveness(l: Liveness) {
  liveness.value = l;
  if (l === "live") livePulse.value++;
}
watch(online, (on) => {
  if (!on) {
    liveness.value = "unknown";
  }
});
function onlineTitle(l: Liveness): string {
  switch (l) {
    case "live":
      return t("The device answers, and frames are arriving");
    case "still":
      return t("The device answers. The target's screen is not changing, so it sends next to nothing");
    case "stalled":
      return t("The device answers and sends frames, but none reach this tab. It reconnects by itself, or reload the page.");
    default:
      return t("The device answers");
  }
}

/* The tab says which device this is, and when it is unreachable or has no picture. */
watchEffect(() => {
  document.title = pageTitle({
    host: system.value?.net?.hostname,
    online: online.value,
    signal: status.value?.signal,
  });
});

/*
 * H.264 is not on every board, and the device says so rather than the console
 * guessing: the same reason the settings form gives, in the same words.
 */
const h264Blocked = computed(() => {
  const setting = schema.value.find((entry) => entry.key === "vid_codec");
  if (!setting) return t("this firmware does not offer a codec choice");
  const blocked = settingBlockedReason(setting, caps.value);
  if (blocked) return t(blocked);
  return setting.choices?.includes("h264") ? null : t("this board has no H.264 encoder");
});

/*
 * Recordings and HDMI screenshots go to the device's microSD card.
 */
const record = computed(() => status.value?.record ?? null);
/* Bumped whenever a file lands on the card, so an open list refreshes itself. */
const capturesChanged = ref(0);
const recordBusy = ref(false);
const shotBusy = ref(false);

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

async function toggleRecording() {
  if (recordBusy.value) return;
  recordBusy.value = true;
  try {
    if (record.value?.on) {
      const r = await stopRecording();
      toast.info(r.timelapse ? t("Timelapse saved to {file}", { file: r.file }) : t("Recording saved to {file}", { file: r.file }));
    } else {
      await startRecording();
    }
    status.value = await loadVideoStatus();
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
  } finally {
    recordBusy.value = false;
  }
}

/* A recording can also end on its own - the card filled up or was pulled out.
   The operator did not ask for that, so say it. */
watch(
  () => record.value?.on,
  (on, was) => {
    const r = record.value;
    if (was && !on) capturesChanged.value++;
    if (was && !on && r && r.stopped && r.stopped !== "stopped by the operator" &&
        r.stopped !== "the clip is complete") {
      toast.error(t("Recording stopped: {reason}. Saved to {file}", { reason: t(r.stopped), file: r.file }));
    }
  },
);

async function refreshStatus() {
  try {
    status.value = await loadVideoStatus();
  } catch {
    /* the next poll gets it */
  }
}

/* The tab's icon follows the device too, for a console left in the background. */
const favicon = createFavicon();
watchEffect(() => {
  const u = input.updateState.value;
  const updating = restartWatch.active || (!!u && u.phase !== "failed");
  favicon.set(
    faviconState({
      online: online.value,
      signal: status.value?.signal,
      targetOff: targetOff.value,
      recording: !!record.value?.on,
      update: updating ? (u && u.phase !== "restarting" ? (u.phase === "verifying" ? 100 : u.percent) : null) : undefined,
    }),
  );
});
onUnmounted(() => favicon.stop());

/*
 * The device is updating itself, and this console did not ask for it. The one
 * that did has its own splash; this is for everybody else, who would otherwise
 * watch the picture stop for no visible reason.
 */
const othersUpdate = computed(() => {
  const u = input.updateState.value;
  /* Not while this console is doing the updating itself: it has its own splash.
     And not once the session has ended - the sign-in page is the answer then,
     not a notice about a restart that already happened. */
  if (!u || restartWatch.active) return null;
  if (session.value?.required && !session.value.authenticated) return null;
  if (u.phase === "failed") {
    return { title: t("The update failed"), line: t("The device kept the firmware it was running."), percent: null };
  }
  if (u.phase === "restarting") {
    return { title: t("The device is restarting"), line: t("It was updated from another session. This page comes back on its own."), percent: null };
  }
  if (u.phase === "verifying") {
    return { title: t("Updating the device"), line: t("The image has arrived and is being checked."), percent: 100 };
  }
  return {
    title: t("Updating the device"),
    line: t("Someone is installing firmware from another session."),
    percent: u.percent,
  };
});

const clipBusy = ref(false);

/* "2:00", "45 s": how the clip button speaks about lengths. */
function span(seconds: number): string {
  return seconds >= 60 ? clock(seconds) : `${seconds} s`;
}

/* What the dashcam button says: what a press will do, what it is doing, or that
   the file is being made - so a first press is not a mystery. */
/* The bar's Capture button: whatever of screenshot, clip and record this
   firmware has and Settings -> UI has not hidden. */
const captureItems = computed(() => {
  if (signedInToWatch.value) return { shot: false, clip: false, rec: false };
  return {
    shot: (usbCaptureActive.value || status.value?.screenshotBlocked !== undefined) && uiShown("screenshot"),
    clip: Boolean(record.value && clipState.value) && uiShown("clip"),
    rec: Boolean(record.value) && uiShown("record"),
  };
});
const captureAny = computed(() => captureItems.value.shot || captureItems.value.clip || captureItems.value.rec);
const screenshotBlocked = computed(() => {
  if (!usbCaptureActive.value) {
    return status.value?.screenshotBlocked ? t(status.value.screenshotBlocked) : null;
  }
  if (updateHoldsStream.value) return t("Video paused for the update");
  if (paused.value) return t("Video paused");
  return screenView.value?.screenshotCanvas ? null : t("There is no picture to watch yet");
});
const screenshotLabel = computed(() => usbCaptureActive.value ? t("Download screenshot") : t("Screenshot"));
const screenshotTitle = computed(() =>
  usbCaptureActive.value ? screenshotLabel.value : t("Save a screenshot to the microSD card (SCREENSHOTS)"),
);
const textAny = computed(() => uiShown("select") || uiShown("copy"));

const clipState = computed(() => {
  const r = record.value;
  if (!r?.dashcam) return null;
  if (r.event) {
    return {
      label: t("Saving {time}", { time: clock(r.clipSecondsLeft ?? 0) }),
      title: t(
        "Saving a clip: recording {n} s more of the screen. Press again if something else happens - the clip gets longer and a chapter marks the moment.",
        { n: r.clipSecondsLeft ?? 0 },
      ),
      on: true,
    };
  }
  if (r.clipsConverting) {
    return {
      label: t("Preparing"),
      title: t("The clip is recorded and is being turned into an MP4. It appears in Recordings when ready."),
      on: true,
    };
  }
  return {
    label: t("Save clip"),
    title: t(
      "Dashcam: the device keeps the last {span} of the screen. Press to save them, and a little of what comes next, as a video in Recordings.",
      { span: span(r.prerollSeconds ?? 0) },
    ),
    on: false,
  };
});

/* A clip finished: say where it went. */
watch(
  () => record.value?.lastClip,
  (now, before) => {
    if (now && before !== undefined && now !== before) {
      toast.info(t("Clip saved: {file} - open it in Recordings", { file: now.slice(now.lastIndexOf("/") + 1) }));
      capturesChanged.value++;
    }
  },
);

async function clip() {
  if (clipBusy.value) return;
  clipBusy.value = true;
  try {
    const was = record.value?.event;
    const r = await saveClip();
    toast.info(
      was
        ? t("Marked in the clip being saved; it will run a little longer")
        : t("Saving a clip: the last {before} and the next {after}. It appears in Recordings when ready.", {
            before: span(r.prerollSeconds ?? 0),
            after: span(r.clipSecondsLeft ?? 0),
          }),
    );
    status.value = await loadVideoStatus();
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : String(err));
  } finally {
    clipBusy.value = false;
  }
}

async function screenshot() {
  if (shotBusy.value) return;
  if (screenshotBlocked.value) {
    toast.error(screenshotBlocked.value);
    return;
  }
  const usb = usbCaptureActive.value;
  shotBusy.value = true;
  try {
    if (usb) {
      const canvas = screenView.value?.screenshotCanvas;
      if (!canvas || !await downloadScreenshot(canvas)) toast.error(t("Could not download the screenshot"));
      return;
    }
    toast.info(t("Screenshot saved to {file}", { file: await takeScreenshot() }));
    capturesChanged.value++;
  } catch (err) {
    toast.error(usb
      ? t("Could not download the screenshot")
      : err instanceof Error ? t(err.message) : String(err));
  } finally {
    shotBusy.value = false;
  }
}

/*
 * Choosing a codec from the status bar writes the same setting the form does.
 * Text mode is turned off on the way: it hides the picture, so leaving it on
 * would make the choice look like it did nothing.
 */
async function setCodec(name: "mjpeg" | "h264") {
  const index = enumIndex(schema.value, "vid_codec", name);
  if (index === null) return;
  /*
   * Picking a codec no longer leaves the text view: the tick is a standing
   * preference and the codec is what the picture is made of when there is a
   * picture to show. They are answers to different questions, so choosing one
   * says nothing about the other.
   */
  try {
    values.value = await saveSettings({ vid_codec: index });
  } catch (err) {
    toast.error(err instanceof Error ? t(err.message) : t("the device would not take that codec"));
  }
}

/* Connection state for the footer icons: what is plugged in and live. "on" is
   lit, "idle" is present-but-inactive (HDMI cable up, no picture), "off" is
   nothing. */
type Conn = {
  id: "hdmi" | "usb-video" | "usb" | "sd" | "ethernet" | "wifi" | "ap" | "usbnet" | "vpn" | "mqtt" | "mem";
  title: string;
  state: "on" | "idle" | "off";
};

/* The network pill reflects the active link (Ethernet / WiFi station / hotspot),
   so its icon and label follow system.net.mode - and in "auto", whichever link
   carries traffic right now. */
function netPill(): Conn {
  const net = system.value?.net;
  const mode = net?.mode ?? "ethernet";
  if (mode === "auto") {
    if (net?.active === "wifi") {
      return {
        id: "wifi",
        title: t("WiFi - {ssid}, standing in for the cable", { ssid: net?.ssid || t("connected") }),
        state: "on",
      };
    }
    const backup = net?.wifiUp ? t("WiFi ready as the backup") : t("WiFi backup not connected");
    return {
      id: "ethernet",
      title: net?.up
        ? net?.mbps
          ? t("Ethernet - link up ({mbps} Mbps); {backup}", { mbps: net.mbps, backup })
          : t("Ethernet - link up; {backup}", { backup })
        : t("Ethernet - link down; {backup}", { backup }),
      state: net?.up ? "on" : "off",
    };
  }
  if (mode === "wifi") {
    const ssid = net?.ssid || t("connected");
    return {
      id: "wifi",
      title: net?.wifiUp
        ? net?.rssi
          ? t("WiFi - {ssid} ({rssi} dBm)", { ssid, rssi: net.rssi })
          : t("WiFi - {ssid}", { ssid })
        : t("WiFi - connecting"),
      state: net?.wifiUp ? "on" : "idle",
    };
  }
  if (mode === "ap") {
    const n = net?.apClients ?? 0;
    return {
      id: "ap",
      title: tn("Hotspot {ssid} - {n} client", "Hotspot {ssid} - {n} clients", n, { ssid: net?.ssid ?? "" }),
      state: "on",
    };
  }
  return {
    id: "ethernet",
    title: net?.up
      ? net?.mbps
        ? t("Ethernet - link up ({mbps} Mbps)", { mbps: net.mbps })
        : t("Ethernet - link up")
      : t("Ethernet - link down"),
    state: net?.up ? "on" : "off",
  };
}

function usbNetPill(): Conn | null {
  const net = system.value?.net;
  /* Like the HDMI pill, no state rather than a stale green one while the
     report predates the last loss of contact (usbNet.ts). */
  switch (usbNetView(net, online.value && systemFresh.value).pill) {
    case null:
      return null;
    case "unknown":
      return { id: "usbnet", title: t("USB network"), state: "off" };
    case "address":
      return { id: "usbnet", title: t("USB network - {ip}", { ip: net?.usb?.ip4 ?? "" }), state: "on" };
    case "waiting":
      return { id: "usbnet", title: t("USB network - waiting for an address from the target"), state: "idle" };
    case "off":
      return { id: "usbnet", title: t("USB network - the target has not turned the link on"), state: "off" };
    case "profile":
      return {
        id: "usbnet",
        title: t("USB network - off while profile \"{name}\" is active", { name: net?.usb?.leftOutBy ?? "" }),
        state: "off",
      };
    case "subnet":
      return {
        id: "usbnet",
        title: t("USB network - the target's address is on the same subnet as Ethernet or Wi-Fi: give its sharing another range"),
        state: "off",
      };
    case "range":
      return {
        id: "usbnet",
        title: t("USB network - the target gave an address in the tailnet's or the hotspot's range: give its sharing another one"),
        state: "off",
      };
  }
}

/* Switch the active link. net_mode is reboot-flagged, so this saves it and
   restarts; the device may come back on a different address. */
async function switchNet(mode: "ethernet" | "wifi" | "ap" | "auto") {
  connDetail.value = null;
  if (mode === system.value?.net?.mode) return;
  const name = { ethernet: "Ethernet", wifi: "WiFi", ap: t("the hotspot"), auto: t("Ethernet with WiFi as the backup") }[mode];
  if (!confirm(t("Switch the connection to {name}? The device restarts and may change address.", { name })))
    return;
  try {
    await saveSettings({ net_mode: { ethernet: 0, wifi: 1, ap: 2, auto: 3 }[mode] });
    const label = t("Switching to {name}", { name });
    /* A new network usually means a new address. By name it can still be found,
       unless the page is already open by name. */
    const host = system.value?.net?.hostname;
    const byName =
      host && location.hostname !== `${host}.local` ? `https://${host}.local/` : "";
    if (await runRestart(label, restartDevice, { kind: "network" }, { byName })) {
      location.reload();
    }
  } catch {
    toast.error(t("Could not switch the network"));
  }
}

/*
 * Install the Wi-Fi chip firmware this build carries. The device writes it,
 * then restarts on its own, so the kick waits for "done" and the restart watch
 * takes it from there. On a Wi-Fi-only board the console talks through that
 * same chip the whole time; it keeps working until the restart.
 */
async function installCoproc() {
  connDetail.value = null;
  const cp = system.value?.coproc;
  if (!cp) return;
  if (
    !confirm(
      t(
        "Install esp-hosted {version} into the Wi-Fi chip?\n\nThis is a test feature. It takes about a minute, then the device restarts. If it is cut off halfway, the chip keeps its old firmware. But if the new firmware does not start, Wi-Fi stops working and the chip has to be flashed by hand, over its own UART pins.\n\nYou do this at your own risk.",
        { version: cp.bundled },
      ),
    )
  )
    return;
  const kick = async () => {
    await updateCoproc();
    let written = false;
    for (let misses = 0; ; ) {
      await new Promise((r) => setTimeout(r, 1000));
      let st;
      try {
        st = (await loadSystemInfo()).coproc;
        misses = 0;
      } catch {
        /* Gone after the last write: that is the restart, not a failure. */
        if (written) return;
        if (++misses > 20) throw new Error(t("the device stopped answering"));
        continue;
      }
      if (!st || st.state === "done") return;
      if (st.percent >= 100) written = true;
      if (st.state === "failed") throw new Error(t(st.msg));
      watchStep("", `${t(st.msg)} ${st.percent}%`, { pct: st.percent });
    }
  };
  try {
    if (
      await runRestart(t("Updating the Wi-Fi chip"), kick, { kind: "coproc", to: cp.bundled })
    ) {
      location.reload();
    }
  } catch (e) {
    toast.error(t("Wi-Fi chip update: {error}", { error: (e as Error).message }));
  }
}

/* "auto" needs both links, so a board with no wired port does not offer it. */
const netModes = computed(() =>
  system.value?.net?.hasEth
    ? (["ethernet", "wifi", "ap", "auto"] as const)
    : (["ethernet", "wifi", "ap"] as const),
);

/* The network pill's popup is the whole network panel rather than a plain
   tooltip: how the device is connected, and every address it can be reached on. */
const isNetPill = computed(() =>
  ["ethernet", "wifi", "ap", "usbnet"].includes(connDetail.value ?? ""),
);

/* The USB pill's popup carries the one repair that belongs to it. */
const isUsbPill = computed(() => connDetail.value === "usb");

const replugging = ref(false);

/*
 * Ask the device to come back to the target as a new USB device. The case this
 * exists for: the device restarted under a target that stayed on, so the target
 * still holds a connection this side has forgotten and keystrokes go nowhere.
 * The device retries this by itself for the first minute after it boots; the
 * button is for every time after that, and it saves pulling the cable.
 */
async function replug() {
  if (replugging.value) return;
  replugging.value = true;
  try {
    await replugUsb();
    toast.info(t("Re-plugged - the target should pick the keyboard up in a moment"));
  } catch {
    toast.error(t("Could not re-plug USB"));
  } finally {
    replugging.value = false;
  }
}

/*
 * Every address worth knowing, in the order someone reaches for them: the name
 * first, because it is the one thing that survives a new lease; then IPv4; then
 * the IPv6 addresses the router handed out, most routable first.
 *
 * Each row says what the address is good for, because that decides whether it is
 * worth writing down. A global IPv6 address reaches the device from anywhere but
 * changes when the ISP rotates the prefix; a unique-local one only works inside
 * the site but survives that; a link-local one needs an interface suffix no
 * browser will supply, so it is shown and nothing more. The MAC is last: nobody
 * connects to it, but it is what a DHCP reservation is keyed on.
 */
type Addr = { label: string; value: string; note: string; url: string | null };

/* Built from the page's own scheme and port, so a link lands on the port that is
   actually answering rather than an assumed 443. */
function addrUrl(host: string): string {
  return `${location.protocol}//${host}${location.port ? `:${location.port}` : ""}/`;
}

const netAddrs = computed<Addr[]>(() => {
  const net = system.value?.net;
  const rows: Addr[] = [];
  if (net?.hostname) {
    rows.push({
      label: t("Name"),
      value: `${net.hostname}.local`,
      note: t("on this network"),
      url: addrUrl(`${net.hostname}.local`),
    });
  }
  /* The USB link's address reaches the device from the target only, so it says
     so, and it is left out while the report about it is stale (usbNet.ts). */
  const usb = usbNetView(net, online.value && systemFresh.value);
  if (net?.ip4 && usb.showMain) {
    const note = usb.mainIsUsb ? t("over the USB cable") : "";
    rows.push({ label: "IPv4", value: net.ip4, note, url: addrUrl(net.ip4) });
  }
  if (usb.ownRow) {
    rows.push({ label: "IPv4", value: usb.ownRow, note: t("over the USB cable"), url: addrUrl(usb.ownRow) });
  }
  if (net?.ip4Backup) {
    rows.push({
      label: "IPv4",
      value: net.ip4Backup,
      note: t("WiFi backup"),
      url: addrUrl(net.ip4Backup),
    });
  }
  for (const addr of net?.ipv6 ?? []) {
    const a = addr.toLowerCase();
    const linkLocal = a.startsWith("fe80:");
    /* fc00::/7 - the two prefixes that carry unique-local addresses. */
    const uniqueLocal = a.startsWith("fc") || a.startsWith("fd");
    rows.push({
      label: "IPv6",
      value: addr,
      note: linkLocal ? t("link-local") : uniqueLocal ? t("this site only") : t("global"),
      url: linkLocal ? null : addrUrl(`[${addr}]`),
    });
  }
  if (net?.mac) {
    rows.push({ label: "MAC", value: net.mac, note: t("for a DHCP reservation"), url: null });
  }
  return rows;
});

/* An IPv6 address is too long to retype and too long to read back over a phone
   call, so copying it is the only realistic way to use one. */
async function copyAddr(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.info(t("Copied"));
  } catch {
    /* The clipboard API is only available in a secure context, so this is what
       an operator on plain HTTP meets. */
    toast.error(t("Could not copy - select and copy it manually"));
  }
}

const conns = computed<Conn[]>(() => {
  const usbVideoActive = online.value && Boolean(input.target.value.usbVideo);
  const list: Conn[] = [
    usbVideoActive ? {
      id: "usb-video",
      title: t("USB screen sharing"),
      state: status.value?.signal ? "on" : "idle",
    } : {
      id: "hdmi",
      title: online.value
        ? status.value?.signal
          ? t("HDMI in - {w}x{h}", { w: status.value.width, h: status.value.height })
          : t("HDMI in - no signal")
        : t("HDMI in"),
      state: online.value ? (status.value?.signal ? "on" : "idle") : "off",
    },
    {
      id: "usb",
      /* Not attached splits in two, and they want opposite things done: a live
         bus means the target is there and has stopped listening, which a
         re-plug fixes; a dead one means its port has no power, which nothing on
         this end can reach. */
      title: !input.target.value.known
        ? t("USB - control channel down")
        : input.target.value.attached
          ? t("USB - the target sees the keyboard and mouse")
          : input.target.value.busAlive
            ? t("USB - the target is not taking the keyboard")
            : t("USB - no power on the target's port"),
      state: input.target.value.attached ? "on" : "off",
    },
    {
      id: "sd",
      title: storage.value?.mounted ? t("microSD card inserted") : t("no microSD card"),
      state: storage.value?.mounted ? "on" : "off",
    },
    netPill(),
  ];
  /* The network over the target's cable is a link of its own, next to the one
     the mode chose: shown whenever the setting has it on. */
  const usbNet = usbNetPill();
  if (usbNet) list.push(usbNet);
  /* One VPN pill, for whichever backend is active (they are mutually exclusive).
     Shown only when a VPN is on - a persistent grey icon would be noise. */
  const w = system.value?.wg;
  const ts = system.value?.ts;
  if (w?.enabled) {
    const where = w.address ? ` - ${w.address}` : "";
    list.push({
      id: "vpn",
      title: w.up
        ? `${w.awg ? "AmneziaWG" : "WireGuard"}${where}`
        : w.awg
          ? t("AmneziaWG - connecting to the peer")
          : t("WireGuard - connecting to the peer"),
      state: w.up ? "on" : "idle",
    });
  } else if (ts?.enabled) {
    const where = ts.address ? ` - ${ts.address}` : "";
    const peers = ts.peers ? ` (${tn("{n} peer", "{n} peers", ts.peers)})` : "";
    list.push({
      id: "vpn",
      title: ts.up ? `Tailscale${where}${peers}` : t("Tailscale - joining the tailnet"),
      state: ts.up ? "on" : "idle",
    });
  }
  /* Shown only when MQTT is turned on - a persistent grey icon would be noise
     for the majority who do not use Home Assistant. */
  const m = system.value?.mqtt;
  if (m?.enabled) {
    list.push({
      id: "mqtt",
      title: m.connected ? t("MQTT - connected to the broker") : t("MQTT - connecting to the broker"),
      state: m.connected ? "on" : "idle",
    });
  }
  /* Only while the device is short of memory: what it gave up to keep going. */
  const mem = status.value?.memLow;
  if (mem) {
    list.push({ id: "mem", title: memLowText(mem), state: "idle" });
  }
  return list;
});
/* A popup whose pill has gone (the USB network turned off, the VPN stopped)
   would stay open with no title and no pill to close it from. */
watch(conns, (list) => {
  if (connDetail.value && !list.some((c) => c.id === connDetail.value)) connDetail.value = null;
});

function memLowText(m: MemLow): string {
  const closed = m.closed
    ? ` ${tn(
        "It closed {n} connection that only carried requests, so a button may need a second press.",
        "It closed {n} connections that only carried requests, so a button may need a second press.",
        m.closed,
      )}`
    : "";
  return `${t("The device is low on memory ({kb} KB free).", { kb: m.freeKb })}${closed} ${t("The picture keeps going.")}`;
}

/* Say it once a time it happens, not on every poll. */
watch(
  () => Boolean(status.value?.memLow),
  (low) => {
    if (low) toast.error(t("The device is low on memory and gave up some connections. The picture keeps going."));
  },
);

let pollId = 0;
let systemPollId = 0;

/*
 * What became of the restart the console asked for before it reloaded.
 *
 * The reboot ends the session, so this runs on the far side of the sign-in
 * page and the note is the only thing that survived. It matters most when it
 * went wrong: an update that rolled back leaves the device running perfectly,
 * on the old firmware, and looks exactly like one that worked (issue #22).
 */
const restartOutcome = ref<{ bad: boolean; text: () => string } | null>(null);

/*
 * Update checks are off by default - a KVM may sit where nothing should reach
 * the internet - so a freshly flashed device never hears about fixes unless
 * someone goes looking for the switch. Ask once, in this browser, and take
 * "not now" for an answer.
 */
/*
 * On a board that rearranges H.264 frames on the CPU (the M5Stack Unit PoE-P4),
 * 1080p runs at about 5 fps: the capture alone fills most of the PSRAM's
 * bandwidth. MJPEG, or a 720p mode, is much faster there - say so once. The
 * bridge there holds its own EDID, so the mode is the target's to change.
 */
/* Another device holds this one's name: on the LAN mDNS made it name-2, on the
   tailnet Tailscale made it name-1. Dismissed per name, so a new clash shows. */
const NAME_TAKEN_KEY = "espkvm.nameTakenDismissed";
const nameTakenDismissed = ref("");
try {
  nameTakenDismissed.value = localStorage.getItem(NAME_TAKEN_KEY) ?? "";
} catch {
  /* no storage: it can be dismissed for this visit */
}
const nameTaken = computed(() => {
  const taken = system.value?.net?.nameTaken;
  const got = taken?.tailnet || taken?.lan || "";
  if (!got || got === nameTakenDismissed.value) return null;
  return { got, where: taken?.tailnet ? t("your tailnet") : t("this network") };
});
function dismissNameTaken() {
  const got = nameTaken.value?.got ?? "";
  nameTakenDismissed.value = got;
  try {
    localStorage.setItem(NAME_TAKEN_KEY, got);
  } catch {
    /* fine: gone for this visit */
  }
}

const SLOW_H264_KEY = "espkvm.slowH264Dismissed";
const slowH264Dismissed = ref(false);
try {
  slowH264Dismissed.value = localStorage.getItem(SLOW_H264_KEY) === "1";
} catch {
  /* no storage: show it, it can be dismissed for this visit */
}
const showSlowH264 = computed(() => {
  const st = status.value;
  return (
    !slowH264Dismissed.value &&
    !!st?.signal &&
    st.h264Cpu === true &&
    st.codec === "h264" &&
    st.width * st.height > 1280 * 720
  );
});
function dismissSlowH264() {
  slowH264Dismissed.value = true;
  try {
    localStorage.setItem(SLOW_H264_KEY, "1");
  } catch {
    /* fine: gone for this visit */
  }
}
const UPD_ASK_KEY = "espkvm.updAsked";
const updAskDismissed = ref(true);
try {
  updAskDismissed.value = localStorage.getItem(UPD_ASK_KEY) === "1";
} catch {
  /* no storage: keep quiet rather than ask on every load */
}
const showUpdAsk = computed(
  () =>
    !updAskDismissed.value &&
    Boolean(caps.value.ota?.available) &&
    "upd_check" in values.value &&
    !values.value.upd_check,
);
function dismissUpdAsk() {
  updAskDismissed.value = true;
  try {
    localStorage.setItem(UPD_ASK_KEY, "1");
  } catch {
    /* nothing to remember it in */
  }
}
async function enableUpdateChecks() {
  try {
    values.value = await saveSettings({ upd_check: true });
    dismissUpdAsk();
    toast.info(t("Update checks are on"));
  } catch {
    toast.error(t("Could not turn update checks on"));
  }
}

/*
 * This console installed an update on trial and asked to keep it once it got
 * back in: reaching the device again through the same network, VPN and TLS is
 * the proof the trial waits for.
 */
function trialKept() {
  if (system.value) system.value = { ...system.value, trialSeconds: 0 };
}

async function keepOwnUpdate(version: string) {
  try {
    await keepUpdate();
    trialKept();
    restartOutcome.value = {
      bad: false,
      text: () => t("The device is running {version}. This console reached it again, so the update is kept.", { version }),
    };
  } catch {
    /* The banner still offers it by hand. */
  }
}

function reportRestart(version: string, coprocFw?: string, trialSeconds = 0) {
  const note = takeRestart();
  if (!note) return;
  if (note.kind === "coproc") {
    restartOutcome.value =
      coprocFw === note.to
        ? { bad: false, text: () => t("The Wi-Fi chip runs esp-hosted {version}.", { version: coprocFw ?? "" }) }
        : {
            bad: true,
            text: () =>
              t("The Wi-Fi chip reports {got}, not {want}. It kept its old firmware.", {
                got: coprocFw || t("no version"),
                want: note.to ?? "",
              }),
          };
    return;
  }
  if (note.kind === "update" || note.kind === "slot") {
    if (note.to && version && note.to !== version) {
      restartOutcome.value = {
        bad: true,
        text: () =>
          t("The device came back on {version}, not {want}. The new image did not start, so it went back to the one that works.", {
            version,
            want: note.to ?? "",
          }),
      };
      return;
    }
    restartOutcome.value = { bad: false, text: () => t("The device is running {version}.", { version }) };
    if (note.trial === "auto" && trialSeconds > 0) void keepOwnUpdate(version);
    return;
  }
  restartOutcome.value = { bad: false, text: () => t("The device restarted and is back.") };
}

function reloadConsole() {
  /* "/" is served no-cache with a version ETag and the service worker is
     network-first for navigations, so a plain reload fetches the current
     console. */
  window.location.reload();
}

async function startConsole() {
  let bootVersion: string | undefined;
  /*
   * Whatever the device last said about updating itself belongs to the session
   * that has just ended. It is only hidden while signed out, not dropped, and
   * the timer that would drop it does not run in a tab the browser has frozen -
   * so a console left open overnight signed back in under "The device is
   * restarting", over a picture that was plainly live. Reported 2026-09-21.
   */
  input.updateState.value = null;
  /* The keyboard socket waits for this point rather than opening with the page:
     before the sign-in the device refuses it, over and over. */
  input.control.start();
  /* Signed in just now, so in contact, whatever the video poll last met. */
  reports.started();
  try {
    const ask = reports.ask();
    const [s, v, c, sys] = await Promise.all([
      loadSchema(),
      loadValues(),
      loadCapabilities(),
      loadSystemInfo(),
    ]);
    schema.value = s.settings;
    sections.value = s.sections;
    values.value = v;
    caps.value = c;
    system.value = sys;
    reports.answer(ask);
    showUsbStatus();
    bootVersion = sys.version;
    reportRestart(sys.version, sys.coproc?.fw, sys.trialSeconds);
    ready.value = true;
    /* The preference is remembered, so a page opened on a BIOS should arrive as
       characters rather than after the first six seconds of the retry rhythm. */
    if (textPreferred.value) {
      void enterTextView(true);
    }
    watchForTextAgain();
  } catch (err) {
    /* A 401 here is a session that ended between the check and these loads:
       the sign-in form is the answer, not "cannot reach the device". */
    if (err instanceof Unauthorized) {
      session.value = await loadSession().catch(() => session.value);
      if (locked.value) return;
    }
    loadError.value = err instanceof Error ? err.message : String(err);
  }

  /* Telemetry is polled rather than pushed: one small request a second, and it
     keeps working when the control socket is down - exactly when the operator
     most wants to know what the device thinks. */
  let reachable = true;
  /* The device switches profiles by itself when another target is attached.
     The pointer mode and the desk geometry come from the values, so they are
     read again then, and the profile list with them. */
  let lastProfile: number | undefined;
  const followProfile = (id: number | undefined) => {
    if (id === undefined || id === lastProfile) return;
    const first = lastProfile === undefined;
    lastProfile = id;
    /* The list says which values the profile set itself (the gamepad banner
       asks); under Default there is nothing to know. */
    if (id !== 0 || profiles.value) loadProfiles().catch(() => {});
    if (first) return;
    loadValues()
      .then((v) => (values.value = v))
      .catch(() => {});
  };
  /* Backs off while the device is unreachable. A console that keeps asking
     once a second is not free: several tabs left open on a device that is
     rebooting, or refusing a certificate, turn into a load that makes it
     harder to reach - which is exactly the wrong direction. */
  let interval = 1000;
  const tick = async () => {
    try {
      const s = await loadVideoStatus();
      if (!reachable) {
        reachable = true;
        toast.info(t("Device is back"));
      }
      interval = 1000;
      reports.polled(true);
      showUsbStatus();
      status.value = s;
      recordVideo(s);
      followProfile(s.profile);
    } catch (err) {
      /* On every failure, not only when contact goes: the first poll can fail
         before there was any contact to lose (usbNet.ts). */
      reports.polled(false);
      showUsbStatus();
      if (err instanceof Unauthorized) {
        /* Not a network problem: the device is answering, it just does not
           know us any more. The sign-in form takes over (onSignedOut) -
           reporting "lost contact" here would send the operator looking for a
           fault that is not there. */
        status.value = null;
        if (locked.value) return;
        pollId = window.setTimeout(tick, interval);
        return;
      }
      status.value = null;
      recordVideo(null);
      interval = Math.min(interval * 2, 15000);
      /* Say it once. A console that silently freezes on the last frame is how
         an operator ends up typing into a machine that is not listening. */
      if (reachable) {
        reachable = false;
        toast.error(t("Lost contact with the device"));
      }
    }
    pollId = window.setTimeout(tick, interval);
  };
  void tick();

  if (DEMO) {
    clearInterval(demoAskId);
    demoAskId = window.setInterval(() => {
      const ask = (window as unknown as { __espkvmDemoAsk?: () => "media" | "select" | null })
        .__espkvmDemoAsk;
      demoAsk.value = ask ? ask() : null;
    }, 700);
  }

  /* System figures change slowly - temperature, uptime, free memory - but they
     do change, and a page left open for an hour showing the values it loaded
     with is worse than showing none. */
  clearInterval(systemPollId);
  systemPollId = window.setInterval(async () => {
    try {
      const ask = reports.ask();
      const sys = await loadSystemInfo();
      const answer = reports.answer(ask);
      if (answer === "drop") return;
      system.value = sys;
      showUsbStatus();
      /* Firmware updated under us? The embedded console is now out of date. */
      if (bootVersion && system.value.version && system.value.version !== bootVersion) {
        firmwareChanged.value = true;
      }
      usbProbe.value = await loadUsbProbe();
      storage.value = await loadImages();
    } catch {
      /* The video poll reports loss of contact, and handles being signed out. */
    }
  }, 10000);

  usbProbe.value = await loadUsbProbe().catch(() => null);
  storage.value = await loadImages().catch(() => null);
  /* The first-run question and an offer for what is attached come with it. */
  loadProfiles().catch(() => {});

  window.addEventListener("keydown", onGlobalKey);
  window.addEventListener("keydown", onPaletteKey, true);
  document.addEventListener("fullscreenchange", onFullscreenChange);
}

/* Any 401 means the session is gone (a reboot wipes them all). Ask the device
   until it answers: one failed question used to stop the polling and leave a
   console whose buttons all failed, with no sign-in form. */
let signedOutId = 0;
async function onSignedOut() {
  if (signedOutId || locked.value) return;
  signedOutId = -1;
  for (;;) {
    try {
      session.value = await loadSession();
      break;
    } catch {
      await new Promise((r) => (signedOutId = window.setTimeout(r, 2000)));
    }
  }
  signedOutId = 0;
  /* Still signed in (a stray 401): the polls carry on as they were. */
  if (!locked.value) return;
  clearTimeout(pollId);
  clearInterval(systemPollId);
  input.control.pause();
  status.value = null;
}

onMounted(async () => {
  window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
  installNoPagePull();
  installPagePin();
  installKeyboardInset();
  installTouchLabels();
  startLayoutGuess();
  document.documentElement.dataset.theme = theme.value;
  /* Start in touch mode on a device whose primary pointer is a finger. */
  if (window.matchMedia?.("(pointer: coarse)").matches) touchMode.value = true;
  try {
    session.value = await loadSession();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
    return;
  }
  if (!locked.value && !mustChange.value) {
    await startConsole();
  }
});

/* Signing in, or changing the password, both end with asking the device again
   rather than assuming what happened. If that question fails, say so: the
   sign-in has already worked, and leaving the login form up with no error is
   what makes an operator reload the page to get anywhere. */
async function onAuthenticated() {
  try {
    session.value = await loadSession();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
    return;
  }
  /* The sign-in worked and the device still says nobody is here: the session
     cookie never came back. Say that instead of showing the same empty form,
     which reads as "the password is wrong". */
  if (locked.value) {
    toast.error(t("Signed in, but the device did not get the session cookie back"));
    return;
  }
  if (!mustChange.value) await startConsole();
}

async function onPasswordChanged() {
  toast.info(t("Password changed - sign in again"));
  panel.value = null;
  try {
    session.value = await loadSession();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
  }
}

onUnmounted(() => {
  window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  clearTimeout(signedOutId);
  clearTimeout(pollId);
  clearInterval(systemPollId);
  clearTimeout(usbStatusTimer);
  clearInterval(screenTextPollId);
  clearTimeout(textRetryId);
  textStream?.stop();
  clearTimeout(textNudgeId);
  window.removeEventListener("keydown", nudgeScreenText, true);
  clearInterval(demoAskId);
  clearTimeout(engageNudgeId);
  window.removeEventListener("keydown", onGlobalKey);
  window.removeEventListener("keydown", onPaletteKey, true);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  window.removeEventListener("beforeunload", confirmClose);
  if (keyLockOn.value) {
    keyLockApi?.unlock();
    keyLockOn.value = false;
  }
});

/* The palette: Ctrl+Shift+P, and Ctrl+K for Firefox, which keeps Ctrl+Shift+P
   for a private window. Cmd on a Mac. Caught before the page's own handlers,
   so it works from a text field or the serial console too - except Ctrl+K in
   a terminal, where it is the target's (kill to the end of the line). */
function onPaletteKey(e: KeyboardEvent) {
  if (engaged.value || !(e.ctrlKey || e.metaKey) || e.altKey) return;
  /* By the key's place, not its letter: on a Russian layout e.key is "л". */
  const k = e.code;
  const terminal = (e.target as HTMLElement | null)?.closest?.(".ser-term");
  if ((e.shiftKey && k === "KeyP") || (!e.shiftKey && k === "KeyK" && !terminal)) {
    e.preventDefault();
    e.stopPropagation();
    paletteOpen.value = !paletteOpen.value;
  }
}

function onGlobalKey(e: KeyboardEvent) {
  if (engaged.value) return;
  if (paletteOpen.value) return;
  // Don't hijack the key while the user is typing in a field (e.g. the login
  // password) or when a modifier is held - Cmd/Ctrl+F belongs to the browser.
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const el = e.target as HTMLElement | null;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
  if (e.key === "?") {
    shortcutsOpen.value = !shortcutsOpen.value;
    return;
  }
  if (shortcutsOpen.value) {
    if (e.key === "Escape") shortcutsOpen.value = false;
    return;
  }
  switch (e.key.toLowerCase()) {
    case "f":
      void toggleFullscreen();
      break;
    case "p":
      void openPip();
      break;
    case "i":
      if (!signedInToWatch.value) togglePanel("input");
      break;
    case "m":
      if (caps.value.msc?.available && !signedInToWatch.value) togglePanel("media");
      break;
    case "a":
      if (caps.value.runbooks?.available && !signedInToWatch.value) togglePanel("automation");
      break;
    case "r":
      if (record.value) togglePanel("captures");
      break;
  }
}

/* The list of shortcuts ("?"). */
const shortcutsOpen = ref(false);

/* The command palette (Ctrl+Shift+P / Ctrl+K): the same actions as the
   buttons, panels and Input, by name. Only what this device and this sign-in
   can do is in the list. */
const paletteOpen = ref(false);
const paletteCommands = computed<Command[]>(() => {
  const out: Command[] = [];
  const add = (c: Command) => out.push(c);
  const watchOnly = signedInToWatch.value;
  const ctl = !watchOnly;
  const typeDelay = Math.max(1, Number(values.value.type_delay) || 8);
  const tryRun = (what: () => Promise<unknown>) => () =>
    what().catch((err) => toast.error(err instanceof Error ? err.message : String(err)));

  /* Panels and windows */
  if (ctl) add({ id: "panel:input", title: t("Input"), group: t("Panels"), hint: "I", keywords: "keys combinations macros paste", run: () => togglePanel("input") });
  if (ctl && caps.value.msc?.available)
    add({ id: "panel:media", title: t("Virtual media"), group: t("Panels"), hint: "M", keywords: "iso image usb drive disc boot", run: () => togglePanel("media") });
  if (ctl && caps.value.runbooks?.available)
    add({ id: "panel:automation", title: t("Automation"), group: t("Panels"), hint: "A", keywords: "runbooks schedules notifications areas", run: () => togglePanel("automation") });
  if (record.value) add({ id: "panel:captures", title: t("Recordings and screenshots"), group: t("Panels"), hint: "R", run: () => togglePanel("captures") });
  if (serialReady.value) add({ id: "win:serial", title: serialOpen.value ? t("Hide the serial console") : t("Serial console"), group: t("Windows"), keywords: "uart terminal", run: () => (serialOpen.value = !serialOpen.value) });
  if (toolsReady.value) add({ id: "win:tools", title: toolsOpen.value ? t("Hide ESP-KVM Tools") : t("ESP-KVM Tools"), group: t("Windows"), run: () => (toolsOpen.value = !toolsOpen.value) });
  if (netlogReady.value) add({ id: "win:netlog", title: netlogOpen.value ? t("Hide the target log") : t("Target log"), group: t("Windows"), keywords: "netconsole kernel", run: () => (netlogOpen.value = !netlogOpen.value) });
  if (ctl && (cecSource.value || (caps.value.cec?.available && !caps.value.cec.enabled)))
    add({ id: "win:cec", title: remoteOpen.value ? t("Hide the TV remote") : t("TV remote"), group: t("Windows"), keywords: "cec hdmi", run: () => (remoteOpen.value = !remoteOpen.value) });
  if (ctl && usbPad.value) add({ id: "win:pad", title: gamepadOpen.value ? t("Hide the gamepad") : t("Gamepad"), group: t("Windows"), keywords: "controller xbox switch", run: () => (gamepadOpen.value = !gamepadOpen.value) });

  /* Capture and text */
  const cap = captureItems.value;
  if (cap.shot) add({ id: "cap:shot", title: screenshotLabel.value, group: t("Capture"), keywords: "photo picture save", run: () => screenshot() });
  if (cap.clip && clipState.value) add({ id: "cap:clip", title: t("Save clip"), group: t("Capture"), keywords: "dashcam", run: () => clip() });
  if (cap.rec && record.value) add({ id: "cap:rec", title: record.value.on ? t("Stop recording") : t("Start recording"), group: t("Capture"), keywords: "video record", run: () => toggleRecording() });
  if (uiShown("select")) add({ id: "text:select", title: selectingText.value ? t("Stop selecting text") : t("Select text on the screen"), group: t("Screen text"), run: () => toggleSelectText() });
  if (uiShown("copy")) add({ id: "text:copy", title: t("Copy the screen as text"), group: t("Screen text"), keywords: "clipboard ocr", run: () => copyScreenText() });

  /* Keys, macros, runbooks */
  if (ctl) {
    const os = targetOs.value;
    for (const m of macrosForOs(os)) {
      const label = macroLabel(m, os);
      const title = m.id.startsWith("tty_") && !label.startsWith("TTY") ? `TTY ${label}` : label;
      add({ id: `combo:${m.id}`, title: t("Send {name}", { name: title }), group: t("Keys"), keywords: m.hint, run: tryRun(() => sendBuiltin(input.control, m, os)) });
    }
    for (const m of loadMacros(values.value.macros_json))
      add({ id: `macro:${m.name}`, title: t("Macro: {name}", { name: m.name }), group: t("Keys"), run: tryRun(() => runMacroScript(m.script, input.control, layout.value, typeDelay, targetOs.value)) });
    if (caps.value.runbooks?.available)
      for (const r of loadRunbooks(values.value.runbooks_json))
        add({
          id: `runbook:${r.name}`,
          title: t("Run runbook: {name}", { name: r.name }),
          group: t("Automation"),
          run: tryRun(async () => {
            await runRunbook(r.name);
            toast.info(t("Runbook {name} started", { name: r.name }));
          }),
        });
    if (values.value.atx_enable)
      add({
        id: "power:click",
        title: t("Press the power button"),
        group: t("Power"),
        keywords: "atx turn on off",
        run: tryRun(async () => {
          if (!confirm(t("Press the target's power button?"))) return;
          await powerClick();
          toast.info(t("Power button pressed"));
        }),
      });
  }

  /* View */
  add({ id: "view:full", title: t("Full screen"), group: t("View"), hint: "F", run: () => toggleFullscreen() });
  if (pipSupported) add({ id: "view:pip", title: t("Picture in a small window"), group: t("View"), hint: "P", keywords: "pip float", run: () => openPip() });
  add({ id: "view:fit", title: t("Scale: fit"), group: t("View"), run: () => (fit.value = "fit") });
  add({ id: "view:stretch", title: t("Scale: stretch"), group: t("View"), run: () => (fit.value = "stretch") });
  add({ id: "view:actual", title: t("Scale: 1:1"), group: t("View"), keywords: "actual size pixels", run: () => (fit.value = "actual") });
  if (!updateHoldsStream.value)
    add({ id: "view:pause", title: paused.value ? t("Resume the video") : t("Pause the video"), group: t("View"), keywords: "stream bandwidth", run: () => (paused.value = !paused.value) });
  if (ctl) add({ id: "view:osk", title: oskOpen.value ? t("Hide the on-screen keyboard") : t("On-screen keyboard"), group: t("View"), run: () => (oskOpen.value = !oskOpen.value) });
  add({ id: "view:touch", title: touchMode.value ? t("Touch mode off") : t("Touch mode on"), group: t("View"), run: () => (touchMode.value = !touchMode.value) });
  if (keyLockSupported && ctl)
    add({ id: "view:keylock", title: keyLockWanted.value ? t("Shortcuts to the target: off") : t("Shortcuts to the target: on"), group: t("View"), keywords: "keyboard lock all keys alt tab win esc", run: () => (keyLockWanted.value = !keyLockWanted.value) });
  add({ id: "view:theme", title: theme.value === "dark" ? t("Light theme") : t("Dark theme"), group: t("View"), run: () => toggleTheme() });

  /* Settings */
  add({ id: "settings", title: t("Settings"), group: t("Settings"), run: () => (settingsOpen.value = true) });
  for (const sec of sections.value)
    add({ id: `settings:${sec.id}`, title: t("Settings: {section}", { section: t(sec.title) }), group: t("Settings"), keywords: sec.blurb, run: () => openSettingsAt(sec.id, "") });
  /* Each setting by its name, only once something is typed: a hundred of them
     would bury the rest of the list. Not one this board lacks or one hidden
     because the setting it depends on is off. */
  const secTitle = new Map(sections.value.map((s) => [s.id, s.title]));
  for (const s of schema.value) {
    if (!secTitle.has(s.section) || settingBlockedReason(s, caps.value) || !settingShown(schema.value, values.value, s)) continue;
    const firstSentence = (s.help ?? "").split(/(?<=\.)\s/)[0];
    add({ id: `setting:${s.key}`, title: t(s.title), group: t("{section} setting", { section: t(secTitle.get(s.section) ?? "") }), keywords: `setting ${s.key} ${firstSentence}`, searchOnly: true, run: () => openSettingsAt(s.section, "", s.key) });
  }

  /* Help and the rest */
  add({ id: "help:keys", title: t("Keyboard shortcuts"), group: t("Help"), hint: "?", run: () => (shortcutsOpen.value = true) });
  add({ id: "help:report", title: t("Report a problem"), group: t("Help"), keywords: "bug issue github log", run: () => (reportOpen.value = "bug") });
  add({ id: "help:tour", title: t("What this device can do"), group: t("Help"), keywords: "tour features overview", run: () => openTour() });
  add({ id: "console:reload", title: t("Reload the console"), group: t("Console"), run: () => reload() });
  add({ id: "console:signout", title: t("Sign out"), group: t("Console"), keywords: "log out logout", run: () => signOutFromRail() });
  return out;
});

function reload() {
  location.reload();
}

function toggleTheme() {
  theme.value = theme.value === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme.value;
}

function togglePanel(id: Exclude<PanelId, null>) {
  panel.value = panel.value === id ? null : id;
}

/* A file dropped on the console, handed to the panel that deals with it. */
const droppedFile = ref<File | null>(null);
const droppedText = ref<string | null>(null);
function dropToCard(f: File) {
  droppedFile.value = f;
  panel.value = "media";
}
function dropToType(text: string) {
  droppedText.value = text;
  panel.value = "input";
}

function onEngage(e: PointerEvent) {
  engaged.value = true;
  input.engageFromPointer(e);
}

/* Esc: every press goes to the target, so say each time how to give control
   back, as a browser says how to leave full screen. The bar fills over the
   hold time; let go early and the note fades. */
const escHint = ref<"" | "holding" | "sent">("");
let escHintId = 0;
function onEsc(down: boolean) {
  clearTimeout(escHintId);
  if (down) {
    escHint.value = "";
    /* Off and on, so a second press restarts the bar. */
    void nextTick(() => (escHint.value = "holding"));
  } else {
    escHint.value = "sent";
    escHintId = window.setTimeout(() => (escHint.value = ""), 1200);
  }
}
watch(engaged, (on) => {
  if (!on) {
    clearTimeout(escHintId);
    escHint.value = "";
  }
});

/* In "Click" mode a click on the picture does not take control - the invitation
   is the button - so wave the button instead of doing nothing. "Click anywhere"
   takes the click on the picture itself: the engaging click only moves the
   pointer (engageFromPointer), so nothing is clicked on the target by it. */
/*
 * A pinned panel takes its space from the picture instead of covering it. Off by
 * default, because a picture that resizes whenever a panel opens makes you find
 * everything again; on a wide screen there is room for both, and then covering
 * the target is the worse of the two. Remembered per browser - it depends on the
 * window, not on the device - and ignored on a phone, where the panel is the
 * whole width and there would be nothing left to pin it beside.
 */
const PIN_KEY = "espkvm:panel-pinned";
const panelPinned = ref(false);
try {
  panelPinned.value = localStorage.getItem(PIN_KEY) === "1";
} catch {
  /* private window: it simply starts unpinned every time */
}
watch(panelPinned, (on) => {
  try {
    localStorage.setItem(PIN_KEY, on ? "1" : "0");
  } catch {
    /* nothing to remember it with */
  }
});

const engageNudge = ref(false);
let engageNudgeId = 0;

function nudgeEngage(e: PointerEvent) {
  if (engaged.value || (paused.value && !textView.value) || touchMode.value) return;
  if (heldByOther.value) return;
  if (selectingText.value) return;
  const el = e.target as HTMLElement | null;
  /* Only the picture itself: not a window or a button lying over it. */
  if (!el?.closest(".screen") || el.closest("button, a")) return;
  if (engageMode.value === "anywhere") {
    onEngage(e);
    return;
  }
  clearTimeout(engageNudgeId);
  /* Off and on again so a second click restarts the animation. Through nextTick
     rather than a frame: a browser that is not painting this tab would hold a
     frame callback forever, and the click still deserves an answer. */
  engageNudge.value = false;
  void nextTick(() => {
    engageNudge.value = true;
    engageNudgeId = window.setTimeout(() => (engageNudge.value = false), 900);
  });
}

/* Demo build only: the fake machine says which control it is waiting for, and
   that control glows until it is used. Knowing where "Media" lives is obvious
   to us and to nobody arriving from a link. Tree-shaken out of the firmware. */
const DEMO = import.meta.env.MODE === "demo";
const demoAsk = ref<"media" | "select" | null>(null);
let demoAskId = 0;
const askingMedia = computed(() => DEMO && demoAsk.value === "media" && panel.value !== "media");
const askingSelect = computed(
  () => DEMO && demoAsk.value === "select" && !selectingText.value && textModeLikely.value,
);

/*
 * Keyboard Lock: the keys a browser and a window manager keep for themselves.
 *
 * Alt+Tab, Cmd+Tab, the Windows key, Alt+F4, Ctrl+W, Ctrl+T - a page never sees
 * any of them, so the target never sees them either, and Ctrl+W closes the
 * console instead of a window on the far machine. In full screen a Chromium
 * browser will hand them over for the asking; Firefox and Safari have nothing
 * like it, and there the button is not shown.
 *
 * Two ways out, and neither can be taken away: holding Esc hands control back
 * here (useInput, ESC_HOLD_MS), which drops the lock with it, and holding it
 * for a couple of seconds more is the browser's own way out of full screen. A
 * tap of Esc goes to the target, with or without the lock.
 */
const KEYLOCK_KEY = "espkvm:keylock";
type KeyboardLockNav = Navigator & {
  keyboard?: { lock: () => Promise<void>; unlock: () => void };
};
const keyLockApi = (navigator as KeyboardLockNav).keyboard;
const keyLockSupported = typeof keyLockApi?.lock === "function";
const keyLockWanted = ref(true);
try {
  keyLockWanted.value = localStorage.getItem(KEYLOCK_KEY) !== "0";
} catch {
  /* private window: it simply starts on every time */
}
/* Whether the keys are actually ours right now, which is what the hint reads. */
const keyLockOn = ref(false);

async function applyKeyLock() {
  if (!keyLockSupported) return;
  /* Only with control taken: a console that is only watching has no use for the
     keys, and taking them from the operator's own desktop would be rude. */
  const want = keyLockWanted.value && engaged.value && !!document.fullscreenElement;
  if (want === keyLockOn.value) return;
  try {
    if (want) await keyLockApi?.lock();
    else keyLockApi?.unlock();
    keyLockOn.value = want;
  } catch {
    /* the browser refused; the console works without it */
    keyLockOn.value = false;
  }
}

watch([keyLockWanted, engaged], () => {
  void applyKeyLock();
});
watch(keyLockWanted, (on) => {
  try {
    localStorage.setItem(KEYLOCK_KEY, on ? "1" : "0");
  } catch {
    /* nothing to remember it with */
  }
});
function onFullscreenChange() {
  /* Holding Esc is how the browser lets go of full screen while it holds the
     keys for us, and Esc itself went to the target: leaving is the way to give
     control back, as Esc is everywhere else. */
  if (!document.fullscreenElement && keyLockOn.value && engaged.value) {
    engaged.value = false;
  }
  void applyKeyLock();
}

/*
 * Closing the tab by accident.
 *
 * Ctrl+W is in everyone's fingers, and while the keys are not captured it
 * closes the console rather than a window on the target. The browser asks its
 * own question here - the wording is not ours to set - and only while control
 * is taken, so a tab left open to watch closes without a word.
 */
function confirmClose(e: BeforeUnloadEvent) {
  e.preventDefault();
  e.returnValue = "";
}
watch(engaged, (on) => {
  if (DEMO) return; /* a visitor to the demo is not driving anything */
  if (on) window.addEventListener("beforeunload", confirmClose);
  else window.removeEventListener("beforeunload", confirmClose);
});

async function openPip() {
  if (!pipSupported) return;
  try {
    await togglePip(() => {
      const el = surface.value;
      return el instanceof HTMLCanvasElement || el instanceof HTMLImageElement ? el : null;
    }, document.title);
  } catch {
    /* the browser wants a click first, or said no */
  }
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    /* denied by the browser; nothing useful to say */
  }
}

/* A translated sentence with {name} slots where a key is drawn: text at even
   places, slot names at odd ones. */
function keySlots(text: string): string[] {
  return text.split(/\{(\w+)\}/);
}

const LED_BITS: Array<[number, string]> = [
  [0x01, "Num"],
  [0x02, "Caps"],
  [0x04, "Scroll"],
];
</script>

<template>
  <div v-if="loadError" class="fatal">
    <h2>{{ t("Cannot reach the device") }}</h2>
    <p class="muted">{{ loadError }}</p>
    <!-- After a certificate change the browser refuses the device, and to the
         service worker that is just a failed fetch: it serves its saved copy of
         this page, which can only say "cannot reach". The browser's own warning
         never shows - not in a new tab either, and not after a restart, because
         the worker outlives both. Dropping the worker lets the next load reach
         the device, and the warning appear. -->
    <p v-if="/fetch|network|load failed/i.test(loadError)" class="muted">
      {{
        t(
          "If the device's certificate just changed, the browser may be refusing it without showing why: this page is a copy the browser kept. Open it without the saved copy to see the browser's certificate warning.",
        )
      }}
    </p>
    <div class="fatal-actions">
      <button type="button" class="btn btn-primary" @click="reload">{{ t("Retry") }}</button>
      <button v-if="hasWorker" type="button" class="btn" @click="openWithoutCopy">
        {{ t("Open without the saved copy") }}
      </button>
    </div>
  </div>

  <LoginView
    v-else-if="locked || mustChange"
    :user="session?.user ?? 'admin'"
    :must-change="mustChange"
    :setup-network="session?.setupNetwork ?? null"
    @authenticated="onAuthenticated"
    @changed="onPasswordChanged"
  />

  <div v-else :class="['console', { immersive, 'bars-shown': barsShown }]">
    <button
      v-if="immersive && !barsShown"
      type="button"
      class="immersive-handle"
      :aria-label="t('Show the console\'s bars')"
      :title="t('Show the bars (or the mouse at an edge, or a tap of the right Ctrl key)')"
      @click="showBars"
    >
      <Icon name="chevron-down" :size="14" />
    </button>
    <!-- A phone has no Esc key, and the tab above is easy to miss: leaving full
         screen gets a button of its own there. -->
    <button
      v-if="immersive && !barsShown"
      type="button"
      class="immersive-exit"
      :aria-label="t('Leave full screen')"
      :title="t('Leave full screen')"
      @click="toggleFullscreen"
    >
      <Icon name="minimize" :size="18" />
    </button>
    <div v-if="firmwareChanged" class="update-banner" role="alert">
      <span>{{ t("The device was updated. Reload to get the matching console.") }}</span>
      <button type="button" class="btn btn-sm" @click="reloadConsole()">{{ t("Reload") }}</button>
    </div>
    <div
      v-if="restartOutcome"
      class="update-banner"
      :class="{ 'update-banner-bad': restartOutcome.bad }"
      role="status"
    >
      <span>{{ restartOutcome.text() }}</span>
      <button type="button" class="btn btn-sm" @click="restartOutcome = null">{{ t("Dismiss") }}</button>
    </div>
    <TrialBanner :system="system" @kept="trialKept" />
    <BrowserMediaBanner />
    <BoardAskBanner v-if="online && !signedInToWatch && !showUpdAsk && !showWelcome && !showTour" :system="system" :status="status" />
    <div v-if="suggested" class="update-banner" role="status">
      <span>
        {{
          t("This is a {name}. Make a profile for it? Settings that suit it, used whenever it is attached.", {
            name: suggested.name,
          })
        }}
      </span>
      <button type="button" class="btn btn-sm btn-primary" :disabled="suggestBusy" @click="makeSuggested">
        {{ t("Make a profile") }}
      </button>
      <button type="button" class="btn btn-sm" :disabled="suggestBusy" @click="suggestLater = suggested.id">
        {{ t("Not now") }}
      </button>
      <button type="button" class="btn btn-sm" :disabled="suggestBusy" @click="declineSuggested">
        {{ t("Never for it") }}
      </button>
    </div>
    <div v-if="showPadAlone" class="update-banner" role="status">
      <span>
        {{
          t(
            "Keyboard and mouse are off: the target sees {pad} only (Settings - Input - Gamepad). Right for a console, not for a computer.",
            { pad: padAloneLabel },
          )
        }}
      </span>
      <button type="button" class="btn btn-sm btn-primary" :disabled="bringingBack" @click="bringBackKeyboard">
        {{ t("Bring them back") }}
      </button>
      <button type="button" class="btn btn-sm" @click="padAloneDismissed = true">{{ t("Dismiss") }}</button>
    </div>
    <div v-if="showSlowH264" class="update-banner" role="status">
      <span>
        {{
          t(
            "H.264 at {w}x{h} runs at only a few fps on this board. MJPEG is faster here. So is H.264 at 720p, or at 30 Hz instead of 60 - set that in the target's display settings.",
            { w: status?.width ?? 0, h: status?.height ?? 0 },
          )
        }}
      </span>
      <button type="button" class="btn btn-sm btn-primary" @click="setCodec('mjpeg')">
        {{ t("Use MJPEG") }}
      </button>
      <button type="button" class="btn btn-sm" @click="dismissSlowH264">{{ t("Dismiss") }}</button>
    </div>
    <div v-if="nameTaken" class="update-banner" role="status">
      <span>
        {{
          t(
            "Another device on {where} already has this name, so this one shows up as \"{name}\". Give it a name of its own to tell them apart.",
            { where: nameTaken.where, name: nameTaken.got },
          )
        }}
      </span>
      <button type="button" class="btn btn-sm btn-primary" @click="openSettingsAt('network', 'Address', 'net_hostname')">
        {{ t("Rename") }}
      </button>
      <button type="button" class="btn btn-sm" @click="dismissNameTaken">{{ t("Dismiss") }}</button>
    </div>
    <div v-if="showUpdAsk" class="update-banner" role="status">
      <span>
        {{
          t(
            "Get told when a new version is out? The browser checks whether a newer ESP-KVM is published and offers it, and counts this device for the project: a random id, the board and the version, once a day and again after an update. The device itself never reaches out.",
          )
        }}
      </span>
      <button type="button" class="btn btn-sm btn-primary" @click="enableUpdateChecks">
        {{ t("Turn on") }}
      </button>
      <button type="button" class="btn btn-sm" @click="dismissUpdAsk">{{ t("Not now") }}</button>
    </div>
    <header class="statusbar">
      <svg
        class="brand"
        viewBox="6 15 51 33"
        width="34"
        height="22"
        role="img"
        aria-label="ESP-KVM"
      >
        <title>ESP-KVM</title>
        <g fill="currentColor">
          <rect x="6" y="15" width="3" height="3"/>
          <rect x="9" y="15" width="3" height="3"/>
          <rect x="12" y="15" width="3" height="3"/>
          <rect x="15" y="15" width="3" height="3"/>
          <rect x="18" y="15" width="3" height="3"/>
          <rect x="6" y="18" width="3" height="3"/>
          <rect x="6" y="21" width="3" height="3"/>
          <rect x="9" y="21" width="3" height="3"/>
          <rect x="12" y="21" width="3" height="3"/>
          <rect x="15" y="21" width="3" height="3"/>
          <rect x="6" y="24" width="3" height="3"/>
          <rect x="6" y="27" width="3" height="3"/>
          <rect x="9" y="27" width="3" height="3"/>
          <rect x="12" y="27" width="3" height="3"/>
          <rect x="15" y="27" width="3" height="3"/>
          <rect x="18" y="27" width="3" height="3"/>
          <rect x="24" y="15" width="3" height="3"/>
          <rect x="27" y="15" width="3" height="3"/>
          <rect x="30" y="15" width="3" height="3"/>
          <rect x="33" y="15" width="3" height="3"/>
          <rect x="36" y="15" width="3" height="3"/>
          <rect x="24" y="18" width="3" height="3"/>
          <rect x="24" y="21" width="3" height="3"/>
          <rect x="27" y="21" width="3" height="3"/>
          <rect x="30" y="21" width="3" height="3"/>
          <rect x="33" y="21" width="3" height="3"/>
          <rect x="36" y="21" width="3" height="3"/>
          <rect x="36" y="24" width="3" height="3"/>
          <rect x="24" y="27" width="3" height="3"/>
          <rect x="27" y="27" width="3" height="3"/>
          <rect x="30" y="27" width="3" height="3"/>
          <rect x="33" y="27" width="3" height="3"/>
          <rect x="36" y="27" width="3" height="3"/>
          <rect x="42" y="15" width="3" height="3"/>
          <rect x="45" y="15" width="3" height="3"/>
          <rect x="48" y="15" width="3" height="3"/>
          <rect x="51" y="15" width="3" height="3"/>
          <rect x="54" y="15" width="3" height="3"/>
          <rect x="42" y="18" width="3" height="3"/>
          <rect x="54" y="18" width="3" height="3"/>
          <rect x="42" y="21" width="3" height="3"/>
          <rect x="45" y="21" width="3" height="3"/>
          <rect x="48" y="21" width="3" height="3"/>
          <rect x="51" y="21" width="3" height="3"/>
          <rect x="54" y="21" width="3" height="3"/>
          <rect x="42" y="24" width="3" height="3"/>
          <rect x="42" y="27" width="3" height="3"/>
          <rect x="6" y="33" width="3" height="3"/>
          <rect x="18" y="33" width="3" height="3"/>
          <rect x="6" y="36" width="3" height="3"/>
          <rect x="15" y="36" width="3" height="3"/>
          <rect x="6" y="39" width="3" height="3"/>
          <rect x="9" y="39" width="3" height="3"/>
          <rect x="12" y="39" width="3" height="3"/>
          <rect x="6" y="42" width="3" height="3"/>
          <rect x="15" y="42" width="3" height="3"/>
          <rect x="6" y="45" width="3" height="3"/>
          <rect x="18" y="45" width="3" height="3"/>
          <rect x="24" y="33" width="3" height="3"/>
          <rect x="36" y="33" width="3" height="3"/>
          <rect x="24" y="36" width="3" height="3"/>
          <rect x="36" y="36" width="3" height="3"/>
          <rect x="24" y="39" width="3" height="3"/>
          <rect x="36" y="39" width="3" height="3"/>
          <rect x="27" y="42" width="3" height="3"/>
          <rect x="33" y="42" width="3" height="3"/>
          <rect x="30" y="45" width="3" height="3"/>
          <rect x="42" y="33" width="3" height="3"/>
          <rect x="54" y="33" width="3" height="3"/>
          <rect x="42" y="36" width="3" height="3"/>
          <rect x="45" y="36" width="3" height="3"/>
          <rect x="51" y="36" width="3" height="3"/>
          <rect x="54" y="36" width="3" height="3"/>
          <rect x="42" y="39" width="3" height="3"/>
          <rect x="48" y="39" width="3" height="3"/>
          <rect x="54" y="39" width="3" height="3"/>
          <rect x="42" y="42" width="3" height="3"/>
          <rect x="54" y="42" width="3" height="3"/>
          <rect x="42" y="45" width="3" height="3"/>
          <rect x="54" y="45" width="3" height="3"/>
        </g>
      </svg>

      <!-- Whether the device answers at all, then what its picture is doing. -->
      <span class="stat" :title="online ? onlineTitle(liveness) : undefined">
        <span
          :key="liveness === 'live' ? livePulse : liveness"
          :class="[
            'dot',
            !online ? 'dot-bad' : liveness === 'stalled' ? 'dot-warn' : 'dot-ok',
            { 'dot-pulse': online && liveness === 'live' },
          ]"
        />
        {{ online ? t("Online") : t("Unreachable") }}
      </span>
      <ViewersWidget v-if="online" :view-only="viewOnly" />
      <VideoWidget
        v-if="online"
        :status="status"
        :codec="codec"
        :text-view="textView"
        :text-preferred="textPreferred"
        :text-available="textModeLikely"
        :video-blocked="videoBlocked"
        :h264-blocked="h264Blocked"
        :local-frames-blocked="localFramesBlocked"
        :latency="latencyText"
        :measuring="measuringLatency"
        @set-codec="setCodec"
        @liveness="onLiveness"
        @prefer-text="textPreferred = $event"
        @measure="measureDelay"
      />

      <span class="statusbar-spacer" />

      <UpdateWidget :system="system" :values="values" @hold-stream="updateHoldsStream = $event" />

      <button
        type="button"
        class="btn btn-sm btn-icon wide-only"
        :aria-label="t('Commands')"
        :title="t('Commands (Ctrl+K or Ctrl+Shift+P)')"
        @click="paletteOpen = true"
      >
        <Icon name="search" :size="15" />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-icon"
        :aria-label="theme === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')"
        @click="toggleTheme"
      >
        <Icon :name="theme === 'dark' ? 'sun' : 'moon'" :size="15" />
      </button>
    </header>

    <div :class="['body', { 'layout-right': uiRight }]">
      <nav class="rail" :aria-label="t('Panels')">
        <!-- A view-only sign-in gets no controls: the device refuses them anyway. -->
        <button
          v-if="!signedInToWatch"
          type="button"
          :class="['rail-btn', { 'rail-btn-active': panel === 'input' }]"
          :aria-label="t('Input')"
          @click="togglePanel('input')"
        >
          <Icon name="keyboard" :size="18" />
        </button>
        <button
          v-if="!signedInToWatch"
          type="button"
          :class="['rail-btn', { 'rail-btn-active': panel === 'media', asking: askingMedia, 'rail-btn-dot': mediumIn }]"
          :aria-label="t('Virtual media')"
          :disabled="!caps.msc?.available"
          :title="
            caps.msc?.reason
              ? t(caps.msc.reason)
              : mediumIn
                ? t('Virtual media: {medium} is in', {
                    medium:
                      mediumIn === '@rescue'
                        ? t('the rescue image')
                        : mediumIn === '@wholesd'
                          ? t('the whole microSD card')
                          : mediumIn,
                  })
                : t('Virtual media')
          "
          @click="togglePanel('media')"
        >
          <Icon name="disc" :size="18" />
        </button>
        <button
          v-if="!signedInToWatch"
          type="button"
          :class="['rail-btn', { 'rail-btn-active': panel === 'automation' }]"
          :aria-label="t('Automation')"
          :disabled="!caps.runbooks?.available"
          :title="caps.runbooks?.reason ? t(caps.runbooks.reason) : t('Automation')"
          @click="togglePanel('automation')"
        >
          <Icon name="play" :size="18" />
        </button>
        <!-- Absent on firmware with no recorder. -->
        <button
          v-if="record"
          type="button"
          :class="['rail-btn', { 'rail-btn-active': panel === 'captures' }]"
          :aria-label="t('Recordings and screenshots')"
          :title="t('Recordings and screenshots')"
          @click="togglePanel('captures')"
        >
          <Icon name="film" :size="18" />
        </button>
        <!-- The windows that float over the picture, each only while it has
             something to show. On a phone they are in the bar's More menu. -->
        <template v-if="railWindows">
          <div class="rail-sep rail-win" />
          <button
            v-if="serialReady"
            type="button"
            :class="['rail-btn', 'rail-win', { 'rail-btn-active': serialOpen }]"
            data-ui="serial"
            :aria-label="t('Serial console')"
            :title="serialOpen ? t('Hide the serial console') : t('The target\'s serial console')"
            @click="serialOpen = !serialOpen"
          >
            <Icon name="terminal" :size="18" />
          </button>
          <button
            v-if="toolsReady"
            type="button"
            :class="[
              'rail-btn',
              'rail-win',
              { 'rail-btn-active': toolsOpen, 'rail-btn-idle': !system?.tools?.connected },
            ]"
            data-ui="tools"
            :aria-label="t('ESP-KVM Tools')"
            :title="toolsOpen ? t('Hide ESP-KVM Tools') : system?.tools?.connected ? t('ESP-KVM Tools on the target') : t('ESP-KVM Tools is not on the target yet')"
            @click="toolsOpen = !toolsOpen"
          >
            <Icon name="tools" :size="18" />
          </button>
          <button
            v-if="netlogReady"
            type="button"
            :class="['rail-btn', 'rail-win', { 'rail-btn-active': netlogOpen }]"
            data-ui="netlog"
            :aria-label="t('Target log (netconsole)')"
            :title="netlogOpen ? t('Hide the target log') : t('The target\'s log, received over the network (netconsole)')"
            @click="netlogOpen = !netlogOpen"
          >
            <Icon name="logs" :size="18" />
          </button>
          <button
            v-if="cecSource && !signedInToWatch"
            type="button"
            :class="['rail-btn', 'rail-win', { 'rail-btn-active': remoteOpen }]"
            data-ui="cec"
            :aria-label="t('Remote control (HDMI-CEC)')"
            :title="remoteOpen ? t('Hide the remote') : t('A remote for {name}, over HDMI-CEC', { name: cecSource.name || t('the HDMI source') })"
            @click="remoteOpen = !remoteOpen"
          >
            <Icon name="remote" :size="18" />
          </button>
          <button
            v-if="usbPad && !signedInToWatch"
            type="button"
            :class="['rail-btn', 'rail-win', { 'rail-btn-active': gamepadOpen }]"
            data-ui="gamepad"
            :aria-label="t('Gamepad')"
            :title="gamepadOpen ? t('Hide the gamepad') : t('A gamepad for a console (Switch, Steam Deck)')"
            @click="gamepadOpen = !gamepadOpen"
          >
            <Icon name="gamepad" :size="18" />
          </button>
        </template>
        <div class="rail-spacer" />
        <PowerWidget
          :caps="caps"
          :atx="system?.atx ?? null"
          :wol-mac="wolMac"
          :side="uiRight ? 'right' : 'left'"
          :hdd="status?.hdd"
          :watch-only="signedInToWatch"
          :kvm-switch="status?.kvmSwitch ?? null"
          :machine-names-setting="String(values.kvmsw_names ?? '')"
        />
        <OsWidget
          :probe="usbProbe"
          :cec="cecSource"
          :attached="input.target.value.attached"
          :side="uiRight ? 'right' : 'left'"
          @values="values = $event"
        />
        <DiagWidget :system="system" :side="uiRight ? 'right' : 'left'" @live-log="logOpen = true" />
        <button
          v-if="!signedInToWatch"
          type="button"
          :class="['rail-btn', { 'rail-btn-active': settingsOpen }]"
          :aria-label="t('Settings')"
          :title="t('Settings')"
          @click="settingsOpen = !settingsOpen"
        >
          <Icon name="settings" :size="18" />
        </button>
        <button
          v-if="session?.required && session.authenticated"
          type="button"
          class="rail-btn"
          :aria-label="t('Sign out')"
          :title="t('Sign out')"
          :disabled="signingOut"
          @click="signOutFromRail"
        >
          <Icon name="logout" :size="18" />
        </button>
      </nav>

      <main
        class="stage"
        :class="{ 'stage-touch': touchMode, 'stage-pinned': panelPinned }"
        @pointerdown="nudgeEngage"
      >
        <div class="stage-view">
          <ScreenView
            ref="screenView"
            :status="status"
            :serial="serialReady && !serialOpen"
            :engaged="engaged"
            :engage-mode="engageMode"
            :fit="fit"
            :video-blocked="videoBlocked"
            :local-frames-blocked="localFramesBlocked"
            :paused="paused || updateHoldsStream"
            :text-layer="selectingText || textView ? screenText : null"
            :text-view="textView"
            :webrtc="Boolean(caps.webrtc?.active)"
            :audio="Boolean(caps.audio?.active)"
            :sound="soundOn"
            :zoom="zoom"
            :pause-note="
              updateHoldsStream
                ? t('The picture is back the moment the update is done - it gives up its connection so the image gets the device to itself.')
                : ''
            "
            @surface="surface = $event"
            @open-serial="serialOpen = true"
            @wake="wakeTarget(false)"
            @usb-power="usbPowerOn"
          />

          <FileDrop
            :card="!signedInToWatch && Boolean(caps.msc?.available)"
            :type="!signedInToWatch"
            @card="dropToCard"
            @type="dropToType"
          />

          <div v-if="targetOff" class="power-off-card">
            <span>{{ t("The target is off.") }}</span>
            <button type="button" class="btn" :disabled="powering" @click="powerOnFromScreen">
              <Icon name="power" :size="15" /> {{ powering ? t("Pressed") : t("Press power") }}
            </button>
          </div>

          <!-- No button in "Click anywhere": whoever picked it clicks the picture,
               and a watch-only screen stays clean. -->
          <button
            v-if="
              !engaged && (!paused || textView) && !touchMode && !heldByOther && !selectingText && !padOverlay &&
              engageMode !== 'anywhere'
            "
            type="button"
            :class="['screen-engage', { 'screen-engage-nudge': engageNudge }]"
            @pointerdown="onEngage($event)"
          >
            {{
              engageMode === "hover"
                ? t("Pointer follows the mouse. Click to send keystrokes.")
                : t("Click to control the target")
            }}
            <span class="screen-engage-hint"
              ><template
                v-for="(part, i) in keySlots(
                  pointerMode === 'relative'
                    ? keyLockSupported
                      ? t('{esc} gives control back. To send it to the target, go full screen with the keyboard lock on. {help} lists the shortcuts.')
                      : t('{esc} gives control back. {help} lists the shortcuts.')
                    : t('Hold {esc} to give control back. {help} lists the shortcuts.'),
                )"
                :key="i"
                ><Keys v-if="i % 2" :combo="part === 'help' ? '?' : 'Esc'" /><template v-else>{{ part }}</template></template
              ></span
            >
          </button>

          <!-- While the keys are ours, say so and say the way out: a captured
               Alt+Tab that does nothing locally reads as a hung browser. -->
          <div v-if="escHint && engaged" :class="['screen-esc', { 'screen-esc-holding': escHint === 'holding' }]">
            <template v-for="(part, i) in keySlots(t('{esc} went to the target \u2014 hold {esc} to give control back'))" :key="i"
              ><Keys v-if="i % 2" combo="Esc" /><template v-else>{{ part }}</template></template
            >
            <span class="screen-esc-bar" :style="{ animationDuration: ESC_HOLD_MS + 'ms' }" />
          </div>
          <div v-if="keyLockOn" class="screen-keylock">
            <template v-for="(part, i) in keySlots(t('Shortcuts and {esc} go to the target \u2014 hold {esc} to give them back'))" :key="i"
              ><Keys v-if="i % 2" combo="Esc" /><template v-else>{{ part }}</template></template
            >
          </div>

          <!-- Text mode sets `paused` to stop the video, but the keyboard still
               goes to the target - that is most of what a BIOS needs. So the
               notice has to survive that pause like the engage button and the
               touch pad above do, or a text-mode operator whose keys are being
               dropped is told nothing and has no way to take control back. -->
          <div v-if="heldByOther && !viewOnly && (!paused || textView)" class="screen-notice">
            <p>{{ t("Another session is in control of this target.") }}</p>
            <button type="button" class="btn" @click="takeControl">{{ t("Take control") }}</button>
          </div>

          <button
            v-if="touchMode && zoom.z > 1"
            type="button"
            class="screen-zoom-chip"
            :title="t('Show the whole screen')"
            @click="zoom = NO_ZOOM"
          >
            {{ zoom.z.toFixed(1) }}&times;
          </button>

          <TouchControls
            v-if="showRemote && !remoteDocked"
            v-bind="remoteProps"
            @stick="stickOn = $event"
            @direct="touchDirect = $event"
            @keyboard="oskOpen = !oskOpen"
            @dock="remoteDocked = $event"
          />
          <PointerStick v-if="stickAt" :at="stickAt" />
          <WelcomeProfiles
            v-if="showWelcome && !areaDrawing"
            :values="values"
            :step="tourDueNow ? t('Step 1 of 2') : ''"
            @values="values = $event"
            @done="welcomeClosed = true"
          />
          <TranslationEditor
            v-if="editorFromLink"
            :fresh="editorFromLink === 'new'"
            @close="editorFromLink = null"
          />
          <FeatureTour
            v-if="showTour && !areaDrawing"
            :caps="caps"
            :values="values"
            :password-set="!!session?.required"
            :profile-count="profiles?.profiles.filter((p) => p.id !== 0).length ?? 0"
            :record="!!record"
            :text-mode="textModeLikely"
            :step="tourStep"
            :fresh="tourFresh"
            :folded="!!tourFoldedBy"
            @settings="openSettingsAt"
            @panel="tourPanel"
            @select="tourSelect"
            @palette="paletteOpen = true"
            @unfold="tourFoldedBy = ''"
            @done="closeTour"
          />
          <RegionOverlay
            v-if="areaDrawing"
            :surface="surface"
            :fit="fit"
            :others="areaOutlines"
            @done="onAreaDrawn"
            @cancel="onAreaDone"
          />
        </div>


        <aside v-if="panel" class="panel" :aria-label="panelTitle(panel)">
          <header class="panel-head">
            <h2>{{ panelTitle(panel) }}</h2>
            <button
              type="button"
              class="btn btn-sm btn-icon hide-narrow"
              :class="{ 'btn-on': panelPinned }"
              :title="
                panelPinned
                  ? t('Let the panel float over the picture again')
                  : t('Keep the panel open beside the picture instead of over it')
              "
              :aria-label="panelPinned ? t('Unpin the panel') : t('Pin the panel')"
              :aria-pressed="panelPinned"
              @click="panelPinned = !panelPinned"
            >
              <Icon name="pin" :size="15" />
            </button>
            <button type="button" class="btn btn-sm" @click="panel = null">{{ t("Close") }}</button>
          </header>
          <div class="panel-body">
            <InputPanel
              v-if="panel === 'input'"
              :control="input.control"
              :schema="schema"
              :values="values"
              :attached="input.target.value.attached"
              :detected-os="usbProbe?.os ?? 'unknown'"
              :dropped="droppedText"
              @values="values = $event"
              @dropped-taken="droppedText = null"
            />
            <MediaPanel
              v-else-if="panel === 'media'"
              :values="values"
              :stream-paused="paused"
              :dropped="droppedFile"
              @values="values = $event"
              @dropped-taken="droppedFile = null"
              @pause-stream="paused = true"
            />
            <AutomationPanel
              v-else-if="panel === 'automation'"
              :values="values"
              :attached="input.target.value.attached"
              :local-frames-blocked="localFramesBlocked"
              @values="values = $event"
            />
            <CaptureList
              v-else-if="panel === 'captures'"
              :changed="capturesChanged"
              :record="record"
              :watch-only="signedInToWatch"
              @started="refreshStatus"
            />
          </div>
        </aside>
      </main>
      <TouchControls
        v-if="showRemote && remoteDocked && touchSide"
        class="touch-side"
        v-bind="remoteProps"
        @stick="stickOn = $event"
        @direct="touchDirect = $event"
        @keyboard="oskOpen = !oskOpen"
        @dock="remoteDocked = $event"
      />
    </div>

    <!-- Never the main way in: the real keyboard is, once the picture is
         engaged. This opens on request, under the picture and across the whole
         width, or floating if that suits better. -->
    <TouchControls
      v-if="showRemote && remoteDocked && !touchSide"
      v-bind="remoteProps"
      @stick="stickOn = $event"
      @direct="touchDirect = $event"
      @keyboard="oskOpen = !oskOpen"
      @dock="remoteDocked = $event"
    />
    <KeyboardPanel
      v-if="oskOpen"
      :control="input.control"
      :leds="input.target.value.leds"
      @close="oskOpen = false"
    />
    <RemotePanel
      v-if="remoteOpen && caps.cec?.available"
      :caps="caps"
      @close="remoteOpen = false"
      @enable="enableCec"
    />
    <SerialPanel v-if="serialOpen && serialReady" @close="serialOpen = false" />
    <ToolsPanel v-if="toolsOpen && toolsReady" @close="toolsOpen = false" />
    <LogPanel v-if="logOpen" @close="logOpen = false" />
    <LogPanel v-if="netlogOpen && netlogReady" source="netlog" @close="netlogOpen = false" />
    <GamepadPanel
      v-if="gamepadOpen && system?.usbPad"
      :control="input.control"
      :kind="system.usbPad"
      @look="padLook = $event"
      @close="gamepadOpen = false"
    />

    <footer class="actionbar">
      <div class="actionbar-left" :class="{ 'actionbar-left-grow': keysShown }">
        <span class="conns" :aria-label="t('Connections')">
          <button
            v-for="c in conns"
            :key="c.id"
            type="button"
            :class="['conn', 'conn-' + c.state, { 'conn-open': connDetail === c.id }]"
            :title="c.title"
            :aria-label="c.title"
            @click="connDetail = connDetail === c.id ? null : c.id"
          >
            <Icon :name="c.id === 'mem' ? 'warning' : c.id === 'usb-video' ? 'screen' : c.id" :size="16" />
          </button>

          <!-- Tap detail popover: touch has no hover, so show the pill's
               description on tap. Backdrop closes it. -->
          <template v-if="connDetail">
            <div class="conn-backdrop" @click="connDetail = null" />
            <div
              class="conn-popup"
              :class="{ 'conn-popup-net': isNetPill }"
              :role="isNetPill || isUsbPill ? 'menu' : 'tooltip'"
            >
              <!-- Every pill leads with its own state line; the network and USB
                   ones then open out into what can be done about it. -->
              <span :class="isNetPill || isUsbPill ? 'conn-popup-head' : ''">
                {{ conns.find((c) => c.id === connDetail)?.title ?? "" }}
              </span>

              <template v-if="isNetPill">
                <template v-if="netAddrs.length">
                  <span class="conn-switch-title">{{ t("Reachable at") }}</span>
                  <div v-for="a in netAddrs" :key="a.label + a.value + a.note" class="conn-addr">
                    <span class="conn-addr-label">
                      {{ a.label }}<template v-if="a.note"> &middot; {{ a.note }}</template>
                    </span>
                    <a v-if="a.url" class="mono conn-addr-value" :href="a.url">{{ a.value }}</a>
                    <span v-else class="mono conn-addr-value">{{ a.value }}</span>
                    <button
                      type="button"
                      class="btn btn-sm conn-addr-copy"
                      :title="t('Copy {value}', { value: a.value })"
                      :aria-label="t('Copy {value}', { value: a.value })"
                      @click="copyAddr(a.value)"
                    >
                      {{ t("Copy") }}
                    </button>
                  </div>
                </template>

                <template v-if="caps.wifi?.available">
                  <span class="conn-switch-title">{{ t("Connection") }}</span>
                  <button
                    v-for="m in netModes"
                    :key="m"
                    type="button"
                    class="conn-switch-btn"
                    :class="{ 'conn-switch-active': (system?.net?.mode ?? 'ethernet') === m }"
                    :title="m === 'auto' ? t('Ethernet, and WiFi when the cable is out') : undefined"
                    @click="switchNet(m)"
                  >
                    <Icon :name="m === 'auto' ? 'ethernet' : m" :size="15" />
                    {{
                      m === "ethernet" ? "Ethernet" : m === "wifi" ? "WiFi" : m === "ap" ? t("Hotspot") : t("Auto")
                    }}
                  </button>
                </template>

                <template v-if="system?.coproc?.running">
                  <span class="conn-switch-title">{{ t("Wi-Fi chip") }}</span>
                  <p class="conn-note">
                    esp-hosted {{ system.coproc.fw || t("(an early build that reports no version)") }}
                  </p>
                  <p v-if="system.coproc.wrongChip" class="conn-note conn-warn">
                    {{
                      system.coproc.wantImage
                        ? t(
                            "This board's Wi-Fi chip is an {chip}, and this firmware is for the board with the other chip. Install the {image} image.",
                            { chip: system.coproc.chip?.toUpperCase().replace(/^ESP32/, "ESP32-") ?? "", image: system.coproc.wantImage },
                          )
                        : t("This board's Wi-Fi chip is an {chip}, and this firmware is for another chip. Install the image for this board.", {
                            chip: system.coproc.chip?.toUpperCase().replace(/^ESP32/, "ESP32-") ?? "",
                          })
                    }}
                  </p>
                  <template v-if="system.coproc.update">
                    <p class="conn-note">
                      {{
                        t(
                          "This firmware carries {version}. A newer one moves data faster and matches this side. A test feature, at your own risk: if it goes wrong, the chip has to be flashed by hand.",
                          { version: system.coproc.bundled },
                        )
                      }}
                    </p>
                    <button type="button" class="btn btn-sm conn-action" @click="installCoproc">
                      {{ t("Update the Wi-Fi chip") }}
                    </button>
                  </template>
                </template>
              </template>

              <template v-if="connDetail === 'hdmi' && cecStatus?.running">
                <span class="conn-switch-title">HDMI-CEC</span>
                <template v-if="cecSource">
                  <p class="conn-note">
                    <strong>{{ cecSource.name || t("A device with no name") }}</strong>
                    <template v-if="cecSource.type"> &middot; {{ cecSource.type }}</template>
                  </p>
                  <p class="conn-note mono">
                    {{
                      [
                        cecSource.version && `CEC ${cecSource.version}`,
                        cecSource.physAddr && t("address {addr}", { addr: cecSource.physAddr }),
                        cecSource.vendor && t("vendor {vendor}", { vendor: cecSource.vendor }),
                        t("power {state}", { state: cecSource.power }),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    }}
                  </p>
                </template>
                <p v-else class="conn-note">
                  {{
                    t("The source does not answer over HDMI-CEC. TV boxes, consoles and a Raspberry Pi do; most PCs do not.")
                  }}
                </p>
              </template>

              <template v-if="isUsbPill">
                <p v-if="input.target.value.known && !input.target.value.busAlive" class="conn-note">
                  {{
                    t(
                      "There is no live USB bus on the target's side: its port has no power, or the cable is out. Re-plugging from here cannot reach that - check the cable, and note that on some boards this same port powers the device.",
                    )
                  }}
                </p>
                <p v-else class="conn-note">
                  {{
                    t(
                      "If the target has stopped taking the keyboard - after an update or a sleep, usually - re-plugging presents it as a new device. Nothing restarts.",
                    )
                  }}
                </p>
                <button
                  type="button"
                  class="btn btn-sm conn-action"
                  :disabled="replugging"
                  @click="replug"
                >
                  {{ replugging ? t("Re-plugging...") : t("Re-plug USB") }}
                </button>
              </template>
            </div>
          </template>
        </span>


        <span class="leds">
          <span
            v-for="[bit, name] in LED_BITS"
            :key="name"
            :class="['led', { 'led-on': input.target.value.leds & bit }]"
          >
            {{ name }}
          </span>
        </span>
        <span
          v-if="!signedInToWatch"
          class="ctrl-status"
          :class="{ 'ctrl-status-on': engaged }"
          :title="engaged ? t('Controlling - Esc releases') : t('Not controlling')"
          :aria-label="engaged ? t('Controlling') : t('Not controlling')"
        >
          <Icon name="pointer" :size="15" />
        </span>
        <!-- The last keys that went to the target (Settings -> Console). -->
        <span v-if="keysShown" class="key-echo mono hide-narrow" aria-live="off" :title="t('Keys sent to the target')">
          <span v-for="k in keyEcho" :key="k.id" class="key-echo-key">{{ k.label }}</span>
        </span>
      </div>
      <div class="actionbar-right">
        <button
          v-for="q in quickItems"
          :key="'q' + q.t + q.v"
          type="button"
          class="btn btn-sm quick-btn wide-only"
          :class="{ 'btn-on': quickBusy === q.t + q.v }"
          :disabled="!!quickBusy"
          :title="q.t === 'runbook' ? t('Run the runbook {name}', { name: q.v }) : q.t === 'macro' ? t('Run the macro {name}', { name: q.v }) : t('Send {name}', { name: quickLabel(q, targetOs) })"
          @click="pressQuick(q)"
        >
          {{ quickLabel(q, targetOs) }}
        </button>
        <span v-if="quickItems.length" class="quick-sep wide-only" />
        <button
          v-if="!signedInToWatch"
          type="button"
          class="btn btn-sm btn-icon"
          :class="{ 'btn-on': oskOpen }"
          data-ui="keyboard"
          :aria-label="t('On-screen keyboard')"
          :title="oskOpen ? t('Hide the on-screen keyboard') : t('Show a keyboard on the page - for keys this computer cannot send')"
          @click="oskOpen = !oskOpen"
        >
          <Icon name="keyboard" :size="15" />
        </button>
        <!-- Only while the browser sees a controller it can read. -->
        <button
          v-if="padMouse.connected.value && !padToPad && !signedInToWatch"
          type="button"
          class="btn btn-sm btn-icon"
          :class="{ 'btn-on': padMouseOn }"
          data-ui="padmouse"
          :aria-label="t('Controller as mouse')"
          :aria-pressed="padMouseOn"
          :title="
            padMouseOn
              ? t('The controller moves the mouse: left stick moves, the bottom button clicks, the right stick scrolls')
              : t('Move the mouse with the controller')
          "
          @click="padMouseOn = !padMouseOn"
        >
          <Icon name="pointer" :size="15" />
        </button>
        <button
          v-if="!signedInToWatch"
          type="button"
          class="btn btn-sm btn-icon"
          :class="{ 'btn-on': touchMode }"
          data-ui="touch"
          :aria-label="t('Touch mode')"
          :aria-pressed="touchMode"
          :title="touchMode ? t('Touch mode: screen is a trackpad') : t('Use the screen as a trackpad')"
          @click="touchMode = !touchMode"
        >
          <Icon name="touch" :size="15" />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-icon"
          data-ui="pause"
          :aria-label="paused ? t('Resume the video stream') : t('Pause the video stream')"
          :title="
            updateHoldsStream
              ? t('Paused until the firmware update finishes')
              : paused
                ? t('Resume the video stream')
                : t('Disconnect the stream to save bandwidth')
          "
          :disabled="updateHoldsStream"
          @click="paused = !paused"
        >
          <Icon :name="paused ? 'play' : 'pause'" :size="15" />
        </button>
        <!-- On a narrow screen the less used controls fold into this menu; on a
             wide one the menu is the bar itself (display: contents). -->
        <button
          type="button"
          :class="['btn', 'btn-sm', 'btn-icon', 'ab-more-btn', { 'btn-on': moreOpen, 'rec-on': record?.on }]"
          :aria-label="t('More controls')"
          :aria-expanded="moreOpen"
          :title="t('More')"
          @click="moreOpen = !moreOpen"
        >
          <Icon name="more" :size="15" />
        </button>
        <div v-if="moreOpen" class="ab-more-backdrop" @click="moreOpen = false" />
        <div :class="['ab-more', { 'ab-more-open': moreOpen }]" @click="moreOpen = false">
        <button
          type="button"
          class="btn btn-sm btn-icon narrow-only"
          :data-label="t('Commands')"
          :aria-label="t('Commands')"
          @click="paletteOpen = true"
        >
          <Icon name="search" :size="15" />
        </button>
        <!-- The rail's windows, which a phone's rail has no room for. -->
        <button
          v-if="serialReady"
          type="button"
          class="btn btn-sm btn-icon narrow-only"
          :class="{ 'btn-on': serialOpen }"
          data-ui="serial"
          :data-label="t('Serial console')"
          :aria-label="t('Serial console')"
          @click="serialOpen = !serialOpen"
        >
          <Icon name="terminal" :size="15" />
        </button>
        <button
          v-if="toolsReady"
          type="button"
          class="btn btn-sm btn-icon narrow-only"
          :class="{ 'btn-on': toolsOpen }"
          data-ui="tools"
          :data-label="t('Tools')"
          :aria-label="t('ESP-KVM Tools')"
          @click="toolsOpen = !toolsOpen"
        >
          <Icon name="tools" :size="15" />
        </button>
        <button
          v-if="netlogReady"
          type="button"
          class="btn btn-sm btn-icon narrow-only"
          :class="{ 'btn-on': netlogOpen }"
          data-ui="netlog"
          :data-label="t('Target log')"
          :aria-label="t('Target log (netconsole)')"
          @click="netlogOpen = !netlogOpen"
        >
          <Icon name="logs" :size="15" />
        </button>
        <button
          v-if="cecSource && !signedInToWatch"
          type="button"
          class="btn btn-sm btn-icon narrow-only"
          :class="{ 'btn-on': remoteOpen }"
          data-ui="cec"
          :data-label="t('TV remote')"
          :aria-label="t('Remote control (HDMI-CEC)')"
          @click="remoteOpen = !remoteOpen"
        >
          <Icon name="remote" :size="15" />
        </button>
        <button
          v-if="usbPad && !signedInToWatch"
          type="button"
          class="btn btn-sm btn-icon narrow-only"
          :class="{ 'btn-on': gamepadOpen }"
          data-ui="gamepad"
          :data-label="t('Gamepad')"
          :aria-label="t('Gamepad')"
          @click="gamepadOpen = !gamepadOpen"
        >
          <Icon name="gamepad" :size="15" />
        </button>
        <button
          v-for="q in quickItems"
          :key="'qm' + q.t + q.v"
          type="button"
          class="btn btn-sm menu-only"
          :data-label="quickLabel(q, targetOs)"
          :aria-label="quickLabel(q, targetOs)"
          :disabled="!!quickBusy"
          @click="pressQuick(q)"
        >
          <Icon name="play" :size="15" />
        </button>
        <!-- On a wide screen, screenshot, clip and record are one button with a
             list, and so are the two text actions. The single buttons below
             stay for a phone's More list, which already has words. -->
        <ActionMenu
          v-if="captureAny"
          class="wide-only"
          icon="camera"
          :label="t('Capture')"
          :badge="record?.on ? clock(record.seconds) : clipState?.on ? clipState.label : undefined"
          :alert="record?.on || clipState?.on"
          :title="t('Screenshot, clip, recording')"
        >
          <button
            v-if="captureItems.shot"
            type="button"
            class="am-item"
            role="menuitem"
            :title="screenshotBlocked || screenshotTitle"
            :disabled="!!screenshotBlocked || shotBusy"
            @click="screenshot"
          >
            <Icon name="camera" :size="15" /> {{ screenshotLabel }}
          </button>
          <button
            v-if="captureItems.clip && clipState"
            type="button"
            :class="['am-item', { 'rec-on': clipState.on }]"
            role="menuitem"
            :title="record?.on && !record.event ? t('The dashcam waits while a recording runs') : clipState.title"
            :disabled="clipBusy || (!!record?.on && !record.event)"
            @click="clip"
          >
            <Icon name="film" :size="15" /> {{ clipState.label }}
          </button>
          <button
            v-if="captureItems.rec && record"
            type="button"
            :class="['am-item', { 'rec-on': record.on }]"
            role="menuitem"
            :title="
              record.on
                ? record.timelapse
                  ? t('Timelapse to {file}', { file: record.file })
                  : t('Recording to {file}', { file: record.file })
                : record.blocked
                  ? t(record.blocked)
                  : t('Record the screen to the microSD card (VIDEO)')
            "
            :disabled="(!record.on && !!record.blocked) || recordBusy"
            @click="toggleRecording"
          >
            <Icon :name="record.on ? 'stop' : 'record'" :size="15" />
            {{ record.on ? t("Stop recording ({time})", { time: clock(record.seconds) }) : t("Record") }}
          </button>
        </ActionMenu>
        <ActionMenu
          v-if="textAny"
          class="wide-only"
          icon="text-select"
          :label="t('Screen text')"
          :on="selectingText"
          :disabled="!textModeLikely"
          :title="localFramesBlocked || (textModeLikely ? t('Select or copy the text on the screen') : t('The target is not showing a text screen'))"
        >
          <button
            v-if="uiShown('select')"
            type="button"
            class="am-item"
            role="menuitem"
            @click="toggleSelectText()"
          >
            <Icon name="text-select" :size="15" /> {{ selectingText ? t("Stop selecting") : t("Select text") }}
          </button>
          <button v-if="uiShown('copy')" type="button" class="am-item" role="menuitem" @click="copyScreenText()">
            <Icon name="copy" :size="15" /> {{ t("Copy the screen as text") }}
          </button>
        </ActionMenu>
        <button
          v-if="captureItems.shot"
          type="button"
          class="btn btn-sm btn-icon menu-only"
          data-ui="screenshot"
          :data-label="screenshotLabel"
          :aria-label="usbCaptureActive ? screenshotLabel : t('Save a screenshot to the microSD card')"
          :title="screenshotBlocked || screenshotTitle"
          :disabled="!!screenshotBlocked || shotBusy"
          @click="screenshot"
        >
          <Icon name="camera" :size="15" />
        </button>
        <!-- The dashcam's button: shown while it keeps the past. -->
        <button
          v-if="record && clipState && !signedInToWatch"
          type="button"
          :class="['btn', 'btn-sm', 'rec-btn', 'menu-only', { 'rec-on': clipState.on }]"
          data-ui="clip"
          :aria-label="clipState.title"
          :title="record.on && !record.event ? t('The dashcam waits while a recording runs') : clipState.title"
          :disabled="clipBusy || (record.on && !record.event)"
          @click="clip"
        >
          <Icon name="film" :size="15" />
          <span>{{ clipState.label }}</span>
        </button>
        <button
          v-if="record && !signedInToWatch"
          type="button"
          :class="['btn', 'btn-sm', 'rec-btn', 'menu-only', { 'rec-on': record.on }]"
          data-ui="record"
          :data-label="record.on ? t('Stop recording') : t('Record')"
          :aria-label="record.on ? t('Stop recording') : t('Record to the microSD card')"
          :title="
            record.on
              ? record.timelapse
                ? t('Timelapse to {file} - click to stop', { file: record.file })
                : t('Recording to {file} - click to stop', { file: record.file })
              : record.blocked
                ? t(record.blocked)
                : t('Record the screen to the microSD card (VIDEO)')
          "
          :disabled="(!record.on && !!record.blocked) || recordBusy"
          @click="toggleRecording"
        >
          <Icon :name="record.on ? 'stop' : 'record'" :size="15" />
          <span v-if="record.on" class="mono">{{ clock(record.seconds) }}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm btn-icon menu-only"
          :class="{ 'btn-on': selectingText, asking: askingSelect }"
          :disabled="!textModeLikely"
          :title="
            localFramesBlocked || (textModeLikely
              ? t('Select text on the screen with the mouse, as on a page')
              : t('The target is not showing a text screen'))
          "
          data-ui="select"
          :data-label="t('Select text')"
          :aria-label="t('Select text on the screen')"
          :aria-pressed="selectingText"
          @click="toggleSelectText()"
        >
          <Icon name="text-select" :size="15" />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-icon menu-only"
          :disabled="!textModeLikely"
          :title="
            localFramesBlocked || (textModeLikely
              ? t('Copy everything on the screen as text')
              : t('The target is not showing a text screen'))
          "
          data-ui="copy"
          :data-label="t('Copy as text')"
          :aria-label="t('Copy the screen as text')"
          @click="copyScreenText()"
        >
          <Icon name="copy" :size="15" />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-icon"
          data-ui="scale"
          :data-label="fit === 'fit' ? t('Scale: fit') : fit === 'stretch' ? t('Scale: stretch') : t('Scale: 1:1')"
          :aria-label="fit === 'fit' ? t('Scale: fit') : fit === 'stretch' ? t('Scale: stretch') : t('Scale: 1:1')"
          :title="
            fit === 'fit'
              ? t('Fit: shrink a picture bigger than the window, leave a smaller one alone')
              : fit === 'stretch'
                ? t('Stretch: fill the window, whatever the picture measures')
                : t('1:1: one screen pixel per browser pixel')
          "
          @click="fit = fit === 'fit' ? 'stretch' : fit === 'stretch' ? 'actual' : 'fit'"
        >
          <Icon
            :name="fit === 'fit' ? 'fit-shrink' : fit === 'stretch' ? 'fit-stretch' : 'fit-actual'"
            :size="15"
          />
        </button>
        <button
          v-if="keyLockSupported && !signedInToWatch"
          data-ui="keylock"
          type="button"
          class="btn btn-sm btn-icon"
          :class="{ 'btn-on': keyLockWanted }"
          :title="
            keyLockWanted
              ? t('Shortcuts go to the target in full screen: Alt+Tab, Win, Ctrl+W and Esc. Hold Esc to leave full screen.')
              : t('Shortcuts stay with this computer')
          "
          :aria-label="t('Send shortcuts to the target')"
          :aria-pressed="keyLockWanted"
          @click="keyLockWanted = !keyLockWanted"
        >
          <Icon name="keyboard-lock" :size="15" />
        </button>
        </div>
        <button
          v-if="caps.audio?.active"
          type="button"
          class="btn btn-sm btn-icon"
          :class="{ 'btn-on': soundOn, asking: soundOn && soundHeld }"
          data-ui="sound"
          :aria-label="soundOn ? t('Sound on') : t('Sound off')"
          :aria-pressed="soundOn"
          :title="
            soundOn && soundHeld
              ? t('The browser plays the sound after a click on the page')
              : soundOn
                ? t('The target\'s sound is on')
                : t('Hear the target\'s sound')
          "
          @pointerdown="soundPress"
          @keydown.enter.space="soundPress"
          @click="soundClick"
        >
          <Icon :name="soundOn ? 'volume' : 'volume-off'" :size="15" />
        </button>
        <button
          v-if="pipSupported"
          type="button"
          class="btn btn-sm btn-icon"
          :class="{ active: pipWindow }"
          data-ui="pip"
          :aria-label="t('Picture in a small window')"
          :title="t('Picture in a small window (P)')"
          @click="openPip()"
        >
          <Icon name="pip" :size="15" />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-icon"
          data-ui="fullscreen"
          :aria-label="t('Fullscreen')"
          @click="toggleFullscreen()"
        >
          <Icon name="fullscreen" :size="15" />
        </button>
      </div>
    </footer>

    <CommandPalette v-if="paletteOpen" :commands="paletteCommands" @close="paletteOpen = false" />
    <ShortcutHelp
      v-if="shortcutsOpen"
      :key-lock="keyLockWanted"
      :watch-only="signedInToWatch"
      :relative="pointerMode === 'relative'"
      @close="shortcutsOpen = false"
    />
    <ReportDialog
      v-if="reportOpen"
      :kind="reportOpen"
      :system="system"
      :status="status"
      :caps="caps"
      :values="values"
      :latency="latencyText"
      :log-allowed="!signedInToWatch"
      @close="reportOpen = null"
    />
    <TouchLoupe :at="loupe" :surface="surface" :fit="fit" />
    <ToastHost />
  </div>

  <!-- Settings, in a window of their own: the sections down one side and the
       settings beside them, full screen on a phone. -->
  <div
    v-if="settingsOpen && ready"
    class="settings-veil"
    role="dialog"
    aria-modal="true"
    :aria-label="t('Settings')"
    @click.self="settingsOpen = false"
  >
    <div class="settings-window">
      <header class="settings-window-head">
        <h2>{{ t("Settings") }}</h2>
        <button
          v-if="showTour && !tourFoldedBy"
          type="button"
          class="btn btn-sm settings-back"
          @click="settingsOpen = false"
        >
          &larr; {{ t("Back to the overview") }}
        </button>
        <button
          type="button"
          class="icon-btn"
          :aria-label="t('Close settings')"
          :title="t('Close')"
          @click="settingsOpen = false"
        >
          <Icon name="close" :size="15" />
        </button>
      </header>
      <SettingsPanel
        :schema="schema"
        :sections="sections"
        :values="values"
        :caps="caps"
        :wg-public-key="system?.wg?.publicKey ?? ''"
        :wg-error="system?.wg?.error ?? ''"
        :ts="system?.ts"
        :firmware="system?.version"
        :find-screen="findThisScreen"
        :screen-w="status?.width ?? 0"
        :screen-h="status?.height ?? 0"
        :usb-video="viewOnly ? null : input.usbVideo.value"
        :usb-video-control="caps.usb_video?.available && !viewOnly && input.connection.value === 'open' ? input.control : undefined"
        :start-section="settingsSection"
        :start-group="settingsGroup"
        :start-setting="settingsKey"
        @values="values = $event"
        @password-changed="onPasswordChanged"
        @tour="openTour"
      />
    </div>
  </div>

  <!-- Somebody else is updating this device: the picture is about to stop for
       everyone, so everyone is told, not only whoever pressed the button. -->
    <div v-if="othersUpdate" class="update-veil" role="status">
      <div class="update-card">
        <h2>{{ othersUpdate.title }}</h2>
        <p class="setting-note">{{ othersUpdate.line }}</p>
        <div v-if="othersUpdate.percent !== null" class="update-bar">
          <span :style="{ width: othersUpdate.percent + '%' }" />
        </div>
      </div>
    </div>

    <RestartOverlay />
</template>
