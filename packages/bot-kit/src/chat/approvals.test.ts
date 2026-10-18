import { describe, expect, it } from "vite-plus/test";

import { folderRelativeTarget } from "./approvals.ts";

describe("an approval's target, relative to the Bot's folder", () => {
  const folder = "/home/me/.openbots/projects/scout";
  it("drops the folder from the paths inside it, line by line", () => {
    expect(folderRelativeTarget(`${folder}/MEMORY.md`, folder)).toBe("MEMORY.md");
    expect(folderRelativeTarget(`${folder}/notes/a.md\n${folder}/notes/b.md`, `${folder}/`)).toBe("notes/a.md\nnotes/b.md");
  });
  it("keeps every other path whole: outside the folder, a sibling sharing its prefix, the folder itself", () => {
    expect(folderRelativeTarget("/etc/hosts", folder)).toBe("/etc/hosts");
    expect(folderRelativeTarget(`${folder}-notes/x.md`, folder)).toBe(`${folder}-notes/x.md`);
    expect(folderRelativeTarget(`${folder}/`, folder)).toBe(`${folder}/`);
    expect(folderRelativeTarget(`${folder}/x.md`, null)).toBe(`${folder}/x.md`);
  });
});
