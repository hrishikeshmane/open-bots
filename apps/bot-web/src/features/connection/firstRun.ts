import { isPhoneCredential } from "../../connection/control";

/** Set while a pairing hands over to setup; setup takes it once (in memory: never per browser). */
let justPaired = false;
/**
 * Set by a pairing: the landing after it may make OpenBot when the install has no Bots (a fresh
 * install). Taken once, so a Bot deleted later is never made again by itself, in any browser.
 */
let openBotOffer = false;

/**
 * Where to go after a successful pairing. A computer goes through setup, which decides at once from
 * the install itself, not this browser: it opens your Bot when nothing blocks, or when the install
 * already has Bots (it was set up before; a new browser doesn't set it up again), and shows setup
 * only for a fresh install that still needs it. A phone always goes home: setup is the computer's.
 */
export function afterPairing(): "/welcome" | "/" {
  if (isPhoneCredential()) return "/";
  justPaired = true;
  openBotOffer = true;
  return "/welcome";
}

/** May this page make OpenBot by itself (a pairing just landed here)? */
export const openBotOffered = (): boolean => openBotOffer;

/** OpenBot is being made: the offer is spent. */
export function takeOpenBotOffer(): void {
  openBotOffer = false;
}

/** Was setup opened by a pairing just now (rather than from Home's "Finish setting up")? Clears it. */
export function takeJustPaired(): boolean {
  const value = justPaired;
  justPaired = false;
  return value;
}
