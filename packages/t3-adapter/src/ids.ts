/**
 * T3's ID brands, re-exported so nothing outside the adapter imports
 * @t3tools/contracts. They are plain branded strings (`ThreadId.make(uuid)`),
 * stable across T3 releases so far. bot-kit's domain schemas will use these
 * once its temporary T3 exception is removed.
 */
export {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
