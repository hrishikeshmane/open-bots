import { useParams } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// The chat core's view (PLAN 0.5: the thread route renders the same chat), in its own chunk.
const ThreadChatPage = lazy(() => import("../chat/BotChatPage").then((module) => ({ default: module.ThreadChatPage })));

/** A raw T3 thread, in the chat view. */
export function ThreadPage() {
  const { environmentId, threadId } = useParams({ strict: false }) as { environmentId: string; threadId: string };
  return (
    <Suspense fallback={null}>
      <ThreadChatPage environmentId={environmentId} threadId={threadId} />
    </Suspense>
  );
}
