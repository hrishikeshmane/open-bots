import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { decodeBotSpec } from "./botSpec.ts";
import { decodeForeignBotSpec } from "./decode.ts";
import { findPersonalData, findSecrets, SharedSpecContainsSecretsError, toShareableSpec } from "./share.ts";

const base = {
  specVersion: 1,
  id: "chief-of-staff",
  version: "1.0.0",
  name: "Chief of Staff",
  description: "Coordinates the other Bots.",
  avatar: { shape: "squircle", color: "#7c6cf2", glyph: "CS" },
  persona: { soul: "Steady.", rules: "Answer first. State the boundary." },
  provenance: { createdWith: "open-bots@0.4.0" },
};

describe("secret scanner on v1 specs", () => {
  it("finds credentials in persona, routine prompts and extensions, with paths", () => {
    const spec = decodeBotSpec({
      ...base,
      persona: { soul: "Steady.", rules: "use ghp_abcdefghijklmnopqrstuvwxyz0123" },
      starterRoutines: [
        { id: "x", title: "X", prompt: "call with sk-ant-api03-abcdefghijklmnop", schedule: { type: "webhook" } },
      ],
      extensions: { "ai.openclaw": { env: ["AKIAABCDEFGHIJKLMNOP"] } },
    });
    expect(findSecrets(spec)).toEqual([
      { path: "$.persona.rules", kind: "GitHub token" },
      { path: "$.starterRoutines[0].prompt", kind: "Anthropic key" },
      { path: '$.extensions.ai.openclaw.env[0]', kind: "AWS access key" },
    ]);
  });

  it("knows the token shapes research 15 lists (Google, Stripe, Slack app, JWT, env lines)", () => {
    const samples: ReadonlyArray<readonly [string, string]> = [
      ["ya29.a0AfH6SMBx3k2lQ9vR7mN_example-token-123", "Google OAuth token"],
      ["refresh: 1//0gLx9example_refresh_token_value_1234", "Google refresh token"],
      ["AIzaSyA1234567890abcdefghijklmnopqrstuv", "Google API key"],
      ["sk_live_51Habcdefghijklmnop", "Stripe key"],
      ["xapp-1-A0123456789-0123456789012-abcdef", "Slack app token"],
      ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U", "JSON Web Token"],
      ["Setup:\nexport OPENAI_API_KEY=abcd1234efgh5678", "credential in an env line"],
      ["https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX", "Slack webhook"],
    ];
    for (const [text, kind] of samples) expect(findSecrets(text).map((finding) => finding.kind), text).toContain(kind);
    for (const placeholder of ["API_KEY=<your key>", "export GH_TOKEN=${GH_TOKEN}", "TOKEN=…", "Use the TOKEN= line from Executor"]) {
      expect(findSecrets(placeholder), placeholder).toEqual([]);
    }
  });

  it("flags personal data as warnings, not placeholders", () => {
    expect(findPersonalData({ rules: "Mail ana.lopez@gmail.com or call +1 (415) 555-0134; notes in /home/ana/notes" }).map((f) => f.kind)).toEqual([
      "email address",
      "phone number",
      "local file path",
    ]);
    expect(findPersonalData("Write to someone@example.com about the 2026-10-14 meeting at 07:30")).toEqual([]);
  });

  it("refuses to share a spec with credentials", () => {
    const spec = decodeBotSpec({ ...base, persona: { soul: "-----BEGIN OPENSSH PRIVATE KEY-----", rules: "" } });
    expect(() => toShareableSpec(spec)).toThrow(SharedSpecContainsSecretsError);
  });

  it("serializes clean specs to JSON the strict decoder accepts", () => {
    const shared: unknown = JSON.parse(toShareableSpec(decodeBotSpec(base)));
    expect(shared).toMatchObject({ id: "chief-of-staff", version: "1.0.0" });
    expect(Result.isSuccess(decodeForeignBotSpec(shared))).toBe(true);
  });
});
