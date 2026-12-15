/** A message's hover time on this browser's clock: "2:14 PM", and "Friday, October 16 at 2:14 PM" in full. */
import type { MessageTime } from "@open-bots/bot-ui/chat/MessageActions";

import { appLocale } from "@open-bots/bot-kit/locale";
const SHORT = new Intl.DateTimeFormat(appLocale(), { hour: "numeric", minute: "2-digit" });
const LONG = new Intl.DateTimeFormat(appLocale(), { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

export function messageTime(iso: string): MessageTime | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  return { short: SHORT.format(at), long: LONG.format(at) };
}
