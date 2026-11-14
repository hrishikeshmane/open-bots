/**
 * A dev-only QA driver (simulator checks with no tap tool: README "QA in the simulator"). Bundled in
 * only when Metro runs with EXPO_PUBLIC_OPENBOTS_QA_DRIVER=<loopback URL> (Metro inlines it at build
 * time; a plain `expo start` has none, and a release build never does). It takes one step at a time
 * from that URL (scripts/qa-driver.mjs) and acts through the screens' own paths: the Pair route with
 * a link, the composer's send, an approval card's button, navigation.
 */
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";

import { activeHostId } from "../connection/control";
import type { RootStack } from "../navigation";

type Step =
  | { readonly id: number; readonly kind: "pair"; readonly link: string }
  | { readonly id: number; readonly kind: "open"; readonly slug: string; readonly threadId: string }
  | { readonly id: number; readonly kind: "send"; readonly text: string }
  | { readonly id: number; readonly kind: "answer"; readonly decision: string }
  | { readonly id: number; readonly kind: "back" | "hosts" | "bots" | "idle" };

const DRIVER = process.env.EXPO_PUBLIC_OPENBOTS_QA_DRIVER ?? "";
const handlers = new Map<string, (value: string) => void>();

/** A screen part's QA hook ("send", "answer"); a no-op without the driver. */
export function onQa(kind: "send" | "answer", handler: (value: string) => void): () => void {
  if (!DRIVER) return () => {};
  handlers.set(kind, handler);
  return () => {
    if (handlers.get(kind) === handler) handlers.delete(kind);
  };
}

export function startQaDriver(navigation: NavigationContainerRefWithCurrent<RootStack>): void {
  if (!DRIVER || !/^http:\/\/127\.0\.0\.1:\d+$/.test(DRIVER)) return;
  const done = (id: number, result: string) =>
    // @effect-diagnostics-next-line globalFetch:off
    void fetch(`${DRIVER}/done`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, result }) }).catch(() => undefined);
  const run = (step: Step): string => {
    if (!navigation.isReady()) return "navigation not ready";
    switch (step.kind) {
      case "pair":
        navigation.navigate("Pair", { link: step.link });
        return "ok";
      case "open": {
        const environmentId = activeHostId();
        if (environmentId === null) return "no host";
        navigation.navigate("Chat", { environmentId, slug: step.slug, threadId: step.threadId });
        return "ok";
      }
      case "send":
      case "answer": {
        const handler = handlers.get(step.kind);
        if (handler === undefined) return `nothing on screen takes ${step.kind}`;
        handler(step.kind === "send" ? step.text : step.decision);
        return "ok";
      }
      case "back":
        navigation.goBack();
        return "ok";
      case "hosts":
        navigation.navigate("Hosts");
        return "ok";
      case "bots":
        navigation.navigate("Bots");
        return "ok";
      default:
        return "ok";
    }
  };
  const tick = async () => {
    try {
      // @effect-diagnostics-next-line globalFetch:off
      const response = await fetch(`${DRIVER}/next`);
      const step = (await response.json()) as Step | null;
      if (step !== null && step.kind !== "idle") done(step.id, run(step));
    } catch {
      // the driver isn't running: try again
    }
    setTimeout(tick, 600);
  };
  void tick();
}
