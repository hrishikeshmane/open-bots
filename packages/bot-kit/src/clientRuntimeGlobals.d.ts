/**
 * bot-kit compiles with `lib: ["ESNext"]` (no DOM, by design). Its tests reach T3's client
 * runtime through `@open-bots/t3-adapter/fixtures`, and since .3841 that runtime's
 * connection registry reads `globalThis.location` (to refuse plain-HTTP routes from an HTTPS
 * page). Only that one name is declared, as absent; nothing else of the DOM comes in.
 */
declare var location: { readonly protocol: string } | undefined;
