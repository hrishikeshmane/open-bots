/** The part of lottie-web's light SVG player (./lottie-light.js, NOTICES.md) that the avatar uses. */
export interface LottieAnimation {
  goToAndStop(value: number, isFrame?: boolean): void;
  destroy(): void;
}

export interface LottieParams {
  readonly container: Element;
  readonly renderer: "svg";
  readonly loop: boolean;
  readonly autoplay: boolean;
  readonly animationData: unknown;
  readonly rendererSettings?: { readonly viewBoxOnly?: boolean; readonly className?: string };
}

declare const lottie: { loadAnimation(params: LottieParams): LottieAnimation };
export default lottie;
