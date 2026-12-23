import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";

import { PHONE_TAP } from "./ui";

/** From a notice to where this browser is connected again. */
export function ConnectAgain(props: { readonly className?: string }) {
  return (
    <Button className={cn(PHONE_TAP, props.className)} data-testid="connect-again" render={<Link to="/connect" />} size="sm" variant="outline">
      Connect again
    </Button>
  );
}
