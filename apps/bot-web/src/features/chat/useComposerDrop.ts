/** Files dropped on the chat, or pasted with nothing editable focused, go to the composer's attach. */
import { useEffect, useRef, useState, type RefObject } from "react";

export function useComposerDrop(canAttach: boolean, attach: (list: FileList | ReadonlyArray<File> | null) => Promise<void>, field: RefObject<HTMLTextAreaElement | null>) {
  // Files dropped anywhere on the chat, or pasted while nothing editable has the focus, attach
  // as picked ones (T3's paste-to-focus: a paste after a click into the feed would be lost).
  const [dragging, setDragging] = useState(false);
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The whole chat takes the drop; outside one (a test, a page of its own), the composer.
    const chat = rootRef.current?.closest<HTMLElement>("[data-testid=chat-view]") ?? rootRef.current;
    if (chat === null || !canAttach) return;
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDragOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!event.dataTransfer || event.dataTransfer.files.length === 0) return;
      event.preventDefault();
      void attachRef.current(event.dataTransfer.files);
      field.current?.focus({ preventScroll: true });
    };
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select") !== null)) return;
      if (!event.clipboardData || event.clipboardData.files.length === 0) return;
      event.preventDefault();
      void attachRef.current(event.clipboardData.files);
      field.current?.focus({ preventScroll: true });
    };
    chat.addEventListener("dragenter", onDragEnter);
    chat.addEventListener("dragleave", onDragLeave);
    chat.addEventListener("dragover", onDragOver);
    chat.addEventListener("drop", onDrop);
    document.addEventListener("paste", onPaste);
    return () => {
      chat.removeEventListener("dragenter", onDragEnter);
      chat.removeEventListener("dragleave", onDragLeave);
      chat.removeEventListener("dragover", onDragOver);
      chat.removeEventListener("drop", onDrop);
      document.removeEventListener("paste", onPaste);
    };
  }, [canAttach]);
  return { dragging, rootRef };
}
