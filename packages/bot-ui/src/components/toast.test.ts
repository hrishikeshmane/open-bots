import { describe, expect, it } from "vite-plus/test";

import { anchoredToastManager, toastManager } from "./toast";

type Manager = typeof toastManager;
type Listener = Parameters<Manager[" subscribe"]>[0];
type ToastEvent = Parameters<Listener>[0];

const subscribe = (manager: Manager, events: ToastEvent[]) => manager[" subscribe"]((event) => void events.push(event));

describe("the buffered toast managers (T3 #25233)", () => {
  it("hold a toast raised before any provider listens, then hand it to the first one", () => {
    const id = toastManager.add({ title: "Paired", type: "success" });
    const events: ToastEvent[] = [];
    const unsubscribe = subscribe(toastManager, events);
    expect(events.map((event) => event.action)).toEqual(["add"]);
    expect(events[0]?.options).toMatchObject({ id, title: "Paired" });
    unsubscribe();
  });

  it("deliver live while a provider listens, and buffer again once it leaves", () => {
    const live: ToastEvent[] = [];
    const unsubscribe = subscribe(anchoredToastManager, live);
    anchoredToastManager.add({ title: "Copied" });
    expect(live).toHaveLength(1);
    unsubscribe();
    anchoredToastManager.add({ title: "While the error view is up" });
    expect(live).toHaveLength(1);
    const next: ToastEvent[] = [];
    const unsubscribeNext = subscribe(anchoredToastManager, next);
    expect(next.map((event) => event.options)).toMatchObject([{ title: "While the error view is up" }]);
    unsubscribeNext();
  });
});
