/**
 * A file's name cut in the middle, so its end and extension stay ("flowwalk-notes-wi…name.md",
 * FLOW-WALK Polish 8): the start truncates, the last few characters never do. The whole name is
 * the element's text (copy, find and screen readers read it once).
 */
import { cn } from "../lib/utils";

/** The part kept whole at the end: the extension (up to 8 characters) and 5 before it. */
export function fileNameTail(name: string): string {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && name.length - dot <= 8 ? name.length - dot : 0;
  return name.slice(-Math.min(name.length, extension + 5));
}

export function FileName(props: { readonly name: string; readonly className?: string | undefined; readonly testId?: string | undefined }) {
  const tail = fileNameTail(props.name);
  const head = props.name.slice(0, props.name.length - tail.length);
  return (
    <span className={cn("flex min-w-0", props.className)} data-testid={props.testId} dir="auto" title={props.name}>
      <span className="min-w-0 truncate">{head}</span>
      <span className="shrink-0 whitespace-pre">{tail}</span>
    </span>
  );
}
