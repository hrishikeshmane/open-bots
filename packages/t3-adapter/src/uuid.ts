/** A fresh UUID (WebCrypto), for command, thread and message ids built outside Effect code. */
export function newId(): string {
  // @effect-diagnostics-next-line cryptoRandomUUID:off
  return globalThis.crypto.randomUUID();
}
