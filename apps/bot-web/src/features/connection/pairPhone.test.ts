import { describe, expect, it } from "vite-plus/test";

import { codeFromHash } from "./PairPhoneRoute";

describe("the Add a phone link", () => {
  it("carries the code in the fragment only", () => {
    expect(codeFromHash("#code=ABCD-EFGH-JKLM")).toBe("ABCD-EFGH-JKLM");
    expect(codeFromHash("code=abcd")).toBe("abcd");
    expect(codeFromHash("#token=x")).toBe("");
    expect(codeFromHash("")).toBe("");
  });
});
