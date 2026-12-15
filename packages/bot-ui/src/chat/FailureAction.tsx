import type { ReactNode } from "react";

/** A tap in a line that says what didn't go (a message that didn't send, a file that didn't upload): Retry, Delete. */
export function FailureAction(props: { readonly testId: string; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    // On a phone 44px tall, and an invisible ::after makes a short word ("Retry") 44px wide to a finger.
    <button className="relative font-medium underline underline-offset-2 touch:min-h-11 touch:after:absolute touch:after:inset-y-0 touch:after:-inset-x-1.5" data-testid={props.testId} onClick={props.onClick} type="button">
      {props.children}
    </button>
  );
}
