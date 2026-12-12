/**
 * What an in-place Allow once says yes to (bot-kit tasks `allowInPlaceLines`): each line whole, in
 * mono. Never an ellipsis: the rule keeps every line short enough for the narrowest row, and it
 * wraps rather than clip if a font runs wider than measured (tasks-e2e checks it at 390).
 */
export function AllowTarget(props: { readonly lines: ReadonlyArray<string> }) {
  return (
    <div className="col-span-2 col-start-2 mt-1.5 grid min-w-0 justify-items-start gap-1">
      {props.lines.map((text, index) => (
        <code className="max-w-full rounded-md bg-control px-1.5 py-px font-mono text-xs break-all whitespace-pre-wrap text-foreground" data-testid="task-target" key={index}>
          {text}
        </code>
      ))}
    </div>
  );
}
