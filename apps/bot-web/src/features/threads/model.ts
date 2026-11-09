import { stripBudgetSnippet } from "@open-bots/bot-kit/limits";
import type { ShellView } from "@open-bots/t3-adapter";

export interface ProjectWithThreads {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly threads: ReadonlyArray<{ readonly id: string; readonly title: string; readonly status: string; readonly preview: string | null }>;
}

/** Groups the shell's threads under their projects, newest first. */
export function groupThreadsByProject(shell: Pick<ShellView, "projects" | "threads"> | null): ReadonlyArray<ProjectWithThreads> {
  if (shell === null) return [];
  const byProject = new Map<string, Array<ShellView["threads"][number]>>();
  for (const thread of shell.threads) {
    if (thread.helperOf) continue;
    byProject.set(thread.projectId, [...(byProject.get(thread.projectId) ?? []), thread]);
  }
  return shell.projects
    .map((project) => ({
      id: project.id,
      title: project.title,
      workspaceRoot: project.workspaceRoot,
      threads: (byProject.get(project.id) ?? [])
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((thread) => ({
          id: thread.id,
          title: thread.title,
          status: thread.status,
          // A person's message without the budget line OpenBots added for the Bot.
          preview: thread.lastMessage ? (thread.lastMessage.role === "user" ? stripBudgetSnippet(thread.lastMessage.text) : thread.lastMessage.text) : null,
        })),
    }))
    .toSorted((a, b) => a.title.localeCompare(b.title));
}
