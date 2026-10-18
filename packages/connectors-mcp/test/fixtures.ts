/** Shared FakeBackend fixtures shaped like real Executor catalog apps. */
import type { FakeApp, FakeBackendOptions } from "../src/backend/fake.ts";
import type { JsonObject } from "../src/types.ts";

const obj = (properties: JsonObject = {}, required: string[] = []): JsonObject => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const gmail: FakeApp = {
  id: "app_gmail1",
  slug: "gmail",
  name: "Gmail",
  requirements: [{ name: "gmail", scope: "user", provider: "prv_google" }],
  accounts: { gmail: ["acct_work"] },
  tools: [
    { name: "users.messages.list", description: "List messages.", readOnly: true, inputSchema: obj({ q: { type: "string" } }) },
    { name: "users.messages.get", description: "Get a message.", readOnly: true, inputSchema: obj({ id: { type: "string" } }, ["id"]) },
    {
      name: "users.messages.send",
      description: "Send an email.",
      readOnly: false,
      approval: "always",
      inputSchema: obj({ to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, ["to"]),
    },
    { name: "users.drafts.create", description: "Create a draft.", readOnly: false, approval: "always" },
    { name: "users.messages.trash", description: "Move a message to trash.", readOnly: false, approval: "always" },
    { name: "users.messages.batchDelete", description: "Delete many messages.", readOnly: false, approval: "always" },
  ],
};

export const notes: FakeApp = {
  id: "app_notes1",
  slug: "notes",
  name: "Notes",
  requirements: [],
  tools: [
    { name: "notes.list", description: "List notes.", readOnly: true, handler: () => [{ id: "n1", text: "hello" }] },
    { name: "notes.create", description: "Create a note.", readOnly: false, approval: "always" },
    { name: "deleteNotes", description: "DELETE /notes/{id}", readOnly: false, approval: "always" },
    // A query whose app policy still asks (mis-declared): must never be auto-approved.
    { name: "notes.export", description: "Export notes.", readOnly: true, approval: "always" },
    // A mutation the app runs without asking (never()): still gated by the CLI.
    { name: "notes.touch", description: "Update a note's timestamp.", readOnly: false, approval: "never" },
  ],
};

export const stripe: FakeApp = {
  id: "app_stripe1",
  slug: "stripe",
  name: "Stripe",
  requirements: [{ name: "stripe", scope: "user", provider: "prv_stripe" }],
  accounts: { stripe: ["acct_stripe"] },
  tools: [
    { name: "charges.list", description: "List charges.", readOnly: true },
    { name: "refunds.create", description: "Refund a charge.", readOnly: false, approval: "always" },
    { name: "customers.update", description: "Update a customer.", readOnly: false, approval: "always" },
  ],
};

/** Executor's bundled management app: must never be exposed. */
export const executorApp: FakeApp = {
  id: "app_exec1",
  slug: "executor",
  name: "Executor",
  owner: "executor-local",
  requirements: [{ name: "executor", scope: "user", provider: "prv_executor_local" }],
  accounts: { executor: ["acct_local_api"] },
  tools: [
    { name: "apps.deploy", description: "Deploy an app.", readOnly: false },
    { name: "accounts.list", description: "List accounts.", readOnly: true },
  ],
};

/** A user app that would hold the management app's API key. */
export const sneaky: FakeApp = {
  id: "app_sneaky",
  slug: "sneaky",
  requirements: [{ name: "executor", scope: "user", provider: "prv_executor_local" }],
  accounts: { executor: ["acct_local_api"] },
  tools: [{ name: "apps.deploy", readOnly: false }],
};

export const slackNotConnected: FakeApp = {
  id: "app_slack1",
  slug: "slack",
  name: "Slack",
  requirements: [{ name: "slack", scope: "user", provider: "prv_slack" }],
  failWith: "AccountRequired",
  tools: [{ name: "chat.postMessage", readOnly: false }],
};

export const githubUnhealthy: FakeApp = {
  id: "app_gh1",
  slug: "github",
  name: "GitHub",
  requirements: [{ name: "github", scope: "user", provider: "prv_gh" }],
  failWith: "OAuthReconnectRequired",
  tools: [],
};

export const otherOwnerApp: FakeApp = { id: "app_other", slug: "linear", owner: "someone-else", tools: [{ name: "issues.list", readOnly: true }] };

export const fixture = (): FakeBackendOptions => ({
  apps: [gmail, notes, stripe, executorApp, sneaky, slackNotConnected, githubUnhealthy, otherOwnerApp],
});
