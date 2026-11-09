import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";

import { SidebarSectionHeading } from "../../app/shell/Sidebar";
import { useShell } from "../../app/shell/ShellContext";
import { useActiveEnvironment, useShellState } from "../../connection/hooks";
import { usePrefs } from "../../lib/prefs";
import { groupThreadsByProject } from "./model";
import { useSidebarQuery } from "../search/sidebarSearchState";

/**
 * Raw T3 projects and threads from the live shell stream, under the Bots: a power-user view,
 * off by default (Settings › Advanced › Sidebar › "Show other chats", prefs `roster.showRawT3Projects`).
 */
export function ThreadsSidebarSection() {
  const { roster } = usePrefs();
  // The sidebar's search results take the list's place while a query is typed.
  const searching = useSidebarQuery() !== "";
  // Not in the rail either: these chats have no avatar of their own.
  const rail = useShell().sidebarForm === "rail";
  if (!roster.showRawT3Projects || searching || rail) return null;
  return <RawThreads />;
}

function RawThreads() {
  const environment = useActiveEnvironment();
  const shell = useShellState(environment?.environmentId ?? null);
  const { selection } = useShell();
  if (environment === null) return null;
  const projects = groupThreadsByProject(shell);
  return (
    <div data-testid="threads-section">
      <SidebarSectionHeading action={<span className="text-[11px] text-faint">{shell?.status ?? ""}</span>}>
        Other chats
      </SidebarSectionHeading>
      {projects.length === 0 ? (
        <p className="px-2.5 py-1 text-xs text-muted-foreground">{shell?.loaded ? "No projects yet." : "Loading…"}</p>
      ) : (
        projects.map((project) => (
          <div className="mb-2" data-testid="project" key={project.id}>
            <div className="truncate px-2.5 py-1 text-xs font-medium text-muted-foreground" title={project.workspaceRoot}>
              {project.title}
            </div>
            {project.threads.length === 0 ? (
              <p className="px-2.5 text-xs text-faint">No chats</p>
            ) : (
              project.threads.slice(0, 20).map((thread) => {
                const active = selection.kind === "thread" && selection.threadId === thread.id;
                return (
                  <Link
                    className={cn(
                      "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left max-md:min-h-11",
                      active ? "bg-row-active shadow-row" : "hover:bg-row-hover",
                    )}
                    data-testid="thread-row"
                    key={thread.id}
                    params={{ environmentId: environment.environmentId, threadId: thread.id }}
                    to="/threads/$environmentId/$threadId"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-strong">{thread.title || "Untitled"}</span>
                      {thread.preview ? <span className="block truncate text-xs text-muted-foreground">{thread.preview}</span> : null}
                    </span>
                    <span className="text-[11px] text-faint">{thread.status === "idle" ? "" : thread.status}</span>
                  </Link>
                );
              })
            )}
          </div>
        ))
      )}
    </div>
  );
}
