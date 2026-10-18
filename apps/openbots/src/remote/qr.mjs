// The terminal QR code `openbots url` prints (a cloud box or a Mac mini has no browser to show one).
// Reused from T3: `renderTerminalQrCode` is copied from vendor/t3code/apps/server/src/startupAccess.ts
// (T3's `t3 pair --tailscale` prints its pairing QR with it), its types dropped and nothing else
// changed (test/url.test.mjs compares the two), over T3's own Nayuki encoder, which the adapter
// re-exports (packages/t3-adapter/src/shared/qrCode.ts) and the launcher loads through kit.mjs (the
// checkout's source under Node's type stripping, or the release package's bundle), as it loads the
// adapter's script client.
import { importKit } from "../kit.mjs";

let encoder = null;
/** The adapter's re-export of T3's encoder (`QrCode`), loaded on first use. */
export function loadQrEncoder() {
  encoder ??= importKit("t3-adapter/shared/qrCode");
  return encoder;
}

/** T3's renderer, bound to the encoder: half-block rows, two modules a character. */
export const terminalQrRenderer = (QrCode) => {
  // --- copied from T3 (startupAccess.ts renderTerminalQrCode) ---
  const renderTerminalQrCode = (value, margin = 2) => {
    const qrCode = QrCode.encodeText(value, QrCode.Ecc.MEDIUM);
    const rows = [];
    const isDark = (x, y) =>
      x >= 0 && x < qrCode.size && y >= 0 && y < qrCode.size && qrCode.getModule(x, y);

    for (let y = -margin; y < qrCode.size + margin; y += 2) {
      let row = "";

      for (let x = -margin; x < qrCode.size + margin; x += 1) {
        const topDark = isDark(x, y);
        const bottomDark = isDark(x, y + 1);

        row += topDark ? (bottomDark ? "█" : "▀") : bottomDark ? "▄" : " ";
      }

      rows.push(row);
    }

    return rows.join("\n");
  };
  // --- end of the copy ---
  return renderTerminalQrCode;
};

/** A terminal QR code of `value` (T3's renderer over T3's encoder). */
export async function terminalQr(value, margin = 2) {
  const { QrCode } = await loadQrEncoder();
  return terminalQrRenderer(QrCode)(value, margin);
}
