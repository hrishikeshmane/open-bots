import type { ReactNode } from "react";

/** A tap in a line that says what didn't go (a message that didn't send, a file that didn't upload): Retry, Delete. */
export function FailureAction(props: { readonly testId: string; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button className="font-medium underline underline-offset-2 max-md:min-h-11" data-testid={props.testId} onClick={props.onClick} type="button">
      {props.children}
    </button>
  );
}
