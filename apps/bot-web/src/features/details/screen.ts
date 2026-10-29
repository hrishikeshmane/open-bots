/** The app's one screen hub (screenHub.ts) over the launcher's frame loop. */
import { connectLauncherStream } from "../../connection/launcherComputer";
import { createScreenHub } from "./screenHub";

export const screenHub = createScreenHub(connectLauncherStream);
