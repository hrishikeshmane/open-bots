/**
 * Mounted once (the voice feature's overlay): a route change or a hidden tab stops all voice, so a
 * reply never keeps reading on another page and dictation never listens behind your back.
 */
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { stopAllVoice } from "./stopSignal";

export function VoiceStopper() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [shown, setShown] = useState(pathname);
  useEffect(() => {
    if (pathname === shown) return;
    setShown(pathname);
    stopAllVoice();
  }, [pathname, shown]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") stopAllVoice();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, []);
  return null;
}
