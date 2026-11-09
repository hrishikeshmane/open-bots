import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Link } from "@tanstack/react-router";

/** An address nothing lives at, inside the shell (the sidebar stays): one centred line and Go home. */
export function NotFound() {
  return (
    <EmptyState
      action={
        <Button className="rounded-full px-4" render={<Link to="/" />} size="sm">
          Go home
        </Button>
      }
      data-testid="not-found"
      line="Nothing lives at this address."
      title="Page not found"
    />
  );
}
