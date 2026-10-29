/**
 * Mounted once (the voice feature's overlay): a page change or a hidden tab stops all voice, so a
 * reply never keeps reading on another page and dictation never listens behind your back. A route
 * modal (Settings) over the chat is no page change: the chat is still there.
 */
import { useEffect, useState } from "react";

import { stopAllVoice } from "./stopSignal";
import { useShell } from "../../app/shell/ShellContext";

export function VoiceStopper() {
  // The page the shell shows: opening Settings over a chat keeps the chat (and its voice); leaving it stops.
  const pathname = useShell().pathname;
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
