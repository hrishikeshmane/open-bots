/**
 * The domain's only T3 dependency: ids for this install's local state (BotState, RoomState,
 * RoomMessage), from the T3 adapter (the one package that imports @t3tools/*). The portable
 * BotSpec never references T3. Not re-exported from the index.
 */
export { EnvironmentId, ProjectId, ScheduledTaskId, ThreadId } from "@open-bots/t3-adapter/ids";
