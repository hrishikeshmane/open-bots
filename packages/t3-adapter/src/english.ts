/**
 * Starts T3's translation library in English. From v0.1.18 the client packages build even their
 * plain error texts through `gt-i18n`, which throws until it is started ("Cannot read I18nConfig
 * before it has been initialized"): a pairing then failed with that text in place of the server's
 * answer. OpenBots is English only, so nothing is loaded and nothing is asked of a network.
 *
 * Import it before any `@t3tools/client-runtime` or `@t3tools/shared` module, in every file another
 * package or a script starts from. It is set up when the call returns: the promise only covers the
 * translations of another language.
 */
import { initializeGT } from "gt-i18n";

void initializeGT({ defaultLocale: "en", locales: ["en"] });
