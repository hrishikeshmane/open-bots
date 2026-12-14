/** `GET /v1/search/rooms` decoded (control/decode.ts): one good answer comes back as it was; each bad shape is the plain refusal. */
import { describe, it } from "vite-plus/test";

import { checkDecodeCase, type DecodeCase, without } from "./decode.fixtures.ts";

const hit = { room: "crew", roomName: "Crew", id: "rm_1", kind: "reply", author: { kind: "bot", slug: "chief" }, at: "2026-12-13T10:00:00.000Z", snippet: "…the cheapest week" };
const answer = { results: [hit, { ...hit, id: "rm_0", kind: "owner", author: { kind: "owner" } }], truncated: false };

const cases: ReadonlyArray<DecodeCase> = [
  {
    route: "GET /v1/search/rooms",
    run: (c) => c.rooms.search("cheap"),
    good: answer,
    bad: [
      without(answer, "truncated"),
      without(answer, "results"),
      { ...answer, results: null },
      { ...answer, truncated: "no" },
      { ...answer, results: [without(hit, "snippet")] },
      { ...answer, results: [{ ...hit, id: 7 }] },
      { ...answer, results: [{ ...hit, kind: "event" }] },
      { ...answer, results: [{ ...hit, author: "chief" }] },
      { ...answer, results: [without(hit, "roomName")] },
      "results",
    ],
  },
];

describe("Group chat search: every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));
});
