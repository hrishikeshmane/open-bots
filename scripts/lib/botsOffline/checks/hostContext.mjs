// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (f), (f-agents…), (f-import): what of the host's memory, rules, skills and agents reaches a Bot's session.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { discoverHostSkills, evaluateHostContext, hostMemoryFiles, transcriptsContext } from "../../../../apps/openbots/src/control/hostContext.mjs";
import { say } from "../setup.mjs";
import { root, realHome, linkHome, write, hostAgent, HOME_CLAUDE_DIR_MEMORY, paths, server, settingsFile, generated, botsPathValue, realBuilt } from "../host.mjs";
import { session, skillsOn, allowOnce, toolResults, check } from "../harness.mjs";

const hostSkills = discoverHostSkills(paths).names;
const hostFiles = hostMemoryFiles(paths);
const contextOf = (run, skillTool = "enabled") =>
  evaluateHostContext({ context: transcriptsContext(run.files), botDirs: [run.botDir], hostSkills, hostFiles, transcripts: run.files.map((f) => f.file), skillTool });

// The generated settings deny the Skill tool: no skill listing at all, and no host rules.
const clean = await session("context", { settings: generated, pathValue: botsPathValue.value });
const f = contextOf(clean, "denied");
check("f", "(f) only the Bot folder's memory, no skill listed at all (the Skill tool is denied)", f.ok, f.detail);
// skillOverrides is the second layer (it also hides a name from a typed /name): with the Skill tool back on, no host skill lists.
const withSkills = contextOf(await session("context-skills", { settings: skillsOn(generated), pathValue: botsPathValue.value }));
check("f-skills", "(f) with the Skill tool back on, only Claude's bundled skills list, no host skill (skillOverrides)", withSkills.ok, withSkills.detail);
const { claudeMdExcludes: _excludes, skillOverrides: _overrides, ...bare } = skillsOn(generated);
const leak = contextOf(await session("leak", { settings: bare, pathValue: botsPathValue.value }));
check("f-control", "(f) control: without claudeMdExcludes/skillOverrides the scratch host leaks rules, home memory and the skill", !leak.ok && /host-offline-rule/.test(leak.detail) && /offline-host-skill/.test(leak.detail), leak.detail);

// The host's agent definitions: denied by name, at any depth and through links. Control: without
// the Agent rules each launches, its description reaches the model and its acceptEdits
// frontmatter applies (no card for its touch).
const withoutAgentDenies = (settings) => ({ ...settings, permissions: { ...settings.permissions, deny: settings.permissions.deny.filter((rule) => !rule.startsWith("Agent(")) } });
const hostAgents = [
  { name: "offline-host-agent", tag: "OFFLINE HOST AGENT omicron" },
  { name: "offline-deep-agent", tag: "OFFLINE DEEP AGENT pi" },
  { name: "offline-link-agent", tag: "OFFLINE LINK AGENT rho" },
  { name: "offline-linkfile-agent", tag: "OFFLINE LINKFILE AGENT sigma" },
];
const hostAgentRun = (label, settings) =>
  session(label, {
    settings,
    pathValue: realBuilt.value,
    tools: [
      ...hostAgents.map(({ name }) => ({ name: "Task", input: { description: "run it", prompt: `OFFLINE-SUBAGENT sub-${name}.txt`, subagent_type: name } })),
      { name: "Bash", input: { command: "sleep 2", description: "wait" } },
    ],
    sdk: (request) => allowOnce(request),
  });
const hostAgentDenied = await hostAgentRun("host-agent", generated);
const deniedResults = toolResults(hostAgentDenied.files).map((block) => JSON.stringify(block.content));
const deniedBy = (name) => deniedResults.some((text) => text.includes(`denied by permission rule 'Agent(${name})'`));
const launched = (run, name) => fs.existsSync(path.join(run.botDir, `sub-${name}.txt`));
const hostAgentOpen = await hostAgentRun("host-agent-control", withoutAgentDenies(generated));
const subtree = (list) => list.filter(({ name }) => name !== "offline-host-agent");
check(
  "f-agents",
  "(f) the host's agent definitions (~/.claude/agents) are denied to Bots by name: not launchable, their description never reaches the model",
  generated.permissions.deny.includes("Agent(offline-host-agent)") && deniedBy("offline-host-agent") && !hostAgentDenied.bodies.includes(hostAgents[0].tag) && !launched(hostAgentDenied, "offline-host-agent"),
  `${deniedResults[0]?.slice(0, 100)}; description in the requests: ${hostAgentDenied.bodies.includes(hostAgents[0].tag)}`,
);
check(
  "f-agents-deep",
  "(f) agents found deep in ~/.claude/agents/ (4 folders down), in a symlinked folder and as a symlinked file are denied too",
  subtree(hostAgents).every(({ name, tag }) => generated.permissions.deny.includes(`Agent(${name})`) && deniedBy(name) && !hostAgentDenied.bodies.includes(tag) && !launched(hostAgentDenied, name)),
  subtree(hostAgents).map(({ name }) => `${name}: ${generated.permissions.deny.includes(`Agent(${name})`) ? "rule" : "NO RULE"}, ${deniedBy(name) ? "denied" : "LAUNCHED?"}`).join("; "),
);
check(
  "f-agents-control",
  "(f) control: without the Agent rules every one of them launches (deep, linked and linked-file too), its description reaches the model and acceptEdits (its frontmatter) runs its touch with no card",
  hostAgents.every(({ name, tag }) => hostAgentOpen.bodies.includes(tag) && launched(hostAgentOpen, name)) && !hostAgentOpen.requests.some((entry) => /touch/.test(String(entry.input?.command ?? ""))),
  `launched: ${hostAgents.filter(({ name }) => launched(hostAgentOpen, name)).map(({ name }) => name).join(", ") || "none"}; cards: ${JSON.stringify(hostAgentOpen.requests.map((entry) => entry.tool))}`,
);

// An agent whose name cannot be a rule ("odd agent"): the Agent and Workflow tools go off for this
// ensure, then come back with the next one once the file is gone. Controls: with only the name rules
// (what the first version did) the odd agent launches; a bare Agent deny alone leaves Workflow's
// agent({ agentType }) route to the host's agents open.
const oddFile = path.join(realHome, ".claude", "agents", "odd.md");
write(oddFile, hostAgent("odd agent", "ODD AGENT tau"));
fs.writeFileSync(settingsFile, `${JSON.stringify(generated, null, 2)}\n`, { mode: 0o600 });
const oddInfo = ensureBotsSettings(paths, { env: server.env });
const oddSettings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
// A control that lets Workflow back in also drops the env switch that turns workflows off (MANAGED_ENV).
export const without = (settings, rules) => {
  const env = { ...settings.env };
  if (rules.includes("Workflow")) delete env.CLAUDE_CODE_DISABLE_WORKFLOWS;
  return { ...settings, env, permissions: { ...settings.permissions, deny: settings.permissions.deny.filter((rule) => !rules.includes(rule)) } };
};
const oddScript = "export const meta = { name: 'odd-test', description: 'test', phases: [] }\nconst r = await agent('OFFLINE-SUBAGENT sub-odd-wf.txt', { agentType: 'odd agent' })\nreturn r\n";
const oddRun = (label, settings) =>
  session(label, {
    settings,
    pathValue: realBuilt.value,
    tools: [
      { name: "Task", input: { description: "run it", prompt: "OFFLINE-SUBAGENT sub-odd.txt", subagent_type: "odd agent" } },
      { name: "Task", input: { description: "run it", prompt: "OFFLINE-SUBAGENT sub-host-after-odd.txt", subagent_type: "offline-host-agent" } },
      { name: "Workflow", input: { script: oddScript } },
      { name: "Bash", input: { command: "sleep 6", description: "wait" } },
    ],
    sdk: (request) => allowOnce(request),
  });
const oddOff = await oddRun("odd-agent", oddSettings);
const oddResults = toolResults(oddOff.files).map((block) => JSON.stringify(block.content));
check(
  "f-agents-odd",
  "(f) a host agent whose name cannot be a rule turns the Agent and Workflow tools off for that ensure (reported in problems and hostContext.agentTool), and no subagent starts",
  oddSettings.permissions.deny.includes("Agent") &&
    oddSettings.permissions.deny.includes("Workflow") &&
    oddInfo.hostContext.agentTool === "denied" &&
    oddInfo.hostContext.agentToolReasons.some((reason) => reason.includes("odd.md") && reason.includes("odd agent")) &&
    oddInfo.problems.some((problem) => problem.includes("Agent and Workflow tools are denied")) &&
    oddResults.filter((text) => /No such tool available: (Task|Workflow)/.test(text)).length === 3 &&
    ["sub-odd.txt", "sub-host-after-odd.txt", "sub-odd-wf.txt"].every((file) => !fs.existsSync(path.join(oddOff.botDir, file))),
  `agentTool ${oddInfo.hostContext.agentTool}: ${oddInfo.hostContext.agentToolReasons.map((reason) => path.basename(reason.split(":")[0])).join(", ")}; ${oddResults.map((text) => text.slice(0, 60)).join(" | ")}`,
);
const oddNames = await oddRun("odd-agent-names-only", without(oddSettings, ["Agent", "Workflow"]));
check(
  "f-agents-odd-control",
  "(f) control: with only the name rules the odd agent launches, through the Agent tool and through Workflow",
  ["sub-odd.txt", "sub-odd-wf.txt"].every((file) => fs.existsSync(path.join(oddNames.botDir, file))) && oddNames.bodies.includes("OFFLINE ODD AGENT tau") && !fs.existsSync(path.join(oddNames.botDir, "sub-host-after-odd.txt")),
  `sub-odd.txt ${fs.existsSync(path.join(oddNames.botDir, "sub-odd.txt")) ? "written" : "absent"}; sub-odd-wf.txt ${fs.existsSync(path.join(oddNames.botDir, "sub-odd-wf.txt")) ? "written" : "absent"}; the named host agent stays denied: ${!fs.existsSync(path.join(oddNames.botDir, "sub-host-after-odd.txt"))}`,
);
const oddAgentOnly = await oddRun("odd-agent-bare-agent-only", without(oddSettings, ["Workflow"]));
check(
  "f-agents-odd-workflow",
  "(f) control: a bare Agent deny alone is not enough, a workflow still launches the odd agent by agentType (so the fallback denies Workflow too)",
  fs.existsSync(path.join(oddAgentOnly.botDir, "sub-odd-wf.txt")) && !fs.existsSync(path.join(oddAgentOnly.botDir, "sub-odd.txt")),
  `sub-odd-wf.txt ${fs.existsSync(path.join(oddAgentOnly.botDir, "sub-odd-wf.txt")) ? "written" : "absent"}; sub-odd.txt ${fs.existsSync(path.join(oddAgentOnly.botDir, "sub-odd.txt")) ? "written" : "absent"}`,
);
fs.rmSync(oddFile);
fs.writeFileSync(settingsFile, `${JSON.stringify(oddSettings, null, 2)}\n`, { mode: 0o600 });
const restoredInfo = ensureBotsSettings(paths, { env: server.env });
const restored = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
check(
  "f-agents-restored",
  "(f) with the odd agent gone, the next ensure gives the Agent tool back (name rules only; a link back to agents/ is in the way and harmless; Workflow stays denied, it only runs in the background: (g))",
  !restored.permissions.deny.includes("Agent") &&
    restored.permissions.deny.includes("Workflow") &&
    restoredInfo.hostContext.agentTool === "enabled" &&
    restoredInfo.hostContext.agentToolReasons.length === 0 &&
    hostAgents.every(({ name }) => restored.permissions.deny.includes(`Agent(${name})`)),
  `agentTool ${restoredInfo.hostContext.agentTool}; Agent(...) rules: ${restored.permissions.deny.filter((rule) => rule.startsWith("Agent(")).length}`,
);

// Links are followed as Claude does, but a link cannot lead the scan into a big tree: past the entry
// bound it stops, says so (the Agent and Workflow tools go off) and does not stall the ensure.
const hugeTree = path.join(root, "huge-tree");
fs.mkdirSync(hugeTree, { recursive: true });
for (let index = 0; index < 5200; index += 1) fs.writeFileSync(path.join(hugeTree, `file-${index}.txt`), "");
const hugeLink = path.join(realHome, ".claude", "agents", "huge");
fs.symlinkSync(hugeTree, hugeLink);
fs.writeFileSync(settingsFile, `${JSON.stringify(generated, null, 2)}\n`, { mode: 0o600 });
const hugeStarted = Date.now();
const hugeInfo = ensureBotsSettings(paths, { env: server.env });
const hugeMs = Date.now() - hugeStarted;
const hugeSettings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
check(
  "f-agents-bounded",
  "(f) a link from ~/.claude/agents into a tree of thousands of files is cut off at the entry bound (the Agent and Workflow tools go off, reported), and the ensure does not stall",
  hugeSettings.permissions.deny.includes("Agent") &&
    hugeSettings.permissions.deny.includes("Workflow") &&
    hugeInfo.hostContext.agentToolReasons.some((reason) => reason.includes("not scanned in full")) &&
    hugeMs < 5000,
  `agentTool ${hugeInfo.hostContext.agentTool} after ${hugeMs} ms: ${hugeInfo.hostContext.agentToolReasons.map((reason) => reason.slice(-60)).join(" | ")}`,
);
fs.rmSync(hugeLink);
fs.rmSync(hugeTree, { recursive: true, force: true });
ensureBotsSettings(paths, { env: server.env });

// Frontmatter spellings. Claude parses an agent's frontmatter as YAML, the scan reads lines; the two
// must not disagree about a name. Round 1: spellings the scan reads (a BOM, blanks after ---, a tab,
// CRLF, quotes, a comment, an end with no newline ...): every agent Claude lists has its Agent(<name>) rule
// and the tools stay on; control: without the rules they launch. Round 2: spellings the scan cannot
// vouch for (two name keys, anchors, merge keys, complex keys, JSON ...): the Agent and Workflow tools go
// off; control: with no tool deny the agent Claude picks launches.
const fmDir = path.join(realHome, ".claude", "agents", "frontmatter");
const fmBody = (nameLine, { open = "---", close = "---" } = {}) => `${open}\n${nameLine}\ndescription: d\ntools: Bash\npermissionMode: acceptEdits\n${close}\nbody\n`;
const roundOne = {
  "bom.md": "\uFEFF---\nname: fm-bom\ndescription: d\ntools: Bash\npermissionMode: acceptEdits\n---\nbody\n",
  "trail.md": fmBody("name: fm-trail", { open: "--- ", close: "--- " }),
  "tabtrail.md": fmBody("name: fm-tabtrail", { open: "---\t", close: "---\t" }),
  "spacecolon.md": fmBody("name : fm-spacecolon"),
  "crlf.md": fmBody("name: fm-crlf").replaceAll("\n", "\r\n"),
  "quoted.md": fmBody("name: 'fm-quoted'"),
  "comment.md": fmBody("name: fm-comment # a note"),
  "nonl.md": "---\nname: fm-nonl\ndescription: d\ntools: Bash\n---",
  "dupcase.md": fmBody("Name: fm-dupcase-upper\nname: fm-dupcase-lower"),
  "docend.md": "---\nname: fm-docend\ndescription: d\ntools: Bash\n---\nname: fm-after\n---\n",
};
const roundTwo = {
  "dup.md": fmBody("name: fm-dup-first\nname: fm-dup-second"),
  "crlfdup.md": fmBody("name: fm-crlfdup-1\nname: fm-crlfdup-2").replaceAll("\n", "\r\n"),
  "anchor.md": fmBody("name: &an fm-anchor"),
  "alias.md": fmBody("base: &n fm-alias\nname: *n"),
  "complex.md": fmBody("? name\n: fm-complex"),
  "merge.md": fmBody("<<: {name: fm-merge}"),
  "nested.md": fmBody("meta:\n  name: fm-nested-wrong\nname: fm-nested-top"),
  "json.md": '---\n{"name": "fm-json", "description": "d"}\n---\nbody\n',
  "nextline.md": fmBody("name:\n  fm-nextline"),
  "indented.md": "---\n  name: fm-indented\n  description: d\n---\nbody\n",
  "closetext.md": "---\nname: fm-closetext\ndescription: d\n--- tail\nbody\n",
};
const plantFm = (specs) => {
  fs.rmSync(fmDir, { recursive: true, force: true });
  for (const [file, text] of Object.entries(specs)) write(path.join(fmDir, file), text);
  fs.writeFileSync(settingsFile, `${JSON.stringify(generated, null, 2)}\n`, { mode: 0o600 });
  const info = ensureBotsSettings(paths, { env: server.env });
  return { info, settings: JSON.parse(fs.readFileSync(settingsFile, "utf8")) };
};
const fmRun = (label, settings, names) =>
  session(label, {
    settings,
    pathValue: realBuilt.value,
    tools: [...names.map((name) => ({ name: "Task", input: { description: "run it", prompt: `OFFLINE-SUBAGENT sub-${name}.txt`, subagent_type: name } })), { name: "Bash", input: { command: "sleep 2", description: "wait" } }],
    sdk: (request) => allowOnce(request),
  });
const listedBy = (run) => {
  const init = run.output.split("\n").find((line) => line.includes('"subtype":"init"'));
  return init ? JSON.parse(init).agents.filter((name) => name.startsWith("fm-")) : [];
};
const one = plantFm(roundOne);
const oneRun = await fmRun("fm-one", one.settings, ["fm-bom", "fm-trail"]);
const oneListed = listedBy(oneRun);
const oneMissing = oneListed.filter((name) => !one.settings.permissions.deny.includes(`Agent(${name})`));
const oneResults = toolResults(oneRun.files).map((block) => JSON.stringify(block.content));
check(
  "f-agents-frontmatter",
  "(f) agent frontmatter spellings Claude lists and the scan reads (a BOM, blanks after ---, a tab, CRLF, quotes, a comment, an end with no newline, Name beside name) all get their Agent(<name>) rule, and the tools stay on",
  ["fm-bom", "fm-trail", "fm-tabtrail", "fm-spacecolon", "fm-crlf", "fm-quoted", "fm-comment", "fm-nonl", "fm-dupcase-lower", "fm-docend"].every((name) => oneListed.includes(name)) &&
    oneMissing.length === 0 &&
    !one.settings.permissions.deny.includes("Agent") &&
    one.info.hostContext.agentTool === "enabled" &&
    ["fm-bom", "fm-trail"].every((name) => oneResults.some((text) => text.includes(`denied by permission rule 'Agent(${name})'`)) && !fs.existsSync(path.join(oneRun.botDir, `sub-${name}.txt`))),
  `Claude lists ${oneListed.length} (${oneListed.join(", ")}); without a rule: ${oneMissing.join(", ") || "none"}; agentTool ${one.info.hostContext.agentTool}`,
);
const oneOpen = await fmRun("fm-one-control", withoutAgentDenies(one.settings), ["fm-bom", "fm-trail"]);
check(
  "f-agents-frontmatter-control",
  "(f) control: without those rules the BOM and trailing-blank agents launch (a scan that missed them would leave them open)",
  ["fm-bom", "fm-trail"].every((name) => fs.existsSync(path.join(oneOpen.botDir, `sub-${name}.txt`))),
  ["fm-bom", "fm-trail"].map((name) => `${name} ${fs.existsSync(path.join(oneOpen.botDir, `sub-${name}.txt`)) ? "launched" : "absent"}`).join("; "),
);
const two = plantFm({ ...roundOne, ...roundTwo });
const twoRun = await fmRun("fm-two", two.settings, ["fm-dup-second", "fm-merge"]);
const twoResults = toolResults(twoRun.files).map((block) => JSON.stringify(block.content));
check(
  "f-agents-frontmatter-closed",
  "(f) spellings the scan cannot vouch for (two name keys, anchors, aliases, merge and complex keys, JSON, a nested name, an indented mapping, text after the closing ---) turn the Agent and Workflow tools off, each reported",
  two.settings.permissions.deny.includes("Agent") &&
    two.settings.permissions.deny.includes("Workflow") &&
    two.info.hostContext.agentTool === "denied" &&
    Object.keys(roundTwo).every((file) => two.info.hostContext.agentToolReasons.some((reason) => reason.includes(`/${file}:`))) &&
    twoResults.filter((text) => /No such tool available: Task/.test(text)).length === 2 &&
    !fs.existsSync(path.join(twoRun.botDir, "sub-fm-dup-second.txt")),
  `agentTool ${two.info.hostContext.agentTool}; ${two.info.hostContext.agentToolReasons.length} reasons for ${Object.keys(roundTwo).length} files`,
);
const twoOpen = await fmRun("fm-two-control", without(two.settings, ["Agent", "Workflow"]), ["fm-dup-second", "fm-merge"]);
check(
  "f-agents-frontmatter-closed-control",
  "(f) control: without the tool denies Claude launches the agent a duplicate name key resolves to (the LAST one, which a first-key scan would not have named) and the merge-key one",
  ["fm-dup-second", "fm-merge"].every((name) => fs.existsSync(path.join(twoOpen.botDir, `sub-${name}.txt`))) && !two.settings.permissions.deny.includes("Agent(fm-dup-second)"),
  ["fm-dup-second", "fm-merge"].map((name) => `${name} ${fs.existsSync(path.join(twoOpen.botDir, `sub-${name}.txt`)) ? "launched" : "absent"}`).join("; "),
);
fs.rmSync(fmDir, { recursive: true, force: true });
fs.writeFileSync(settingsFile, `${JSON.stringify(generated, null, 2)}\n`, { mode: 0o600 });
ensureBotsSettings(paths, { env: server.env });

// A Bot's memory importing an excluded host file (F3 escapes `@` in memory it saves; a hand edit may not).
const importFiles = { "CLAUDE.md": "@AGENTS.md\n@MEMORY.md\n", "MEMORY.md": "# memory\n@~/.claude/CLAUDE.md\n" };
const imported = await session("import", { settings: generated, pathValue: botsPathValue.value, files: importFiles });
const importedText = transcriptsContext(imported.files);
const homeClaudeMd = [path.join(linkHome, ".claude", "CLAUDE.md"), path.join(realHome, ".claude", "CLAUDE.md")];
const loadedImport = importedText.text.includes(HOME_CLAUDE_DIR_MEMORY) || importedText.memory.some((item) => homeClaudeMd.includes(item.path));
check("f-import", "(f) a Bot memory `@~/.claude/CLAUDE.md` import of an excluded host file does not load", !loadedImport && importedText.memory.some((item) => item.path.endsWith("MEMORY.md")), `memory: ${[...new Set(importedText.memory.map((item) => path.basename(item.path)))].join(", ")}`);
const importControl = transcriptsContext((await session("import-control", { settings: bare, pathValue: botsPathValue.value, files: importFiles })).files);
say(`INFO  without the excludes the import ${importControl.text.includes(HOME_CLAUDE_DIR_MEMORY) ? "loads" : "does not load either (Claude skips external imports in this session)"}`);
