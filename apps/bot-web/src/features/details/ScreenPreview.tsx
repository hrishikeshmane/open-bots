/**
 * Whether a live view can be seen right now (the Computer tab's frames: ./ComputerTab): in view
 * (IntersectionObserver) and the browser tab visible (visibilitychange). Frames stream only then;
 * the panel's old thumbnail (`ScreenSection`) went with the Computer tab (shell design §4.1).
 */
import { useEffect, useState } from "react";

/** Whether the frame and the tab can be seen right now. */
export function useSeen(element: Element | null): boolean {
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const onVisibility = () => setTabVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  useEffect(() => {
    if (element === null) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => setInView(entries.some((entry) => entry.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return inView && tabVisible;
}
