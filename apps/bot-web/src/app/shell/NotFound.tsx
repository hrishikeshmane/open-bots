import { Button } from "@open-bots/bot-ui/components/button";
import { Link } from "@tanstack/react-router";

export function NotFound() {
  return (
    <div className="grid h-full place-items-center p-8 text-center">
      <div>
        <p className="text-sm font-medium text-strong">Page not found</p>
        <p className="mt-1 text-sm text-muted-foreground">Nothing lives at this address.</p>
        <Button className="mt-4" render={<Link to="/" />} size="sm" variant="outline">
          Go home
        </Button>
      </div>
    </div>
  );
}
