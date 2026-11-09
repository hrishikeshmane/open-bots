// Adapted from T3 Code apps/web/src/components/ui/skeleton.tsx @ 9e09926d97 (see ../../SYNC.md).
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";
import { observeVisibleAnimation } from "../lib/visibleAnimation";

const skeletonVariants = cva("bg-muted-foreground/15 motion-safe:visible-animate-skeleton", {
  variants: {
    shape: {
      block: "rounded-sm",
      card: "rounded-lg",
      pill: "rounded-full",
    },
  },
  defaultVariants: { shape: "block" },
});

/** T3's skeleton; its breath pauses off screen and in a hidden tab, as T3's Spinner does. */
function Skeleton({
  className,
  shape,
  ...props
}: Omit<React.ComponentProps<"div">, "ref"> & VariantProps<typeof skeletonVariants>) {
  return (
    <div
      className={cn(skeletonVariants({ shape }), className)}
      data-slot="skeleton"
      ref={observeVisibleAnimation}
      {...props}
    />
  );
}

export { Skeleton };
