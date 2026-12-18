// Adapted from T3 Code apps/web/src/components/chat/ExpandedImageDialog.tsx @ 295a0a7332 (SYNC.md).
// The dialog, close button, previous and next with the arrow keys, the "name (i/n)" caption, the
// failure state and focus return as upstream, with plain props instead of T3's preview atom.
// Dropped: video, MediaActions, SnapShot accessibility details, MorphIcon, context-menu checks,
// composerFloatingLayerProps and the thread overlay registry. Added: the image grows from its
// thumbnail and shrinks back into it (WAAPI, transform, clip-path and opacity), and on touch a
// vertical swipe drags it away (lightboxMotion.ts). Opened or closed from the keyboard (Enter on
// a thumbnail, Esc) it appears and goes at once: a key never animates (Emil's frequency rule).
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "../components/button";
import { Dialog, DialogBackdrop, DialogPortal, DialogTitle, DialogViewport } from "../components/dialog";
import { lastInputWasPointer } from "../lib/inputModality";
import { prefersReducedMotion } from "../lib/reducedMotion";
import { dragFrame, dragProgress, isOnScreen, morphClip, morphFrom, morphTransform, releaseVelocity, shouldDismiss, springPath, type Box, type Sample } from "./lightboxMotion";
import { ZoomableImage, type ZoomableImageHandle } from "./ZoomableImage";

export interface LightboxImage {
  readonly src: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
}

export interface ExpandedImageDialogProps {
  readonly images: ReadonlyArray<LightboxImage>;
  readonly index: number;
  /** The opener's on-screen box: the image grows out of it and, while it is still visible, shrinks back into it. */
  readonly origin?: DOMRect | null | undefined;
  readonly onClose: () => void;
}

/** A CSS time token in ms (`280ms`, or `.28s` as the minified CSS spells it). */
const readMs = (token: string, fallback: number) => {
  const text = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number)) return fallback;
  return text.endsWith("ms") ? number : text.endsWith("s") ? number * 1000 : fallback;
};
/** The open and close morphs' times (theme.css), read when each starts. */
const openMs = () => readMs("--duration-lightbox", 280);
const closeMs = () => readMs("--duration-lightbox-exit", 240);
/** The chat thumbnail's corner (rounded-xl), which the morph starts from. */
const THUMBNAIL_RADIUS = 12;
/** One pixel past the image's own corner, so its ring survives the clip. */
const OPEN_CLIP = "inset(-1px round 9px)";
const SLOP = 10;

const EASE = { "--ease-out": "cubic-bezier(0.23, 1, 0.32, 1)", "--ease-drawer": "cubic-bezier(0.32, 0.72, 0, 1)" } as const;
const ease = (token: keyof typeof EASE) => getComputedStyle(document.documentElement).getPropertyValue(token).trim() || EASE[token];
const reducedMotion = prefersReducedMotion;
const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

const MEDIA_STATE_CLASS_NAME =
  "flex aspect-auto h-48 min-h-0 w-[min(var(--media-width),32rem)] flex-col items-center justify-center gap-3 rounded-lg border border-border/70 bg-black p-6 text-center text-sm text-white shadow-2xl";

interface Drag {
  readonly pointerId: number;
  startX: number;
  startY: number;
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  active: boolean;
  samples: Array<Sample>;
}

/** The translation part of a live `translate() scale()` transform about the element's centre. */
function liveOffset(element: HTMLElement): { x: number; y: number } {
  const transform = getComputedStyle(element).transform;
  if (!transform || transform === "none") return { x: 0, y: 0 };
  const matrix = new DOMMatrixReadOnly(transform);
  return { x: matrix.m41 - (element.offsetWidth / 2) * (1 - matrix.a), y: matrix.m42 - (element.offsetHeight / 2) * (1 - matrix.d) };
}

export function ExpandedImageDialog({ images, index: startIndex, origin = null, onClose }: ExpandedImageDialogProps) {
  const [imageOffset, setImageOffset] = useState(0);
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null);
  const zoomableImageRef = useRef<ZoomableImageHandle>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  // Only a press that starts and ends on the empty area closes; a drag across it does not (upstream #45051).
  const emptyAreaPressRef = useRef(false);
  const popupRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const motion = useRef({ closing: false, done: false, suppressClick: false, drag: null as Drag | null });
  const [returnFocus] = useState(() => {
    const target = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return { target, focusVisible: target?.matches(":focus-visible") ?? false };
  });

  const imageCount = images.length;
  const index = imageCount > 0 ? (((startIndex + imageOffset) % imageCount) + imageCount) % imageCount : 0;
  const item = images[index];
  const failed = item !== undefined && (!item.src || failedImageSrc === item.src);
  const morphing = imageOffset === 0 && origin !== null;

  const chrome = () => Array.from(popupRef.current?.querySelectorAll<HTMLElement>("[data-lightbox-chrome]") ?? []);
  const fadeLayers = () => [backdropRef.current, ...chrome()].filter((element) => element !== null);

  // The portal mounts a render after the dialog, so the open fade starts when the popup attaches.
  const attachPopup = useCallback((popup: HTMLDivElement | null) => {
    popupRef.current = popup;
    if (popup === null || !lastInputWasPointer()) return;
    for (const layer of fadeLayers()) layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: openMs(), easing: ease("--ease-out") });
  }, []);

  // The image stays hidden until the first one (or its failure) has its laid-out box, then grows in.
  const [reveal, setReveal] = useState<"morph" | "fade" | null>(null);
  const onSized = useCallback(() => setReveal((current) => current ?? (morphing ? "morph" : "fade")), [morphing]);
  useLayoutEffect(() => {
    if (failed) setReveal((current) => current ?? "fade");
  }, [failed]);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (reveal === null || stage === null || !lastInputWasPointer()) return;
    if (reveal === "morph" && origin !== null && !reducedMotion() && isOnScreen(origin, viewport())) {
      const morph = morphFrom(origin, stage.getBoundingClientRect(), THUMBNAIL_RADIUS);
      stage.animate([{ transform: morphTransform(morph), clipPath: morphClip(morph) }, { transform: "none", clipPath: OPEN_CLIP }], { duration: openMs(), easing: ease("--ease-drawer") });
    } else {
      stage.animate([{ opacity: 0, transform: reducedMotion() ? "none" : "scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: openMs(), easing: ease("--ease-out") });
    }
  }, [reveal]);

  const finish = () => {
    if (motion.current.done) return;
    motion.current.done = true;
    // The host unmounts the dialog outright, so Base UI never runs finalFocus. Preserve mouse focus when Escape closes it.
    flushSync(onClose);
    const { target, focusVisible } = returnFocus;
    if (target?.isConnected) target.focus({ preventScroll: true, focusVisible });
  };

  // Every close starts from what is on screen now (mid-open, mid-drag, mid-settle).
  const close = () => {
    if (motion.current.closing) return;
    motion.current.closing = true;
    motion.current.drag = null;
    const stage = stageRef.current;
    const layers = fadeLayers();
    if (stage === null) return finish();
    if (!lastInputWasPointer()) {
      for (const element of [stage, ...layers]) for (const animation of element.getAnimations()) animation.cancel();
      return finish();
    }
    const live = getComputedStyle(stage);
    const from = { transform: live.transform, opacity: live.opacity, clipPath: live.clipPath };
    const layerOpacity = layers.map((layer) => getComputedStyle(layer).opacity);
    for (const element of [stage, ...layers]) {
      for (const animation of element.getAnimations()) animation.cancel();
      element.style.transform = "";
      element.style.opacity = "";
    }
    const reduce = reducedMotion();
    const box: Box = stage.getBoundingClientRect();
    const morph = !reduce && reveal === "morph" && morphing && !failed && origin !== null && isOnScreen(origin, viewport()) ? morphFrom(origin, box, THUMBNAIL_RADIUS) : null;
    const options = { duration: closeMs(), fill: "forwards" } as const;
    const animations = [
      morph
        ? stage.animate([{ ...from, clipPath: from.clipPath === "none" ? OPEN_CLIP : from.clipPath }, { transform: morphTransform(morph), clipPath: morphClip(morph), opacity: 1 }], { ...options, easing: ease("--ease-drawer") })
        : stage.animate(
            [
              { transform: from.transform, opacity: from.opacity },
              { transform: reduce ? from.transform : `${from.transform === "none" ? "" : from.transform} scale(0.96)`, opacity: 0 },
            ],
            { ...options, easing: ease("--ease-out") },
          ),
      ...layers.map((layer, i) => layer.animate([{ opacity: layerOpacity[i] }, { opacity: 0 }], { ...options, easing: ease("--ease-out") })),
    ];
    void Promise.all(animations.map((animation) => animation.finished)).then(finish, finish);
  };

  const showDrag = (x: number, y: number) => {
    const stage = stageRef.current;
    if (stage === null) return;
    const frame = dragFrame(y, window.innerHeight);
    stage.style.transform = `translate(${x}px, ${y}px) scale(${frame.scale})`;
    if (backdropRef.current) backdropRef.current.style.opacity = String(frame.backdrop);
    const chromeOpacity = String(Math.max(0, 1 - 4 * dragProgress(y, window.innerHeight)));
    for (const element of chrome()) element.style.opacity = chromeOpacity;
  };

  // Springs back from the release point at the finger's velocity (Apple: damping 0.8, response 0.3 s).
  const settle = (drag: Drag, velocity: { x: number; y: number }) => {
    const stage = stageRef.current;
    const layers = fadeLayers();
    for (const element of [stage, ...layers]) {
      if (element === null) continue;
      element.style.transform = "";
      element.style.opacity = "";
    }
    if (stage === null || reducedMotion()) return;
    const pathX = springPath(drag.x, velocity.x);
    const pathY = springPath(drag.y, velocity.y);
    const frames = Math.max(pathX.length, pathY.length);
    const at = (path: Array<number>, i: number) => path[Math.min(i, path.length - 1)] ?? 0;
    const frameAt = Array.from({ length: frames }, (_, i) => ({ x: at(pathX, i), y: at(pathY, i), ...dragFrame(at(pathY, i), window.innerHeight) }));
    const options = { duration: ((frames - 1) * 1000) / 60, easing: "linear" };
    stage.animate(
      frameAt.map((frame) => ({ transform: `translate(${frame.x}px, ${frame.y}px) scale(${frame.scale})` })),
      options,
    );
    if (backdropRef.current) backdropRef.current.animate(frameAt.map((frame) => ({ opacity: frame.backdrop })), options);
    for (const element of chrome()) element.animate(frameAt.map((frame) => ({ opacity: Math.max(0, 1 - 4 * dragProgress(frame.y, window.innerHeight)) })), options);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    motion.current.suppressClick = false;
    // One finger at a time; a zoomed image pans instead.
    if (event.pointerType !== "touch" || motion.current.closing || motion.current.drag || zoomableImageRef.current?.isZoomed()) return;
    motion.current.drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, baseX: 0, baseY: 0, x: 0, y: 0, active: false, samples: [] };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = motion.current.drag;
    const stage = stageRef.current;
    if (drag?.pointerId !== event.pointerId || stage === null) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) < SLOP) return;
      if (Math.abs(dy) <= Math.abs(dx)) {
        motion.current.drag = null;
        return;
      }
      // Grabbing it mid-settle picks it up where it is.
      const base = liveOffset(stage);
      for (const element of [stage, ...fadeLayers()]) for (const animation of element.getAnimations()) animation.cancel();
      Object.assign(drag, { active: true, startX: event.clientX, startY: event.clientY, baseX: base.x, baseY: base.y });
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    drag.x = drag.baseX + event.clientX - drag.startX;
    drag.y = drag.baseY + event.clientY - drag.startY;
    drag.samples = [...drag.samples.filter((sample) => event.timeStamp - sample.t <= 100), { t: event.timeStamp, x: drag.x, y: drag.y }];
    showDrag(drag.x, drag.y);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = motion.current.drag;
    if (drag?.pointerId !== event.pointerId) return;
    motion.current.drag = null;
    if (!drag.active) return;
    motion.current.suppressClick = true;
    const velocity = cancelled ? { x: 0, y: 0 } : releaseVelocity(drag.samples);
    if (!cancelled && shouldDismiss(drag.y, velocity.y, window.innerHeight)) close();
    else settle(drag, velocity);
  };

  const navigateImage = (direction: -1 | 1) => {
    setImageOffset((current) => current + direction);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (zoomableImageRef.current?.pan(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (imageCount <= 1) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      navigateImage(-1);
      return;
    }
    if (event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    navigateImage(1);
  };

  if (!item) return null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPortal>
        {/* Media opens from inside other overlays (a composer chip, the file viewer), so it sits above them. */}
        <DialogBackdrop className="z-[60] transition-none" ref={backdropRef} variant="media" />
        <DialogViewport className="z-[60] grid-rows-1 place-items-center px-4 pb-6 pt-[calc(var(--native-titlebar-height,0px)+1.5rem)] [-webkit-app-region:no-drag]">
          <DialogPrimitive.Popup
            className="relative row-start-1 flex h-full max-h-[92vh] min-h-0 w-[92vw] min-w-0 max-w-[92vw] flex-col items-center justify-center overflow-visible outline-none [--media-width:92vw] [--media-height:min(calc((100vh-var(--native-titlebar-height,0px))*0.86),calc(100vh-var(--native-titlebar-height,0px)-160px))] sm:[--media-width:calc(92vw-96px)]"
            data-testid="lightbox"
            finalFocus={() => returnFocus.target}
            initialFocus={closeButtonRef}
            onPointerDown={(event) => {
              emptyAreaPressRef.current = event.target === event.currentTarget;
            }}
            // A press released on the image still clicks the popup, their common ancestor.
            onPointerUp={(event) => {
              if (event.target !== event.currentTarget) emptyAreaPressRef.current = false;
            }}
            onClick={(event) => {
              if (emptyAreaPressRef.current && event.target === event.currentTarget) close();
              emptyAreaPressRef.current = false;
            }}
            onKeyDown={onKeyDown}
            ref={attachPopup}
          >
            <DialogTitle className="sr-only">Expanded image preview</DialogTitle>
            <Button aria-label="Back, close image preview" className="absolute left-0 top-0 z-20 max-[8rem]:left-1/2 max-[8rem]:-translate-x-1/2" data-lightbox-chrome="" onClick={close} ref={closeButtonRef} size="sm" type="button" variant="media-close">
              <ArrowLeftIcon aria-hidden="true" />
              Back
            </Button>
            {imageCount > 1 && (
              <Button
                aria-label="Previous image"
                className="left-0 top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
                data-lightbox-chrome=""
                onClick={() => navigateImage(-1)}
                size="icon"
                type="button"
                variant="media-navigation"
              >
                <ChevronLeftIcon className="size-5" />
              </Button>
            )}
            <div className="relative isolate z-10 flex max-h-full max-w-[var(--media-width)] flex-col items-center">
              <div
                className="w-fit"
                onClickCapture={(event) => {
                  // A swipe that springs back is not a tap on the image.
                  if (!motion.current.suppressClick) return;
                  motion.current.suppressClick = false;
                  event.stopPropagation();
                }}
                onLostPointerCapture={(event) => endDrag(event, true)}
                onPointerCancel={(event) => endDrag(event, true)}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={(event) => endDrag(event, false)}
                ref={stageRef}
                style={reveal === null ? { opacity: 0 } : undefined}
              >
                {failed ? (
                  <div className={`${MEDIA_STATE_CLASS_NAME} touch-none`} role="alert">
                    <p>Image unavailable. The file may have been moved or deleted.</p>
                  </div>
                ) : (
                  <ZoomableImage
                    key={`${index}:${item.src}`}
                    mimeType={item.mimeType}
                    name={item.name}
                    onError={() => setFailedImageSrc(item.src)}
                    onSized={onSized}
                    ref={zoomableImageRef}
                    src={item.src}
                  />
                )}
              </div>
              <div className="mt-2 flex max-w-[var(--media-width)] items-center justify-center gap-1.5 text-xs text-white/80 max-sm:px-10" data-lightbox-chrome="">
                <span aria-atomic="true" aria-live="polite" className="truncate">
                  {item.name}
                  {imageCount > 1 ? ` (${index + 1}/${imageCount})` : ""}
                </span>
              </div>
            </div>
            {imageCount > 1 && (
              <Button
                aria-label="Next image"
                className="right-0 top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
                data-lightbox-chrome=""
                onClick={() => navigateImage(1)}
                size="icon"
                type="button"
                variant="media-navigation"
              >
                <ChevronRightIcon className="size-5" />
              </Button>
            )}
          </DialogPrimitive.Popup>
        </DialogViewport>
      </DialogPortal>
    </Dialog>
  );
}
