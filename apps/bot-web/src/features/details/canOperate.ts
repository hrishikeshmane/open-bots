/**
 * Whether this browser may take over a Bot's computer (its stream's `canOperate`): a computer's
 * credential always; a phone only with the `computer` scope (one paired before it came has to pair
 * again). The Computer page and the panel's Screen ask the same, since they share one stream.
 */
import { useIsPhoneCredential } from "../../connection/control";
import { useDeviceSelf } from "../../lib/devices";

export function useComputerCanOperate(): boolean {
  const phone = useIsPhoneCredential();
  const self = useDeviceSelf();
  return !phone || (self?.status === "ok" && self.value.scopes.includes("computer"));
}
