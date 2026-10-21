/**
 * Public, framework-agnostic API of the connectors adapter. Surfaces other than the stdio MCP
 * server (desktop, mobile bridge, chat bridges) build a ConnectorGateway over a ConnectorBackend
 * and drive it directly.
 */
export * from "./types.ts";
export * from "./backend/backend.ts";
export { ExecutorBackend, validateExecutorUrl, readExecutorKey, EXECUTOR_MANAGEMENT_OWNERS } from "./backend/executor.ts";
export { FakeBackend, type FakeApp, type FakeTool, type FakeBackendOptions } from "./backend/fake.ts";
export { classifyTool, parseOverrides, loadOverrides, findOverride, EMPTY_OVERRIDES } from "./classify.ts";
export type { Classification, ClassifiableTool, OverrideRule, Overrides } from "./classify.ts";
export { assignToolNames, baseToolName, snake, qualifiedToolName, STATUS_TOOL, DEFAULT_SERVER_NAME } from "./naming.ts";
export { buildCatalog, grantableCatalog, type Catalog, type CatalogOptions, type ExposedTool, type FilteredTool, type GrantableApp, type GrantableCatalog } from "./catalog.ts";
export { ConnectorGateway, type GatewayOptions, type RulesGate, type ToolDescriptor, type ToolResult } from "./gateway.ts";
export { canonicalJson, inputHash, hmacInputHash, FileAuditSink, MemoryAuditSink, type AuditEntry, type AuditSink } from "./audit.ts";
export {
  applyDraftEdit,
  EDIT_TTL_MS,
  EDITABLE_FIELDS,
  EDITS_DIR,
  editFileName,
  editInputHash,
  editProblem,
  FileEditStore,
  makeDraftEdit,
  ownerEditNote,
  parseDraftEdit,
  type DraftEdit,
  type EditSource,
} from "./edits.ts";
export { FileProposalSink, MemoryProposalSink, makeProposal, type Proposal, type ProposalSink } from "./proposals.ts";
export {
  BUNDLE_FILES,
  CODEX_DISABLED,
  buildManifest,
  claudeMcpJson,
  claudeSettings,
  manifestWatcher,
  codexToml,
  namingServer,
  parseRulesGate,
  renderBundle,
  serverKeys,
  snapshotId,
  writeBundle,
  type LaunchSpec,
  type RulesContext,
  type RulesManifest,
} from "./rules.ts";
export { parseAllowlist, parseBotId, parseMode, formatAllowlist } from "./scope.ts";
export { McpStdioServer, SUPPORTED_PROTOCOL_VERSIONS } from "./mcp/server.ts";
export { checkMcpJson, claudeInstalledRules, claudeSettingsFiles, type InstalledRules, type McpJsonExpectation, type SelfLaunch } from "./installed-rules.ts";
export { checkHost, codexBots, codexInstances, type Finding, type HostCheckInput } from "./host-check.ts";
