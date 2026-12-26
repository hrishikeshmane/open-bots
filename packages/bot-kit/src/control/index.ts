/**
 * Client for the openbots launcher's control API (apps/openbots/src/control):
 * a loopback, bearer-protected helper for the writes bot-web cannot do over
 * T3 because they live outside project roots (the bots provider config dir,
 * connector allowlists, manifests and rules bundles, BotState, deleting a Bot
 * folder). Framework-agnostic: pass `fetch` on platforms without a global one.
 * Schema-free: BotState bodies are `unknown` here; decode them with
 * `@open-bots/bot-kit/domain` (decodeBotState).
 */
import { makeTransport, type ControlClientOptions } from "./transport.ts";
import { botsProviderCalls } from "./botsProvider.ts";
import { channelsCalls } from "./channels.ts";
import { claudeSetupCalls } from "./claudeSetup.ts";
import { codexBotsCalls } from "./codexBots.ts";
import { computerCalls } from "./computer.ts";
import { connectorsCalls } from "./connectors.ts";
import { devicesCalls } from "./devices.ts";
import { foldersCalls } from "./folders.ts";
import { handoffsCalls } from "./handoffs.ts";
import { healthCalls } from "./health.ts";
import { importerCalls } from "./importer.ts";
import { notificationsCalls } from "./notifications.ts";
import { ownerCalls } from "./owner.ts";
import { roomsCalls } from "./rooms.ts";
import { routinesCalls } from "./routines.ts";
import { rulesCalls } from "./rules.ts";
import { serviceCalls } from "./service.ts";

export type { NotificationsInfo, NotificationsSaved, PushConfigInput, PushTestResult, WebPushSubscribeInput, WebPushSubscriptionView } from "../notify/config.ts";
export { type BotsAgentBrowser, type BotsBuiltInInstance, type BotsBuiltInInstances, type BotsModels, type BotsPinnedOff, type BotsProviderInfo, type BotsProviderOptions, type BotsTextGeneration, type ConnectorSandboxPolicy, type DroppedSetting, MCP_SERVER_NAME, type McpConfiguredSource, type McpUnexpectedServer, type McpWidening, normalizeBotsProviderInfo, type SandboxFix, sandboxFixOf, type TextGenerationReason, UNSANDBOXED_CONNECTORS_WARNING } from "./botsProvider.ts";
export { CHANNEL_SURFACES, type ChannelBotRef, type ChannelDisconnected, type ChannelGatewayState, type ChannelHeld, type ChannelHeldChoice, type ChannelMessages, type ChannelPairing, type ChannelPairingCode, type ChannelPairingState, type ChannelPatch, type ChannelPrivacy, type ChannelSessionLimits, type ChannelSessionResult, type ChannelsList, type ChannelSurface, type ChannelTokens, type ChannelView, type ChannelViewBase, type ChannelViewOf, isSurfaceView, normalizeChannelHeld, normalizeChannelMessages, normalizeChannelPairing, normalizeChannelPairingCode, normalizeChannelSessionResult, normalizeChannelsList, normalizeChannelView, normalizeSlackView, normalizeTelegramView, type SlackManifest, type SlackProfile, type SlackView, type TelegramView } from "./channels.ts";
export { type ClaudeInstallPhase, type ClaudeInstallState, type ClaudeSetupFailure, type ClaudeSetupState, type ClaudeSignInPhase, type ClaudeSignInState, normalizeClaudeSetup } from "./claudeSetup.ts";
export { CODEX_BOTS_INSTANCE_ID, type CodexApprovalCheckResult, codexApprovalLookupProblem, type CodexBotsEnvironmentEntry, type CodexBotsInfo, type CodexCallResult, type CodexNativeSetting, normalizeCodexApprovalCheck, normalizeCodexBotsInfo, normalizeCodexCallResult, normalizeCodexCallResults } from "./codexBots.ts";
export { type ComputerBrowserInstall, type ComputerBrowserInstallPhase, type ComputerController, type ComputerDownload, type ComputerFrame, type ComputerInfo, type ComputerOwnerInput, type ComputerPendingAsk, type ComputerStepRow, type ComputerTab, type ComputerUnready, controllerOf, frameFromHeaders, MAX_ADDRESS_LENGTH, normalizeBrowserInstall, normalizeComputerInfo } from "./computer.ts";
export type { AddedApp, AddedCustomApp, AppIcon, AppStatus, AvailableAppEntry, AvailableApps, CatalogAccount, CatalogApp, CatalogAppState, CatalogRequirement, CatalogTool, ConnectionState, ConnectorAllowlist, ConnectorAuditEntry, ConnectorAuditPage, ConnectorsOverview, ConnectorsState, CustomApiKind, DisconnectResult, ExecutorCatalog, ExecutorMode, ExecutorStatus, ExecutorTurnOn, GrantResult, RemoteExecutorResult, RemovedApp, RevokeResult, SignInDone, SignInField, SignInKey, SignInMethod, SignInStart, ToolClassName } from "./connectors.ts";
export { askToConnectBrowser, type BrowserRequest, type BrowserRequestAsk, type BrowserRequestRefusal, type BrowserView, claimDevice, cleanClaimCode, collectBrowserLink, type ControlScope, type DeviceClaim, type DeviceCode, type DeviceRevoked, type DeviceSelf, type DeviceView, isOwnBrowserToken, LOCAL_ONLY_MESSAGE, NATIVE_CLIENT_HEADER, type PairingTicketRefusal, phoneLabel, redeemPairingTicket, type RemoteSetup, type RemoteSetupCode, type RemoteStatus, type RemoteTurnOn, type RemoteUrls, upgradeBrowserToken, withdrawBrowserRequest } from "./devices.ts";
export { type BotFolderEntry, type BotFolderInfo, type BotsListing, type BotTranscriptsInfo, type BotTranscriptsRemoval, memoryApiMissing, type MemoryFileRead, type MemoryFileWrite, MISSING_MEMORY_FILE, type PageEntry, uploadSegment } from "./folders.ts";
export { type HandoffList, handoffList, handoffSettingsOf } from "./handoffs.ts";
export { CONTROL_API_VERSION, type ControlHealth, normalizeControlHealth } from "./health.ts";
export { phoneNotTold, type PhoneSignOut, signOutPhone } from "./phoneSignOut.ts";
export { type BringInAnswer, type BringInRecord } from "./owner.ts";
export { type RemoteFix, type RemoteSwitch, remoteSwitch, setupNeeds, TAILSCALE_DNS_SETTINGS, TAILSCALE_DOWNLOAD } from "./remoteSwitch.ts";
export { newRoomMessageId, normalizeRoomLines, normalizeRoomSearch, normalizeRoomView, roomAsShown, type RoomLine, type RoomLineKind, type RoomMemberView, type RoomSearchHit, type RoomSearchValue, roomsListOf, type RoomsListValue, type RoomView } from "./rooms.ts";
export type { RoutineClockInfo, RoutineClockInput } from "./routines.ts";
export { type BotRulesView, type CardCloser, editGrantPath, type EditGrantState, normalizeEditGrant, normalizeSavedRule, OLDER_LAUNCHER, RULE_DAILY_CAP, type RuleCardRef, type RuleOffer, type RuleUse, type SavedRule, visibleRuleBytes } from "./rules.ts";
export { normalizeServiceStatus, type ServiceNote, type ServiceStatus } from "./service.ts";
export { askServerPort, PROOF_FRESH_MS, QUESTION_MS, type ProofSince, type ServerPortAnswer, type ServerPortQuestion, type ServerPortReply } from "./serverProof.ts";
export type { ControlClientOptions, ControlResult } from "./transport.ts";

/** The launcher's control API client: every area's calls on one connection. */
export function makeControlClient(options: ControlClientOptions) {
  // A plain fetch client on purpose: bot-web and scripts call it from event handlers, not Effect code.
  // Made here, not in transport.ts: the adapter's tests reach transport.ts, and its rules differ.
  // @effect-diagnostics-next-line globalFetch:off
  const transport = makeTransport(options, options.fetch ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init)));
  return {
    ...healthCalls(transport),
    ...codexBotsCalls(transport),
    ...rulesCalls(transport),
    ...handoffsCalls(transport),
    ...ownerCalls(transport),
    ...importerCalls(transport),
    ...roomsCalls(transport),
    ...botsProviderCalls(transport),
    ...serviceCalls(transport),
    ...claudeSetupCalls(transport),
    ...connectorsCalls(transport),
    ...notificationsCalls(transport),
    ...foldersCalls(transport),
    ...routinesCalls(transport),
    ...computerCalls(transport),
    ...devicesCalls(transport),
    ...channelsCalls(transport),
  };
}

export type ControlClient = ReturnType<typeof makeControlClient>;
