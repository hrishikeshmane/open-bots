// Copied from T3 Code apps/web/src/components/ui/spinner.tsx @ 4a68c84103 by scripts/sync-ui.mjs.
// Do not edit: run `npm run sync-ui -- update` after a T3 bump. See ../../SYNC.md.
import { useGT } from "../lib/gt";
import { LoaderCircleIcon } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { observeVisibleAnimation } from "../lib/visibleAnimation";
import { cn } from "../lib/utils";

// No default size: inside a Button the parent's svg rule sizes the glyph.
const spinnerVariants = cva("motion-safe:visible-animate-spin", {
  variants: {
    size: {
      xs: "size-3",
      sm: "size-3.5",
      md: "size-4",
      lg: "size-5",
    },
    tone: {
      current: "",
      muted: "text-muted-foreground",
    },
  },
  defaultVariants: { tone: "current" },
});

function Spinner({
  className,
  size,
  tone,
  ...props
}: React.ComponentPropsWithoutRef<typeof LoaderCircleIcon> & VariantProps<typeof spinnerVariants>) {
  const gt = useGT();
  return (
    <LoaderCircleIcon
      aria-label={gt`Loading`}
      ref={observeVisibleAnimation}
      className={cn(spinnerVariants({ size, tone }), className)}
      role="status"
      {...props}
    />
  );
}

export { Spinner };