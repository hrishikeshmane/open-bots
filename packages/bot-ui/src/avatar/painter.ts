/**
 * How a pixel avatar's frame reaches the screen without the page's main thread drawing it.
 *
 * Lottie draws the frame into the avatar's svg, as it always has. Each drawing the avatar shows is
 * also copied once into a sheet: the svg as an image, which the browser rasterises with the same
 * code it draws the inline svg with, at the stage's device size. A worker owns a canvas laid over
 * the stage and copies a drawing from its sheet into it when told. Once every drawing of a beat is
 * in a sheet, a frame is one message: the page lays out, paints and composites nothing (an svg
 * frame costs a full paint and compositor update, about 1 to 2.5 ms; measured, see
 * docs/dev/performance.md "Idle page main-thread time").
 *
 * The picture is the same pixel for pixel (scripts/qa/avatar-paint-identity.mjs compares every
 * drawing of every character): the canvas sits at the stage's own origin inside its layer, and its
 * sheet is drawn at the stage's exact size. That is proven only where `provenHere` says: Chromium,
 * the page rasterised in software, 1 or 2 device pixels per CSS pixel. On a GPU raster path the
 * sheet and the inline svg differ (measured: every drawing, edges included), and a page cannot
 * read back its own svg's pixels to check, so everywhere else (and for the flat family, which
 * moves on a curve and has no held drawings) the svg draws every frame as before.
 *
 * Until a frame's drawing is in a sheet the svg shows it, so nothing is ever late or missing: the
 * canvas takes over only after the worker says it has drawn the frame the svg shows.
 */
import type { AvatarShapeId } from "@open-bots/bot-kit/domain";

import { CHARACTER } from "./characters.ts";
import { MOTION, type AvatarState, type Tier } from "./motion.ts";
import { segmentTable } from "./segments.ts";

/** What the painter needs of Lottie: draw a frame into the svg. */
export interface FrameSource {
  goToAndStop(value: number, isFrame?: boolean): void;
}

/** Messages to the paint worker. */
export type PaintMessage =
  | { readonly type: "canvas"; readonly id: number; readonly canvas: OffscreenCanvas }
  | { readonly type: "size"; readonly id: number; readonly width: number; readonly height: number }
  | { readonly type: "sheet"; readonly id: number; readonly sheet: number; readonly bitmap: ImageBitmap }
  | { readonly type: "show"; readonly id: number; readonly sheet: number; readonly row: number; readonly ack: number }
  | { readonly type: "drop"; readonly id: number };

/** The page's side of the worker and the rasteriser: a test passes its own. */
export interface PaintHost {
  readonly post: (message: PaintMessage, transfer?: ReadonlyArray<Transferable>) => void;
  /** Calls `onAck(id, token)` when the worker has drawn a `show` that asked for it. */
  readonly listen: (id: number, onAck: (token: number) => void) => () => void;
  /** An svg document as a bitmap at its own pixel size. */
  readonly rasterize: (markup: string) => Promise<ImageBitmap>;
  /** Whether this page rasterises in software (the worker asks the GPU once): only then may a canvas show. */
  readonly software: Promise<boolean>;
}

/** Device pixels per CSS pixel the canvas is proven to draw identically at (see the header). */
export const PAINTED_DPRS: ReadonlySet<number> = new Set([1, 2]);

/** What decides whether a page may paint avatars on a canvas. */
export interface Place {
  readonly dpr: number;
  /** The engine is Chromium's (Blink): `navigator.userAgentData` lists it, which no other engine implements. */
  readonly chromium: boolean;
  /** The page is rasterised in software: no GPU behind WebGL, or a software one. */
  readonly software: boolean;
}

/** Only where the canvas is proven to draw the svg's own pixels (scripts/qa/avatar-paint-identity.mjs). */
export const provenHere = (place: Place): boolean => PAINTED_DPRS.has(place.dpr) && place.chromium && place.software;

/** A WebGL renderer that is not a GPU (or no WebGL at all): the page's raster is then software too. */
export const softwareRenderer = (renderer: string | null): boolean => renderer === null || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);

/** Chromium, by the client hints only it implements (not a user-agent string, which other engines copy). */
export const isChromium = (navigatorLike: { readonly userAgentData?: { readonly brands?: ReadonlyArray<{ readonly brand: string }> } } | undefined): boolean =>
  navigatorLike?.userAgentData?.brands?.some((entry) => entry.brand === "Chromium") === true;

/** At most this many drawings per avatar go into sheets; past it the svg draws the rest. */
export const MAX_DRAWINGS = 48;

/** New drawings wait this long for company, so a beat's drawings rasterise as one sheet. */
const BATCH_MS = 250;

interface Sprite {
  readonly sheet: number;
  readonly row: number;
}

/** The frames whose drawings `state` shows at `tier`: its way in and out, its intro, loop and beats. */
export function framesOf(shape: AvatarShapeId, tier: Tier, state: AvatarState | null, changes: ReadonlyArray<number>): ReadonlyArray<number> {
  const family = CHARACTER[shape].family;
  const motion = MOTION[family];
  const name = state ?? "idle";
  const definition = motion.states[name];
  const clips = new Set(["enter", "leave", definition.intro, definition.loop, ...(definition.beats?.[tier].picks.map(([, clip]) => clip) ?? [])]);
  const table = segmentTable(family);
  const frames = new Set<number>();
  for (const clip of clips) {
    const segment = clip === undefined ? undefined : table.get(`${name}/${clip}`);
    if (segment === undefined) continue;
    for (let frame = segment.from; frame <= segment.from + segment.frames; frame += 1) frames.add(heldIn(changes, frame));
  }
  return [...frames];
}

/** The last frame in `changes` (sorted) at or before `frame`. */
function heldIn(changes: ReadonlyArray<number>, frame: number): number {
  let held = frame;
  for (const change of changes) {
    if (change > frame) break;
    held = change;
  }
  return held;
}

/**
 * Copying drawings into sheets is work the page can do later: it runs when the page is idle, a
 * piece at a time, so a load full of avatars is not held up by it (meanwhile the svg draws).
 */
const idle: Array<() => void> = [];
let idleHandle = false;
function whenIdle(task: () => void) {
  idle.push(task);
  if (idleHandle) return;
  idleHandle = true;
  const later = (run: (deadline: { timeRemaining: () => number }) => void) =>
    typeof requestIdleCallback === "function" ? requestIdleCallback(run, { timeout: 2000 }) : setTimeout(() => run({ timeRemaining: () => 8 }), 50);
  const drain = (deadline: { timeRemaining: () => number }) => {
    do idle.shift()?.();
    while (idle.length > 0 && deadline.timeRemaining() > 4);
    if (idle.length > 0) later(drain);
    else idleHandle = false;
  };
  later(drain);
}

let nextId = 1;

export class Painter {
  private readonly id = nextId++;
  private readonly canvas: HTMLCanvasElement;
  private readonly unlisten: () => void;
  private readonly resize: ResizeObserver;
  /** The canvas shows the frame (else the svg does). */
  private drawnByCanvas = false;
  /** The frame on screen, whichever draws it, and the token of the `show` that may hand it to the canvas. */
  private frame = -1;
  private token = 0;
  /** The stage's layout size (CSS px, before any transform) and the canvas's whole device pixels; null until first measured. */
  private size: { readonly width: number; readonly height: number; readonly cssWidth: number; readonly cssHeight: number } | null = null;
  private sheets = 0;
  private readonly sprites = new Map<number, Sprite>();
  private readonly byDrawing = new Map<string, Sprite>();
  private readonly pending = new Map<string, Array<number>>();
  private batch: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by `forget`: a sheet rasterised before it is not used. */
  private sheetsMade = 0;
  private destroyed = false;
  private readonly screen: MediaQueryList | null;
  /** Set once the screen changed: the svg draws every frame from then on. */
  private retired = false;
  private readonly retire = () => {
    this.forget();
    this.retired = true;
  };

  private readonly stage: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly source: FrameSource;
  private readonly host: PaintHost;
  private readonly dpr: number;
  /** At most this many drawings go into sheets; past it the svg draws the rest. */
  private readonly limit: number;

  constructor(stage: HTMLElement, svg: SVGSVGElement, source: FrameSource, host: PaintHost, dpr: number, limit = MAX_DRAWINGS) {
    [this.stage, this.svg, this.source, this.host, this.dpr, this.limit] = [stage, svg, source, host, dpr, limit];
    this.canvas = stage.ownerDocument.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.style.cssText = "position:absolute;left:0;top:0;display:none";
    stage.append(this.canvas);
    const offscreen = this.canvas.transferControlToOffscreen();
    host.post({ type: "canvas", id: this.id, canvas: offscreen }, [offscreen]);
    this.unlisten = host.listen(this.id, (token) => this.handOver(token));
    // The layout size, which a transform on the way in (a dialog that scales up) does not change.
    // A new size (a zoom) redraws every sheet: until then the svg draws.
    this.resize = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      // Watching device pixels, it also hears a zoom: the density then is not the one proven for this canvas.
      if (typeof devicePixelRatio === "number" && devicePixelRatio !== this.dpr) return this.retire();
      this.measure(entry.contentRect.width, entry.contentRect.height);
    });
    this.resize.observe(stage, { box: "device-pixel-content-box" });
    // Another screen or a zoom: the canvas is proven only at the ratio it was made for, so the svg takes over for good.
    this.screen = typeof matchMedia === "function" ? matchMedia(`(resolution: ${dpr}dppx)`) : null;
    this.screen?.addEventListener("change", this.retire);
  }

  /** Shows `frame`: from a sheet when its drawing is in one, else in the svg (and copied for next time). */
  show(frame: number) {
    this.frame = frame;
    // A zoom or another screen, even where no media query says so (a reading per frame is free).
    if (!this.retired && typeof devicePixelRatio === "number" && devicePixelRatio !== this.dpr) this.retire();
    let sprite = this.sprites.get(frame);
    // Off whole device pixels (a box at 65.7 px) the svg's edges snap where a canvas cannot follow.
    if (this.drawnByCanvas && !this.aligned()) this.toSvg();
    if (sprite !== undefined && this.drawnByCanvas) return this.host.post({ type: "show", id: this.id, ...sprite, ack: 0 });
    this.source.goToAndStop(frame, true);
    if (sprite === undefined) {
      this.keep(frame);
      sprite = this.sprites.get(frame);
      // A frame first met that holds a drawing already copied: the hidden svg told which, the canvas shows it.
      if (sprite !== undefined && this.drawnByCanvas) return this.host.post({ type: "show", id: this.id, ...sprite, ack: 0 });
    }
    if (this.drawnByCanvas) this.toSvg();
    if (sprite === undefined) return;
    // The svg shows it now; the canvas takes over once the worker has drawn the same.
    this.token += 1;
    this.host.post({ type: "show", id: this.id, ...sprite, ack: this.token });
  }

  /**
   * Copies the drawings of `frames` into a sheet ahead of time (the beats an avatar is about to
   * play), when the page is idle. Lottie draws each into the svg and back within one task, so the
   * screen never shows them.
   */
  prepare(frames: ReadonlyArray<number>) {
    whenIdle(() => {
      if (this.destroyed) return;
      const todo = frames.filter((frame) => !this.sprites.has(frame)).slice(0, this.limit);
      if (todo.length === 0) return;
      for (const frame of todo) {
        this.source.goToAndStop(frame, true);
        this.keep(frame);
      }
      if (this.frame >= 0) this.source.goToAndStop(this.frame, true);
    });
  }

  destroy() {
    this.destroyed = true;
    if (this.batch !== null) clearTimeout(this.batch);
    this.resize.disconnect();
    this.screen?.removeEventListener("change", this.retire);
    this.unlisten();
    this.host.post({ type: "drop", id: this.id });
    this.canvas.remove();
    // The svg takes over showing what the canvas showed (it lags while the canvas draws).
    if (this.drawnByCanvas && this.frame >= 0) this.source.goToAndStop(this.frame, true);
    this.svg.style.display = "";
  }

  /** Bytes of the sheets the worker holds for this avatar (4 a pixel). */
  get sheetBytes(): number {
    return this.held;
  }

  private held = 0;

  /** Whether the canvas shows the frame (else the svg does). */
  get painting(): boolean {
    return this.drawnByCanvas;
  }

  /** The identity check: the svg shows the frame on screen again, the canvas is hidden. */
  showSvg() {
    if (!this.drawnByCanvas) return;
    this.toSvg();
    if (this.frame >= 0) this.source.goToAndStop(this.frame, true);
  }

  /** The worker drew the `show` with `token`: if the svg still shows that frame, the canvas takes over. */
  private handOver(token: number) {
    if (this.destroyed || token !== this.token || this.drawnByCanvas || !this.aligned()) return;
    this.drawnByCanvas = true;
    this.canvas.style.display = "block";
    this.svg.style.display = "none";
  }

  /**
   * The avatar's box starts on a whole device pixel. Where it does not (a row under text whose line
   * height is fractional), the inline svg's edges snap to the screen in a way a canvas, a picture
   * placed in the same spot, cannot match (measured in the app: the avatar picker at y 65.73 px).
   */
  private aligned(): boolean {
    const box = (this.stage.parentElement ?? this.stage).getBoundingClientRect();
    const whole = (value: number) => Math.abs(value * this.dpr - Math.round(value * this.dpr)) < 1e-3;
    return whole(box.left) && whole(box.top);
  }

  private toSvg() {
    this.drawnByCanvas = false;
    this.token += 1;
    this.svg.style.display = "";
    this.canvas.style.display = "none";
  }

  private measure(cssWidth: number, cssHeight: number) {
    if (this.size !== null && cssWidth === this.size.cssWidth && cssHeight === this.size.cssHeight) return;
    const size = { width: Math.ceil(cssWidth * this.dpr - 1e-6), height: Math.ceil(cssHeight * this.dpr - 1e-6), cssWidth, cssHeight };
    this.size = size;
    this.canvas.style.width = `${size.width / this.dpr}px`;
    this.canvas.style.height = `${size.height / this.dpr}px`;
    this.forget();
    if (this.pending.size > 0) this.batch ??= setTimeout(() => whenIdle(() => this.rasterize()), BATCH_MS);
  }

  /** Drops every sheet (a new colour, a new size): the svg draws until they are made again. */
  forget() {
    if (this.drawnByCanvas) {
      this.toSvg();
      if (this.frame >= 0) this.source.goToAndStop(this.frame, true);
    }
    this.token += 1;
    this.sheetsMade += 1;
    // Drawings already waiting stay waiting: they rasterise as things are now.
    this.sprites.clear();
    this.byDrawing.clear();
    this.held = 0;
    // The worker lets go of the old sheets (and sizes its canvas).
    if (this.size !== null) this.host.post({ type: "size", id: this.id, width: this.size.width, height: this.size.height });
  }

  /** Remembers the drawing the svg shows now as `frame`'s, and puts it in the next sheet if it is new. */
  private keep(frame: number) {
    if (this.retired) return;
    const drawing = this.svg.innerHTML;
    const known = this.byDrawing.get(drawing);
    if (known !== undefined) return void this.sprites.set(frame, known);
    const waiting = this.pending.get(drawing);
    if (waiting !== undefined) return void waiting.push(frame);
    if (this.byDrawing.size + this.pending.size >= this.limit) return;
    this.pending.set(drawing, [frame]);
    this.batch ??= setTimeout(() => whenIdle(() => this.rasterize()), BATCH_MS);
  }

  /** One sheet of every waiting drawing, a row each, drawn by the browser from the svg's own markup. */
  private rasterize() {
    this.batch = null;
    // Not measured yet: the first measure sends them.
    if (this.destroyed || this.pending.size === 0 || this.size === null) return;
    const drawings = [...this.pending];
    this.pending.clear();
    const { width, height, cssWidth, cssHeight } = this.size;
    const sheet = this.sheets++;
    const color = getComputedStyle(this.svg).color;
    const view = ["viewBox", "preserveAspectRatio"].map((name) => `${name}="${this.svg.getAttribute(name) ?? ""}"`).join(" ");
    // The stage's exact size, not its whole pixels: the drawing lands where the inline svg's does.
    const rows = drawings.map(([drawing], row) => `<svg x="0" y="${row * height}" width="${cssWidth * this.dpr}" height="${cssHeight * this.dpr}" overflow="visible" ${view}>${drawing}</svg>`);
    const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height * drawings.length}" shape-rendering="crispEdges" style="color:${color}">${rows.join("")}</svg>`;
    void this.copy(markup, drawings, sheet);
  }

  private async copy(markup: string, drawings: ReadonlyArray<readonly [string, ReadonlyArray<number>]>, sheet: number) {
    const made = this.sheetsMade;
    // Not a software raster: a sheet would not match the svg, so the svg draws from now on.
    if (!(await this.host.software)) return this.retire();
    const bitmap = await this.host.rasterize(markup).catch(() => null);
    if (bitmap === null) return;
    if (this.destroyed || this.retired || made !== this.sheetsMade) return bitmap.close();
    this.held += bitmap.width * bitmap.height * 4;
    this.host.post({ type: "sheet", id: this.id, sheet, bitmap }, [bitmap]);
    drawings.forEach(([drawing, frames], row) => {
      const sprite = { sheet, row };
      this.byDrawing.set(drawing, sprite);
      for (const frame of frames) this.sprites.set(frame, sprite);
    });
  }
}

/** The worker's code: it runs in its own thread from a blob (the app's policy allows blob: workers). */
function paintWorker() {
  interface Canvas {
    readonly canvas: OffscreenCanvas;
    readonly context: OffscreenCanvasRenderingContext2D;
    readonly sheets: Map<number, ImageBitmap>;
  }
  const canvases = new Map<number, Canvas>();
  const scope = self as unknown as { onmessage: (event: MessageEvent<PaintMessage>) => void; postMessage: (message: unknown) => void; requestAnimationFrame: (run: () => void) => number };
  const drop = (entry: Canvas) => {
    for (const bitmap of entry.sheets.values()) bitmap.close();
    entry.sheets.clear();
  };
  // Once: what renders WebGL here. A GPU means the page is rasterised on it too, where the sheet is
  // not proven to match the svg. The context is let go of at once.
  let renderer: string | null = null;
  try {
    const gl = new OffscreenCanvas(1, 1).getContext("webgl");
    if (gl !== null) {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = info === null ? "unknown" : String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    renderer = null;
  }
  scope.postMessage({ renderer });
  scope.onmessage = (event) => {
    const message = event.data;
    if (message.type === "canvas") {
      const context = message.canvas.getContext("2d")!;
      // The copy is pixel for pixel: never filtered.
      context.imageSmoothingEnabled = false;
      canvases.set(message.id, { canvas: message.canvas, context, sheets: new Map() });
      return;
    }
    const entry = canvases.get(message.id);
    if (entry === undefined) return;
    if (message.type === "size") {
      drop(entry);
      entry.canvas.width = message.width;
      entry.canvas.height = message.height;
      // A new size resets the context's state.
      entry.context.imageSmoothingEnabled = false;
    } else if (message.type === "sheet") entry.sheets.set(message.sheet, message.bitmap);
    else if (message.type === "drop") {
      drop(entry);
      canvases.delete(message.id);
    } else {
      const bitmap = entry.sheets.get(message.sheet);
      if (bitmap === undefined) return;
      const { width, height } = entry.canvas;
      entry.context.clearRect(0, 0, width, height);
      entry.context.drawImage(bitmap, 0, message.row * height, width, height, 0, 0, width, height);
      // Answered after the next frame, by when the drawing has reached the screen.
      if (message.ack !== 0) (scope.requestAnimationFrame ?? ((run: () => void) => setTimeout(run, 16)))(() => scope.postMessage({ id: message.id, ack: message.ack }));
    }
  };
}

let pageHost: PaintHost | null | undefined;

/**
 * The page's paint host, or null where the painter is not proven or cannot run: another engine,
 * a density other than 1x or 2x, no OffscreenCanvas or workers. Whether the raster is software
 * is known a moment later (`software`); until then, and if it is not, the svg draws.
 */
export function paintHost(dpr: number): PaintHost | null {
  if (!PAINTED_DPRS.has(dpr) || !isChromium(typeof navigator === "undefined" ? undefined : (navigator as never))) return null;
  if (pageHost !== undefined) return pageHost;
  pageHost = null;
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap !== "function" || typeof ResizeObserver === "undefined" || typeof HTMLCanvasElement === "undefined" || !("transferControlToOffscreen" in HTMLCanvasElement.prototype)) return null;
  let worker: Worker;
  try {
    worker = new Worker(URL.createObjectURL(new Blob([`(${paintWorker.toString()})()`], { type: "text/javascript" })));
  } catch {
    return null;
  }
  const listeners = new Map<number, (token: number) => void>();
  let answered: (software: boolean) => void = () => undefined;
  const software = new Promise<boolean>((resolve) => (answered = resolve));
  worker.onmessage = (event: MessageEvent<{ readonly id: number; readonly ack: number } | { readonly renderer: string | null }>) => {
    const data = event.data;
    if ("renderer" in data) return answered(softwareRenderer(data.renderer));
    listeners.get(data.id)?.(data.ack);
  };
  worker.onerror = () => answered(false);
  pageHost = {
    post: (message, transfer = []) => worker.postMessage(message, [...transfer]),
    listen: (id, onAck) => {
      listeners.set(id, onAck);
      return () => listeners.delete(id);
    },
    rasterize: async (markup) => {
      const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return await createImageBitmap(image);
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    software,
  };
  return pageHost;
}
