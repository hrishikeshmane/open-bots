/**
 * The pages' search pill (New Bot's templates, the Library, Connect apps): T3's InputGroup with a
 * search icon, as Connect apps first drew it. On a phone the field is a 44 px target (T3's input is
 * 34 px: fine under a pointer, small under a thumb); the bot-ui copy stays verbatim, so the height is
 * set here. Escape clears a typed query (and is left alone when there is none: a dialog may close).
 */
import { InputGroup, InputGroupAddon, InputGroupInput } from "@open-bots/bot-ui/components/input-group";
import { SearchIcon } from "lucide-react";
import type { ComponentProps } from "react";

export function SearchField(
  props: Omit<ComponentProps<typeof InputGroupInput>, "onChange" | "value" | "placeholder"> & {
    readonly label: string;
    readonly value: string;
    readonly onValueChange: (value: string) => void;
    readonly testId: string;
    /** Escape clears a query (default on). */
    readonly clearOnEscape?: boolean;
  },
) {
  const { label, value, onValueChange, testId, clearOnEscape, onKeyDown, ...rest } = props;
  return (
    <InputGroup className="rounded-full max-md:[&_input]:h-11 max-md:[&_input]:leading-11" data-testid={`${testId}-field`}>
      <InputGroupAddon>
        <SearchIcon aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        {...rest}
        aria-label={label}
        data-testid={testId}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented) return;
          if (clearOnEscape !== false && event.key === "Escape" && value !== "") {
            event.preventDefault();
            onValueChange("");
          }
        }}
        placeholder={label}
        value={value}
      />
    </InputGroup>
  );
}
