// Ending a sign-in and saying so from the server's answer (`openbots sessions --revoke`,
// `openbots devices --revoke`): the server is told to end each one, then asked again what it still
// has. A command it ran without an error is not that answer: a pairing made just before can become
// a new sign-in while the old one is being ended.

/** Answers asked for at most: what the last one still names is left, for the person to run it again. */
const MOST_READS = 3;

/**
 * Ends everything `list()` names until an answer names nothing; what the last answer still named
 * (`[]`: all gone). `first`: an answer already in hand. Throws when the server doesn't answer: then
 * nobody knows, and the caller says that.
 */
export function endSignIns({ list, end }, first = list()) {
  let named = first;
  for (let read = 1; named.length > 0 && read < MOST_READS; read += 1) {
    for (const one of named) end(one);
    named = list();
  }
  return named;
}
