/**
 * T3's ID brands, re-exported so nothing outside the adapter imports
 * @t3tools/contracts. They are plain branded strings (`ThreadId.make(uuid)`),
 * stable across T3 releases so far. bot-kit's domain schemas use them
 * (bot-kit domain/t3.ts).
 */
export { CommandId, EnvironmentId, MessageId, ProjectId, RuntimeRequestId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
export { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
