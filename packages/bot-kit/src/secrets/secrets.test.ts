import { describe, expect, it } from "vite-plus/test";

import { findSecretKinds, looksLikeCredential, maskSecrets, redactBearer, redactSecrets, redactSlackTokens, redactTelegramTokens, SECRET_RULES, slackTokenKind, SLACK_APP_TOKEN, SLACK_BOT_TOKEN, TELEGRAM_BOT_TOKEN, telegramBotId } from "./index.ts";

// Samples are built at run time, so no file but the module spells a whole credential.
const join = (...parts: ReadonlyArray<string>) => parts.join("");
const SAMPLES: ReadonlyArray<readonly [id: string, text: string]> = [
  ["private-key", join("-----BEGIN OPENSSH ", "PRIVATE KEY-----\nb3BlbnNzaA\n-----END OPENSSH ", "PRIVATE KEY-----")],
  ["anthropic", join("sk-", "ant-api03-abcdefghijklmnop")],
  ["openai", join("sk-", "proj-abcdefghijklmnopqrst")],
  ["stripe", join("sk_", "live_51Habcdefghijklmnop")],
  ["webhook-secret", join("whsec_", "abcdefghijklmnopqrstuv")],
  ["github", join("ghp_", "abcdefghijklmnopqrstuvwxyz0123")],
  ["gitlab", join("glpat-", "abcdefghijklmnopqrst")],
  ["slack", join("xoxb-", "1234-5678-abcdefgh")],
  ["slack-refresh", join("xoxe.", "xoxp-1-abcdefgh")],
  ["slack-app", join("xapp-", "1-A0123-4567-abcdef")],
  ["slack-webhook", join("https://hooks.slack.com/", "services/T00000000/B00000000/XXXXXXXXXXXX")],
  ["discord-webhook", join("https://discord.com/api/", "webhooks/123456/abc-DEF_ghi")],
  ["aws", join("AKIA", "ABCDEFGHIJKLMNOP")],
  ["aws-secret", join("aws_secret_access_key = ", "a".repeat(40))],
  ["google-oauth", join("ya29.", "a0AfH6SMBx3k2lQ9vR7mN_example")],
  ["google-refresh", join("refresh 1//0", "gLx9example_refresh_token_value")],
  ["google-key", join("AIza", "SyA1234567890abcdefghijklmnopqrstuv")],
  ["npm", join("npm_", "abcdefghijklmnopqrstuvwxyz0123456789")],
  ["hugging-face", join("hf_", "abcdefghijklmnopqrstuvwxyz01234")],
  ["jwt", join("eyJ", "hbGciOiJIUzI1NiJ9.eyJ", "zdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N")],
  ["telegram", join("123456789", ":AAHabcdefghijklmnopqrstuvwxyz012345")],
  ["bearer", join("Authorization: Bearer ", "abcdefghijklmnop1234")],
  ["env-line", join("export OPENAI_API_", "KEY=abcd1234efgh5678")],
  ["key-value", join("password: ", "correct-horse-battery")],
  ["secret-file", "/home/ana/.ssh/id_rsa"],
  ["state-path", "/home/ana/.openbots/control/token"],
];

describe("secrets (the one list of credential patterns)", () => {
  it("has a sample for every rule, and each sample is masked by its own rule", () => {
    expect(SAMPLES.map(([id]) => id).sort()).toEqual(SECRET_RULES.map((rule) => rule.id).sort());
    for (const [id, text] of SAMPLES) {
      const rule = SECRET_RULES.find((entry) => entry.id === id)!;
      const out = maskSecrets(`see\n${text}\nnow`);
      expect(out.masked, id).toBeGreaterThan(0);
      expect(out.text, id).toContain(`[hidden: ${rule.label}]`);
    }
  });

  it("covers T3 Tots' SECRET_KEYS shapes and ours (the Telegram token, state paths)", () => {
    const ids = SECRET_RULES.map((rule) => rule.id);
    for (const id of ["anthropic", "openai", "stripe", "webhook-secret", "github", "slack", "slack-app", "npm", "gitlab", "aws", "google-key", "private-key", "slack-webhook", "discord-webhook", "jwt", "key-value", "telegram", "state-path"]) expect(ids).toContain(id);
  });

  it("leaves placeholders, prose and Bot folders alone", () => {
    for (const text of ["nothing secret here", "API_KEY=<your key>", "export GH_TOKEN=${GH_TOKEN}", "TOKEN=…", "Use the TOKEN= line from Executor", "the secret: smile", "~/.openbots/projects/ana/out/report.pdf", "a ratio 12345:678", "tokens: 120000"]) {
      expect(maskSecrets(text).masked, text).toBe(0);
    }
  });

  it("finds credential names (not paths) for a shared Bot, each once", () => {
    expect(findSecretKinds(join("use xoxe.", "xoxp-1-abcdefgh and xoxb-", "1234-5678-abcdefgh"))).toEqual(["Slack token"]);
    expect(findSecretKinds("/home/ana/.ssh/id_rsa")).toEqual([]);
    expect(findSecretKinds(join("call with sk-", "ant-api03-abcdefghijklmnop"))).toEqual(["Anthropic key"]);
  });

  it("redacts credentials for logs, keeping a token's kind or bot id where the launcher shows it", () => {
    expect(redactSecrets(join("key ghp_", "abcdefghijklmnopqrstuvwxyz0123 ok"))).toBe("key [redacted] ok");
    expect(redactSlackTokens(join("auth with xoxb-", "1234-5678-abcdefgh and xapp-", "1-A0-secret"))).toBe("auth with xoxb-[redacted] and xapp-[redacted]");
    expect(redactTelegramTokens(join("bot123456789", ":AAHabcdefghijklmnopqrstuvwxyz012345/getMe"))).toBe("bot123456789:[redacted]/getMe");
    expect(redactBearer("Bearer abcdefgh123")).toBe("Bearer [redacted]");
  });

  it("checks whole token shapes and tells a credential-looking setting", () => {
    expect(SLACK_BOT_TOKEN.test(join("xoxb-", "1234-5678-abcdefgh"))).toBe(true);
    expect(SLACK_BOT_TOKEN.test(join("xoxp-", "1234-5678-abcdefgh"))).toBe(false);
    expect(SLACK_APP_TOKEN.test(join("xapp-", "1-A0123-4567-abcdef"))).toBe(true);
    expect(TELEGRAM_BOT_TOKEN.test(join("123456789", ":AAHabcdefghijklmnopqrstuvwxyz012345"))).toBe(true);
    expect(slackTokenKind(join("xapp-", "1-x"))).toBe("xapp");
    expect(telegramBotId(join("123456789", ":AAH"))).toBe("123456789");
    expect(looksLikeCredential("abcdefgh12")).toBe(false);
    expect(looksLikeCredential(join("Bearer ", "x"))).toBe(true);
    expect(looksLikeCredential("a".repeat(40))).toBe(true);
  });
});

describe("maskSecrets, pinned (review round 2)", () => {
  it("keeps what the channel mask said before the one list, and the new name = value masks on purpose", () => {
    const pinned: ReadonlyArray<readonly [string, string]> = [
      // What render.ts's own list masked before (unchanged words).
      [join("auth with xoxb-", "1234-5678-abcdefgh"), "auth with [hidden: a Slack token]"],
      [join("Authorization: Bearer ", "abcdefghijklmnop1234"), "Authorization: [hidden: a bearer token]"],
      [join("key AKIA", "ABCDEFGHIJKLMNOP"), "key [hidden: an AWS key]"],
      [join("sk-", "proj-abcdefghijklmnopqrst"), "[hidden: an API key]"],
      ["/home/ana/.ssh/id_rsa", "[hidden: a secret file's path]"],
      ["~/.openbots/control/token", "[hidden: an OpenBots state path]"],
      // A token on an env line: one mask, never a mask inside a mask.
      [join("export GITHUB_TOKEN=ghp_", "abcdefghijklmnopqrstuvwxyz0123"), "export GITHUB_TOKEN=[hidden: a GitHub token]"],
      // New since the one list (deliberate): a credential after its name, in prose or a link.
      [join("token: ", "abcdefgh12345"), "[hidden: a credential]"],
      [join("see https://x.example/cb?token=", "abcdefgh12345&x=1"), "see https://x.example/cb?[hidden: a credential]&x=1"],
      [join("secret=", "abcdefgh12345"), "[hidden: a credential]"],
    ];
    for (const [text, masked] of pinned) expect(maskSecrets(text).text, text).toBe(masked);
  });
});
