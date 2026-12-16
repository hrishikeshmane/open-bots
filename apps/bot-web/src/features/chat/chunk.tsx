import { lazy, type ComponentType } from "react";

/**
 * Pages from one code-split chunk, for the shell to host. `load` is the chunk's import, the one the
 * router calls before the route renders (`hostedPage`). Once it has answered, a page draws in the
 * shell's own commit: `lazy` alone suspends on its first render even then, and the Suspense retry
 * that would draw it is put off for as long as other updates keep coming (a chat's address opened
 * on a slow machine showed a blank pane for over a second, not even "Loading"). Before the chunk is
 * in, a page suspends as `lazy` does.
 */
export function chunk<M>(load: () => Promise<M>) {
  let loaded: M | null = null;
  let loading: Promise<M> | null = null;
  const tracked = (): Promise<M> => {
    loading ??= load().then(
      (module) => (loaded = module),
      (error: unknown) => {
        // A failed import is asked again next time (the lazy page's error boundary retries).
        loading = null;
        throw error;
      },
    );
    return loading;
  };
  return {
    load: tracked,
    page<P extends object>(pick: (module: M) => ComponentType<P>): ComponentType<P> {
      const Lazy = lazy(() => tracked().then((module) => ({ default: pick(module) })));
      function ChunkPage(props: P) {
        // React takes the page for the lazy one it resolved to: one drawn lazily is not remounted.
        const Page = (loaded === null ? Lazy : pick(loaded)) as ComponentType<P>;
        return <Page {...props} />;
      }
      return ChunkPage;
    },
  };
}
