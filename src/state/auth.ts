/*
 * The session, as the device sees it.
 *
 * Nothing about the password lives in the browser: the device sets an
 * HttpOnly cookie that this code cannot read, and every answer about who is
 * logged in comes from asking the device rather than from remembering.
 */
import { CONSOLE_HEADER, noteSignedOut } from "./device";
import { t } from "../i18n";

export interface SessionState {
  /** The device requires a login at all. */
  required: boolean;
  authenticated: boolean;
  /** Logged in with the default password; nothing else may proceed. */
  mustChange: boolean;
  user: string;
  /** A viewing token exists. What it is, the device will not say twice. */
  viewToken?: boolean;
  /** Two-factor sign-in is on: a code from an authenticator app follows the password. */
  twoFactor?: boolean;
  /** Signed in as the viewer: this console can watch and nothing else. */
  viewOnly?: boolean;
  /** A viewer password is set, so the "viewer" sign-in works. */
  viewer?: boolean;
  /**
   * Set while the device is on its open setup hotspot with no password yet: the
   * first password must come with one of these ways onto a network, because
   * setting it closes the hotspot.
   */
  setupNetwork?: SetupNetworkKind[] | null;
}

export type SetupNetworkKind = "ethernet" | "wifi" | "ap";

export interface SetupNetwork {
  network: SetupNetworkKind;
  ssid?: string;
  wifiPass?: string;
  apPass?: string;
}

/** The password was right and the device wants the code from the app next. */
export class NeedCode extends Error {}

/*
 * The viewing token: a credential for a dashboard, and for nothing else.
 *
 * It opens the MJPEG stream, one frame and the capture's figures - enough for a
 * camera card in Home Assistant - and no endpoint that can touch the target.
 * The device keeps only a hash, so the string comes back exactly once.
 */
export async function createViewToken(): Promise<string> {
  const body = await postJson("/api/v1/auth/token", {});
  const token = String(body.token ?? "");
  if (!token) throw new Error(t("the device did not return a token"));
  return token;
}

export async function revokeViewToken(): Promise<void> {
  const res = await fetch("/api/v1/auth/token", {
    method: "DELETE",
    headers: CONSOLE_HEADER,
  });
  if (res.status === 401) noteSignedOut();
  if (!res.ok) throw new Error(t("revoke failed ({status})", { status: res.status }));
}

/*
 * The agent token: what an MCP client sends to /mcp instead of signing in.
 * Reading the screen comes with it; typing and power are granted when it is
 * made. Like the viewing token, only a hash is kept and it is shown once.
 */
export interface AgentToken {
  exists: boolean;
  input: boolean;
  power: boolean;
}

export async function loadAgentToken(): Promise<AgentToken> {
  const res = await fetch("/api/v1/auth/agent-token", { headers: CONSOLE_HEADER });
  if (res.status === 401) noteSignedOut();
  if (!res.ok) throw new Error(t("could not read the agent token ({status})", { status: res.status }));
  const body = (await res.json()) as Partial<AgentToken>;
  return { exists: Boolean(body.exists), input: Boolean(body.input), power: Boolean(body.power) };
}

export async function createAgentToken(input: boolean, power: boolean): Promise<string> {
  const body = await postJson("/api/v1/auth/agent-token", { input, power });
  const token = String(body.token ?? "");
  if (!token) throw new Error(t("the device did not return a token"));
  return token;
}

export async function revokeAgentToken(): Promise<void> {
  const res = await fetch("/api/v1/auth/agent-token", { method: "DELETE", headers: CONSOLE_HEADER });
  if (res.status === 401) noteSignedOut();
  if (!res.ok) throw new Error(t("revoke failed ({status})", { status: res.status }));
}

async function postJson(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { ...CONSOLE_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = (await res.json().catch(() => ({}))) as { error?: string; needCode?: boolean };
  if (!res.ok) {
    /* A 401 from login is a wrong password; from anything else, the session is gone. */
    if (res.status === 401 && url !== "/api/v1/auth/login") noteSignedOut();
    const message = parsed.error ? t(parsed.error) : t("request failed ({status})", { status: res.status });
    throw parsed.needCode ? new NeedCode(message) : new Error(message);
  }
  return parsed as Record<string, unknown>;
}

export async function loadSession(): Promise<SessionState> {
  const res = await fetch("/api/v1/auth/session", { cache: "no-store" });
  if (!res.ok) throw new Error(t("the device did not answer ({status})", { status: res.status }));
  return (await res.json()) as SessionState;
}

/**
 * @returns true when the password in use is the default and must be changed
 * @throws NeedCode when two-factor sign-in is on and @p code is missing or wrong
 */
export async function login(user: string, password: string, code = ""): Promise<boolean> {
  /* The browser's time sets a device clock that has none (no NTP), and checks
     the code on a device that has no clock yet. */
  const now = Math.floor(Date.now() / 1000);
  const body = await postJson("/api/v1/auth/login", code ? { user, password, code, now } : { user, password, now });
  return Boolean(body.mustChange);
}

export interface TwoFactorSetup {
  /** The secret as base32, for typing into an app that cannot scan. */
  secret: string;
  uri: string;
  /** The QR code as rows of 0/1, qrSize by qrSize. */
  qrSize: number;
  qr: string;
}

export async function twoFactorBegin(): Promise<TwoFactorSetup> {
  return (await postJson("/api/v1/auth/2fa/begin", {})) as unknown as TwoFactorSetup;
}

const nowSec = () => Math.floor(Date.now() / 1000);

/** @returns the recovery codes, shown once */
export async function twoFactorEnable(password: string, code: string): Promise<string[]> {
  const body = await postJson("/api/v1/auth/2fa/enable", { password, code, now: nowSec() });
  return (body.recovery as string[]) ?? [];
}

export async function twoFactorDisable(password: string, code: string): Promise<void> {
  await postJson("/api/v1/auth/2fa/disable", { password, code, now: nowSec() });
}

/** New recovery codes; the old ones stop working. */
export async function twoFactorRecovery(password: string, code: string): Promise<string[]> {
  const body = await postJson("/api/v1/auth/2fa/recovery", { password, code, now: nowSec() });
  return (body.recovery as string[]) ?? [];
}

export async function logout(): Promise<void> {
  await postJson("/api/v1/auth/logout", {});
}

/**
 * Changing the password ends every session, including this one.
 * @returns true when the device restarts (the first password, set over the setup hotspot)
 */
export async function changePassword(
  current: string,
  next: string,
  setup?: SetupNetwork,
): Promise<boolean> {
  const body = await postJson("/api/v1/auth/password", { current, next, ...setup });
  return body.restart === true;
}

/**
 * Set the viewer's password, or remove it with @p next empty. Needs your own
 * password. Every view-only sign-in ends either way.
 */
export async function setViewerPassword(current: string, next: string): Promise<boolean> {
  const body = await postJson("/api/v1/auth/viewer", { current, next });
  return body.viewer === true;
}
