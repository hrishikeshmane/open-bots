import { isPhoneCredential } from "../../connection/control";

/** Set while a pairing hands over to setup; setup takes it once (in memory: never per browser). */
let justPaired = false;

/**
 * Where to go after a successful pairing. A computer goes through setup, which decides at once from
 * the install itself, not this browser: it opens your Bot when nothing blocks, or when the install
 * already has Bots (it was set up before; a new browser doesn't set it up again), and shows setup
 * only for a fresh install that still needs it. A phone always goes home: setup is the computer's.
 */
export function afterPairing(): "/welcome" | "/" {
  if (isPhoneCredential()) return "/";
  justPaired = true;
  return "/welcome";
}

/** Was setup opened by a pairing just now (rather than from Home's "Finish setting up")? Clears it. */
export function takeJustPaired(): boolean {
  const value = justPaired;
  justPaired = false;
  return value;
}
