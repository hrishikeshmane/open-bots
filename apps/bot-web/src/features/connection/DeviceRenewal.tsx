/** Renews a phone's server session and launcher token when due (lib/devices.ts), at start and every 6 hours. Renders nothing. */
import { useEffect } from "react";

import { useLauncherControl } from "../../connection/control";
import { renewDeviceIfDue } from "../../lib/devices";

export function DeviceRenewal() {
  const control = useLauncherControl();
  const device = control?.device === true;
  useEffect(() => {
    if (!device) return;
    void renewDeviceIfDue();
    const timer = setInterval(() => void renewDeviceIfDue(), 6 * 3_600_000);
    return () => clearInterval(timer);
  }, [device]);
  return null;
}
