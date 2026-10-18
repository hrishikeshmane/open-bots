/**
 * Measures the phone chat header's pill for `phoneHeaderFit` (headerFit.ts): before paint, again
 * when the room changes (a rotation, a resize) and once the fonts are in. Each text is measured at
 * its own width: the name and title through their truncating spans' `scrollWidth`, the access words
 * through a zero-width copy (`measure`), so a dropped text can come back when there is room.
 */
import { useLayoutEffect, useRef, useState } from "react";

import { phoneHeaderFit, type PhoneHeaderFit } from "./headerFit";

const ALL: PhoneHeaderFit = { accessText: true, title: true };

export function usePhoneHeaderFit(enabled: boolean, texts: { readonly name: string; readonly title: string | null; readonly access: string | null }) {
  const room = useRef<HTMLSpanElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const column = useRef<HTMLSpanElement>(null);
  const name = useRef<HTMLSpanElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  const accessText = useRef<HTMLSpanElement>(null);
  const accessMeasure = useRef<HTMLSpanElement>(null);
  const accessButton = useRef<HTMLButtonElement>(null);
  const [fit, setFit] = useState<PhoneHeaderFit>(ALL);
  useLayoutEffect(() => {
    if (!enabled) return;
    const measure = () => {
      const box = room.current;
      const shell = pill.current;
      // A side chat's column holds the name and the title; the home chat's is the name alone.
      const nameColumn = column.current ?? name.current;
      if (box === null || shell === null || nameColumn === null || name.current === null) return;
      const gap = accessButton.current === null ? 0 : Number.parseFloat(getComputedStyle(accessButton.current).columnGap) || 0;
      const shownWords = accessText.current === null ? 0 : accessText.current.offsetWidth + gap;
      const next = phoneHeaderFit({
        room: box.clientWidth,
        fixed: shell.offsetWidth - nameColumn.offsetWidth - shownWords,
        name: name.current.scrollWidth,
        title: texts.title === null || title.current === null ? null : title.current.scrollWidth,
        access: texts.access === null || accessMeasure.current === null ? null : accessMeasure.current.scrollWidth + gap,
      });
      setFit((previous) => (previous.accessText === next.accessText && previous.title === next.title ? previous : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (room.current) observer.observe(room.current);
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) measure();
    });
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [enabled, texts.name, texts.title, texts.access]);
  return { fit, refs: { room, pill, column, name, title, accessText, accessMeasure, accessButton } };
}
