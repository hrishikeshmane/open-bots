/**
 * Every registered shortcut, grouped (shortcutSheet.ts): the roster's `?` sheet and Settings ›
 * Keyboard shortcuts render this one list. Chords a browser tab never delivers say so.
 */
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Fragment, useMemo } from "react";

import { registry } from "../../features";
import { browserReserved, shortcutSheetGroups, type SheetRow } from "./shortcutSheet";
import { formatChord, shortcutSteps } from "./shortcuts";

function Keys(props: { readonly shortcut: string }) {
  const steps = shortcutSteps(props.shortcut);
  return (
    <span className="inline-flex items-center gap-1">
      {steps.map((step, index) => (
        <Fragment key={index}>
          {index > 0 ? <span className="text-[11px] text-muted-foreground">then</span> : null}
          <Kbd>{step}</Kbd>
        </Fragment>
      ))}
    </span>
  );
}

function RowKeys(props: { readonly row: SheetRow }) {
  const { row } = props;
  if (row.range !== null) {
    return (
      <span className="inline-flex items-center gap-1">
        <Keys shortcut={row.shortcuts[0]!} />
        <span className="text-[11px] text-muted-foreground">…</span>
        <Keys shortcut={row.shortcuts.at(-1)!} />
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1">
      {row.shortcuts.map((shortcut, index) => (
        <Fragment key={shortcut}>
          {index > 0 ? <span className="text-[11px] text-muted-foreground">or</span> : null}
          <Keys shortcut={shortcut} />
        </Fragment>
      ))}
    </span>
  );
}

/** `columns` lays the groups out side by side on wide screens. */
export function ShortcutList(props: { readonly columns?: boolean; readonly className?: string }) {
  const groups = useMemo(() => shortcutSheetGroups(registry.commands), []);
  const reserved = groups.flatMap((group) => group.rows).filter((row) => row.reserved !== null);
  return (
    <div className={props.className} data-testid="shortcut-list">
      <div className={cn("grid gap-x-8 gap-y-4", props.columns && "md:grid-cols-2")}>
        {groups.map((group) => (
          <section className="grid content-start gap-0.5" key={group.title}>
            <h3 className="pb-0.5 text-[11.5px] font-medium text-muted-foreground">{group.title}</h3>
            {group.rows.map((row) => (
              <div className="flex min-h-7 items-center justify-between gap-3 text-[13px]" data-shortcut-row={row.id} key={row.id}>
                <span className="min-w-0 text-foreground">
                  {row.title}
                  {row.range ? <span className="text-muted-foreground"> {row.range}</span> : null}
                  {row.reserved ? <span className="text-muted-foreground"> *</span> : null}
                </span>
                <RowKeys row={row} />
              </div>
            ))}
          </section>
        ))}
      </div>
      {reserved.length > 0 ? (
        <p className="mt-4 text-[12px] text-muted-foreground" data-testid="shortcut-reserved">
          * In a browser tab,{" "}
          {reserved
            .map((row) => `${row.range ? `${formatChord(row.shortcuts[0]!)}…${formatChord(row.shortcuts.at(-1)!)}` : formatChord(row.shortcuts.find((shortcut) => browserReserved(shortcut) !== null) ?? row.shortcuts[0]!)} ${row.reserved}`)
            .join("; ")}{" "}
          (the browser keeps those keys). They work in an app window; {formatChord("mod+k")} and {formatChord("alt+arrowup")} / {formatChord("alt+arrowdown")} reach
          every Bot meanwhile.
        </p>
      ) : null}
    </div>
  );
}
