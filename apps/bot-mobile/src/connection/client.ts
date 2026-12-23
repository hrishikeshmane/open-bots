/**
 * The app's single adapter instance (bot-web: src/connection/client.ts), over a React Native host:
 * the Keychain for saved servers, expo-network for online/offline, AppState for "active again".
 * Nothing here imports @t3tools/*: only @open-bots/t3-adapter does.
 */
import { makeT3Client, runT3Command, type CommandResult, type T3Command, type T3Host } from "@open-bots/t3-adapter";
import Constants from "expo-constants";
import * as Network from "expo-network";
import { AppState, Platform } from "react-native";

import { activeControlClient } from "./control";
import { appAtomRegistry } from "./registry";
import { appStorage } from "./storage";

let networkStatus: "unknown" | "online" | "offline" = "unknown";
const statusOf = (state: Network.NetworkState): "online" | "offline" => (state.isConnected === false ? "offline" : "online");
void Network.getNetworkStateAsync()
  .then((state) => {
    networkStatus = statusOf(state);
  })
  .catch(() => {});

export const nativeHost: T3Host = {
  storage: appStorage,
  client: {
    label: Platform.OS === "ios" ? "OpenBots for iPhone" : "OpenBots for Android",
    appVersion: Constants.expoConfig?.version ?? "0.0.0",
    deviceType: Platform.OS === "ios" && Platform.isPad ? "tablet" : "mobile",
  },
  network: {
    status: () => networkStatus,
    subscribe: (listener) => {
      const subscription = Network.addNetworkStateListener((state) => {
        networkStatus = statusOf(state);
        listener(networkStatus);
      });
      return () => subscription.remove();
    },
  },
  onActive: (listener) => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") listener();
    });
    return () => subscription.remove();
  },
};

export const t3 = makeT3Client(nativeHost, {
  // A codex-bots approval is accepted only with the launcher's verdict on the model's own call
  // (docs/hld/codex-bots.md §6.2), exactly as bot-web: no launcher, no accept.
  codexApprovalCheck: async (input) => {
    const control = activeControlClient();
    if (control === null) throw new Error("Pair with your computer's launcher to approve a Codex Bot's commands and file changes");
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  },
  // A Claude Bot's edit is allowed by the launcher, once no command of the Bot runs, exactly as
  // bot-web: no launcher, no Allow.
  allowEdit: async ({ bot, threadId, requestId, place, session, waitMs, signal }) => {
    const control = activeControlClient();
    if (control === null) return { state: "refused", why: "Pair with your computer again to allow a Bot's edits." };
    return control.allowEdit(bot, { threadId, requestId }, { place, session, waitMs }, signal);
  },
});

/** Runs an adapter command: `{ ok: true, value }` or `{ ok: false, error }` (bot-web's lib/commands.ts). */
export function runCommand<I, A>(command: T3Command<I, A>, input: I): Promise<CommandResult<A>> {
  return runT3Command(appAtomRegistry, command, input);
}
