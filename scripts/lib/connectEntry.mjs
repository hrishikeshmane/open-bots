// The entry of dist/openbots-connect.mjs (scripts/lib/bundleKit.mjs --connect): `openbots connect`
// as one file, with T3's QR encoder (through the adapter, as the launcher's kit loads it) inlined
// for --print. `node openbots-connect.mjs user@host` on a computer with only Node and ssh.
import { QrCode } from "../../packages/t3-adapter/src/shared/qrCode.ts";
import { connectMain } from "../../apps/openbots/src/connect.mjs";
import { keepLoopbackOffProxy } from "../../apps/openbots/src/loopbackProxy.mjs";
import { terminalQrRenderer } from "../../apps/openbots/src/remote/qr.mjs";

// Its checks of the forwarded ports are loopback calls: never through an HTTP(S)_PROXY (qa-4 s-01).
keepLoopbackOffProxy();
process.exit(await connectMain(process.argv.slice(2), { qr: async (text) => terminalQrRenderer(QrCode)(text), cli: "node openbots-connect.mjs" }));
