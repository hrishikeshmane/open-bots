/**
 * A phone signing itself out, for the web app and the phone app alike. Only the computer can end a
 * phone's sign-in: the phone forgetting its own key leaves it signed in there (its server session for
 * up to 30 days, its notifications on). So the phone asks first and clears itself once the computer
 * answered; with no answer it says so and keeps its key, which is what trying again needs.
 */
import type { DeviceRevoked } from "./devices.ts";
import type { ControlResult } from "./transport.ts";

export type PhoneSignOut = { readonly told: true } | { readonly told: false; readonly error: string };

/** How long the computer has to answer: asleep, it would hold the request for minutes. */
export const PHONE_SIGN_OUT_MS = 15_000;
const NO_ANSWER = "Can't reach your computer right now.";

/** `signOut`: `DELETE /v1/devices/self`; `wait(ms)`: the caller's timer. A 401 is a phone the computer signed out already. */
export async function signOutPhone(signOut: () => Promise<ControlResult<DeviceRevoked>>, wait: (ms: number) => Promise<unknown>): Promise<PhoneSignOut> {
  const answer = await Promise.race([signOut().catch(() => null), wait(PHONE_SIGN_OUT_MS).then(() => null)]);
  if (answer === null) return { told: false, error: NO_ANSWER };
  return answer.ok || answer.status === 401 ? { told: true } : { told: false, error: answer.error };
}

/** What a phone says when its computer didn't confirm the sign-out. "May": the request can have landed with its answer lost. */
export const phoneNotTold = (error: string): string => `${error} This phone may still be signed in there. Try again, or sign it out on the computer: Settings › Computer › Manage devices.`;
