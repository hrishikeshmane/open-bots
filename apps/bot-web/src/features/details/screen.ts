/** The app's one screen hub (screenHub.ts) over the launcher's frame loop, which holds a connection only with a place for it. */
import { readLauncherControl } from "../../connection/control";
import { connectLauncherStream } from "../../connection/launcherComputer";
import { wantPlace } from "../../connection/launcherPlaces";
import { createScreenHub } from "./screenHub";

export const screenHub = createScreenHub((client, botId, handlers, options) => {
  const control = readLauncherControl();
  return connectLauncherStream(client, botId, handlers, control === null ? options : { ...options, place: (onState) => wantPlace(control, onState, { extra: true }) });
});
