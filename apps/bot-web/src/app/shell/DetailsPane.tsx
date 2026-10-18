import { registry } from "../../features";
import { useShell } from "./ShellContext";

/**
 * Right column on desktop, drawer on tablet, bottom sheet on phones. Shows
 * every registered details section whose `when` matches the selection, with
 * the mockup's rhythm (`.details .inner`: 20/16/24px padding, 26px between
 * blocks; phones 16/20/28px and 24px). A `bare` section draws its own heading.
 */
export function DetailsPane() {
  const { selection } = useShell();
  const sections = registry.details.filter((section) => !section.when || section.when(selection));
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain px-4 pt-5 pb-6 max-md:px-5 max-md:pt-4 max-md:pb-7" data-testid="details-pane">
      {sections.length === 0 ? (
        <p className="px-1 py-8 text-center text-sm text-muted-foreground">Nothing to show here yet.</p>
      ) : (
        <div className="flex flex-col gap-[26px] max-md:gap-6">
          {sections.map((section) => (
            <section aria-label={section.bare ? section.title : undefined} data-section={section.id} key={section.id}>
              {section.bare ? null : <h2 className="mb-2 px-1 text-[11.5px] font-medium text-faint">{section.title}</h2>}
              <section.component selection={selection} />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
