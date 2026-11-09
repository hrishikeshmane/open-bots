/** The lightbox's motion math: the grow-from-thumbnail morph and the swipe-to-dismiss gesture. */

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface Morph {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** Clip insets in the image's own (untransformed) pixels. */
  readonly insetX: number;
  readonly insetY: number;
  readonly radius: number;
}

/**
 * Makes the laid-out image (`to`) look like its thumbnail (`from`): the thumbnail is an
 * object-cover crop, so the image scales to cover it and a clip trims it to the thumbnail's box.
 */
export function morphFrom(from: Box, to: Box, fromRadius: number): Morph {
  const scale = Math.max(from.width / to.width, from.height / to.height);
  return {
    x: from.left + from.width / 2 - (to.left + to.width / 2),
    y: from.top + from.height / 2 - (to.top + to.height / 2),
    scale,
    insetX: (to.width - from.width / scale) / 2,
    insetY: (to.height - from.height / scale) / 2,
    radius: fromRadius / scale,
  };
}

export const morphTransform = (morph: Morph) => `translate(${morph.x}px, ${morph.y}px) scale(${morph.scale})`;
export const morphClip = (morph: Morph) => `inset(${morph.insetY}px ${morph.insetX}px round ${morph.radius}px)`;

/** True when some of the box is inside the window, so closing can shrink back into it. */
export function isOnScreen(box: Box, viewport: { readonly width: number; readonly height: number }): boolean {
  return box.width > 0 && box.height > 0 && box.left < viewport.width && box.top < viewport.height && box.left + box.width > 0 && box.top + box.height > 0;
}

/** How far a vertical drag has gone toward dismissing, 0 to 1. */
export function dragProgress(offsetY: number, viewportHeight: number): number {
  return Math.min(1, Math.abs(offsetY) / (viewportHeight * 0.4));
}

/** What a drag at `offsetY` looks like: the image shrinks a little and the backdrop thins out. */
export function dragFrame(offsetY: number, viewportHeight: number): { readonly scale: number; readonly backdrop: number } {
  const progress = dragProgress(offsetY, viewportHeight);
  return { scale: 1 - 0.25 * progress, backdrop: 1 - progress };
}

/** Apple's momentum projection (Designing Fluid Interfaces), velocity in px/ms, snappier rate 0.99. */
export const project = (velocity: number, decelerationRate = 0.99) => (velocity * decelerationRate) / (1 - decelerationRate);

/**
 * A released drag dismisses when the point it is thrown toward lies past the threshold on the side
 * it was dragged to: a long drag, or a short flick. Flicking back toward the centre keeps it open.
 */
export function shouldDismiss(offset: number, velocity: number, viewportHeight: number): boolean {
  const projected = offset + project(velocity);
  return Math.sign(projected) === Math.sign(offset) && Math.abs(projected) >= dismissThreshold(viewportHeight);
}

export const dismissThreshold = (viewportHeight: number) => Math.min(140, viewportHeight * 0.15);

export interface Sample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

/** Release velocity in px/ms over the last 100 ms of pointer samples (oldest first). */
export function releaseVelocity(samples: ReadonlyArray<Sample>): { readonly x: number; readonly y: number } {
  const last = samples.at(-1);
  if (last === undefined) return { x: 0, y: 0 };
  const first = samples.find((sample) => last.t - sample.t <= 100) ?? last;
  const dt = last.t - first.t;
  return dt > 0 ? { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt } : { x: 0, y: 0 };
}

/**
 * A spring from `from` to 0 that starts at `velocity` (px/ms), sampled once per 60 Hz frame until
 * it rests. Apple's damping ratio and response (seconds) parameters.
 */
export function springPath(from: number, velocity: number, { damping = 0.8, response = 0.3 } = {}): Array<number> {
  const omega = (2 * Math.PI) / response;
  const v0 = velocity * 1000;
  const frame = 1 / 60;
  const position = (t: number) => {
    const decay = Math.exp(-damping * omega * t);
    if (damping >= 1) return (from + (v0 + omega * from) * t) * decay;
    const omegaD = omega * Math.sqrt(1 - damping * damping);
    return decay * (from * Math.cos(omegaD * t) + ((v0 + damping * omega * from) / omegaD) * Math.sin(omegaD * t));
  };
  const path = [from];
  for (let t = frame; t < 2; t += frame) {
    const x = position(t);
    path.push(x);
    if (Math.abs(x) < 0.5 && Math.abs(x - position(t - frame)) < 0.5) break;
  }
  path[path.length - 1] = 0;
  return path;
}
