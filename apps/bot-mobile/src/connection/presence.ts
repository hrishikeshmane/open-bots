/**
 * Presence (the launcher's PUT /v1/presence, docs/hld/phone-loop.md §6.7): while a Bot's chat is on
 * screen and the app is in front, the app says so every 20 s, so the computer holds back that Bot's
 * push of the moment; a last "not visible" when the chat or the app goes away. bot-web's
 * lib/presence.ts does the same for a tab. A phone's report (a device token) never counts as
 * attention; the launcher lets it in with no Origin as a native client (control.ts nativeFetch).
 */
import * as Crypto from "expo-crypto";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

import { launcherControl, nativeFetch } from "./control";
import { appStorage } from "./storage";

const EVERY_MS = 20_000;
const CLIENT_KEY = "openbots.presence-client.v1";

function clientId(): string {
  const known = appStorage.getItem(CLIENT_KEY);
  if (known !== null && /^[A-Za-z0-9_-]{8,64}$/.test(known)) return known;
  const fresh = `app-${Crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  appStorage.setItem(CLIENT_KEY, fresh);
  return fresh;
}

function report(environmentId: string, body: { readonly slug: string | null; readonly threadId: string | null; readonly visible: boolean; readonly idleMs: number }): void {
  const control = launcherControl(environmentId);
  if (control === null) return;
  const view = body.slug === null ? null : { kind: "bot", slug: body.slug, threadId: body.threadId };
  void nativeFetch(`${control.url}/v1/presence`, {
    method: "PUT",
    headers: { authorization: `Bearer ${control.token}`, "content-type": "application/json" },
    body: JSON.stringify({ clientId: clientId(), view, visible: body.visible, focused: body.visible, idleMs: Math.min(Math.max(0, Math.round(body.idleMs)), 86_400_000) }),
  }).catch(() => undefined);
}

/** Reports this chat while it is mounted; `touch()` marks input (a send, an answer). */
export function useChatPresence(environmentId: string, slug: string, threadId: string | null): { readonly touch: () => void } {
  const lastInput = useRef(Date.now());
  useEffect(() => {
    let active = AppState.currentState === "active";
    const send = () => report(environmentId, { slug, threadId, visible: active, idleMs: Date.now() - lastInput.current });
    send();
    const timer = setInterval(() => {
      if (active) send();
    }, EVERY_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      active = state === "active";
      if (active) lastInput.current = Date.now();
      send();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
      report(environmentId, { slug: null, threadId: null, visible: false, idleMs: 0 });
    };
  }, [environmentId, slug, threadId]);
  return {
    touch: () => {
      lastInput.current = Date.now();
    },
  };
}
