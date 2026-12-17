/**
 * Toasts are T3's (bot-ui components/toast.tsx, mounted in app/App.tsx as T3 mounts them):
 * top-right under the chat's pill (a phone: across the top), stacked, swiped away, paused while
 * hovered or focused. `toast` is T3's `toastManager.add` with OpenBots' timing: an error stays
 * 8 s; the rest 4 s, 2 s more with an action and 2 s more with a second line, so there is time to
 * reach Undo or read it. An action closes its toast; with a second line it sits on a row of its own
 * at the end (T3's `stackedThreadToast` layout), so a short title stays on one line on a phone.
 */
import { toastManager } from "@open-bots/bot-ui/components/toast";

import { currentReachCause, withReachCause } from "./reach";

export const ERROR_TOAST_MS = 8_000;
export const INFO_TOAST_MS = 4_000;
const EXTRA_MS = 2_000;

export interface ToastOptions extends Omit<Parameters<typeof toastManager.add>[0], "type" | "title" | "description"> {
  readonly type?: "info" | "error" | "success";
  readonly title: string;
  readonly description?: string | undefined;
}

export function toast(options: ToastOptions): string {
  const { type = "info", actionProps, ...given } = options;
  // A command tried while the connection is down says the cause the page's notice says.
  const cause = currentReachCause();
  const rest = { ...given, title: withReachCause(given.title, cause) };
  const description = given.description === undefined ? undefined : withReachCause(given.description, cause);
  const id: string = toastManager.add({
    type,
    timeout: type === "error" ? ERROR_TOAST_MS : INFO_TOAST_MS + (actionProps ? EXTRA_MS : 0) + (description ? EXTRA_MS : 0),
    priority: type === "error" ? "high" : "low",
    ...rest,
    ...(description ? { description } : {}),
    ...(actionProps && description ? { data: { ...rest.data, actionLayout: "stacked-end" as const } } : {}),
    ...(actionProps
      ? {
          actionProps: {
            ...actionProps,
            onClick: (event) => {
              toastManager.close(id);
              actionProps.onClick?.(event);
            },
          },
        }
      : {}),
  });
  return id;
}

export { toastManager };
