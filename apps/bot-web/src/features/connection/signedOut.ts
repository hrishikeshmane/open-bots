import { useShell } from "../../app/shell/ShellContext";
import { useActiveServer } from "./health";

/**
 * Whether the signed-out screen covers the window (ConnectionNotice.tsx SignedOutScreen): signed
 * out, anywhere but /connect, where another server can be picked. Other notices wait while it
 * shows (docs/design/calm-ui.md §6).
 */
export function useSignedOutShown(): boolean {
  const { health } = useActiveServer();
  const onConnectPage = useShell().pathname === "/connect";
  return health.state === "unauthorized" && !onConnectPage;
}
