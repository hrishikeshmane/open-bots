/**
 * A Bot's computer screen: client-runtime's JPEG frame painter (one decode at a time, latest frame
 * wins). The launcher streams the frames (bot-web `connection/launcherComputer.ts`).
 */
import { createPreviewFramePainter } from "@t3tools/client-runtime/preview/server-browser-stream";

export function makeComputer() {
  return {
    /** Paints JPEG frames onto a canvas, one decode at a time. */
    framePainter: (canvas: HTMLCanvasElement, onPainted?: () => void) => createPreviewFramePainter(canvas, onPainted),
  };
}
