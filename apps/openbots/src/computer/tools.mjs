// The `computer` MCP server's tools: T3's own `preview_*` names, descriptions and input schemas, so
// models already know them and bot-kit's step labels apply (docs/hld/computer-use.md "What the Bot
// gets"). Copied from vendor/t3code/apps/server/src/mcp/toolkits/preview/tools.ts (descriptions)
// and vendor/t3code/packages/contracts/src/previewAutomation.ts (input schemas), with these cuts:
//   - no `tabId`, `sessionId` or `profileId` (one tab per Bot, its own profile), and the
//     descriptions say "the page" where T3 says "the tab selected by tabId";
//   - preview_navigate takes `url` only: T3's `target` (an environment port) is a dev server on
//     this machine, which the Bot's browser can never reach (the proxy refuses loopback);
//   - preview_snapshot has no `save`: the host keeps every screenshot outside the Bot folder, and
//     the chat shows it from there (CONTRACT M2), so there is no path to hand back.
// Not offered: preview_open, preview_evaluate, preview_upload, preview_drag, preview_recording_*,
// preview_dialog, preview_resize, preview_set_appearance.
// preview_confirm is ours: the owner's decision on a gated act (Claude `ask`, Codex `prompt`).

export const COMPUTER_SERVER = "computer";

const URL_GUIDANCE =
  "Absolute http(s) URL or a schemeless host such as example.com. Schemeless hosts use https.";
const TIMEOUT = {
  type: "integer",
  exclusiveMinimum: 0,
  maximum: 60000,
  description: "Maximum wait in milliseconds. Defaults to 15000; maximum 60000.",
};
const LOCATOR = {
  type: "string",
  minLength: 1,
  description:
    "Use locator='aria-ref=<ref>' with a ref from the latest server snapshot (including iframe elements), or a unique Playwright role/text selector. Refs expire on navigation, a new snapshot, or control handoff; refresh the snapshot after a stale-ref error.",
};
const SELECTOR = {
  type: "string",
  minLength: 1,
  description: "Legacy CSS selector such as button[type='submit']. Prefer locator for resilient role/text targeting.",
};
const described = (schema, description) => ({ ...schema, description });
const POINTER = {
  selector: SELECTOR,
  locator: LOCATOR,
  x: { type: "number", description: "Viewport-relative X coordinate in CSS pixels. Must be paired with y." },
  y: { type: "number", description: "Viewport-relative Y coordinate in CSS pixels. Must be paired with x." },
  timeoutMs: TIMEOUT,
};
const object = (properties, { required = [], description } = {}) => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
  additionalProperties: false,
  ...(description ? { description } : {}),
});

const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const safe = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
const act = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };

/** Every tool the server offers, in T3's order, then preview_confirm. `kind`: read | act | confirm. */
export const COMPUTER_TOOLS = Object.freeze([
  {
    name: "preview_status",
    kind: "read",
    title: "Get preview status",
    annotations: { ...read, openWorldHint: false },
    description:
      "Report whether this Bot's browser is automation-capable, including its control owner (the owner may have taken over), pending dialog, URL, title, loading state and measured CSS-pixel size.",
    inputSchema: object({}),
  },
  {
    name: "preview_navigate",
    kind: "act",
    title: "Navigate browser preview",
    annotations: safe,
    description: "Navigate this Bot's browser, for example {url:'https://example.com'}.",
    inputSchema: object(
      {
        url: { type: "string", minLength: 1, maxLength: 2048, description: `Website URL. ${URL_GUIDANCE} Use this for public pages and directly reachable URLs.` },
        readiness: {
          type: "string",
          enum: ["load", "domContentLoaded", "none"],
          description: "Readiness milestone before returning. 'load' is the default; use 'none' only when a later wait call will verify the page.",
        },
        timeoutMs: TIMEOUT,
      },
      { required: ["url"], description: "Navigates the browser. For most public pages use url." },
    ),
  },
  {
    name: "preview_snapshot",
    kind: "read",
    title: "Inspect browser page",
    annotations: safe,
    description:
      "Inspect a page before interacting. Returns page state, semantic elements, diagnostics and screenshot dimensions. Snapshots include an accessibilityTree with refs; pass locator=aria-ref=<ref> to target one exact element, including inside frames. Refresh refs after navigation, another snapshot, or human takeover. The text is capped near 20 KB and lists what it omitted. Set includeImage=true only when you need to see the page; the image stays in tool history, and the owner sees it in the chat.",
    inputSchema: object({
      includeImage: { type: "boolean", description: "Include the image in the tool response. Defaults to false. Set true only when you need to see the page." },
    }),
  },
  {
    name: "preview_click",
    kind: "act",
    title: "Click preview page",
    annotations: act,
    description:
      "Click exactly one target in the page. Prefer a Playwright locator; selector accepts legacy CSS; x and y must be supplied together. Set button=right for a context menu or clickCount=2 for a double-click.",
    inputSchema: object(
      {
        ...POINTER,
        button: { type: "string", enum: ["left", "right", "middle"], description: "Mouse button. Defaults to left; right opens the page's context menu." },
        clickCount: { type: "integer", minimum: 1, maximum: 3, description: "1 for a click, 2 for a double-click, 3 for a triple-click. Defaults to 1." },
      },
      { description: "Clicks one target. Provide exactly one of locator, selector, or the x/y coordinate pair." },
    ),
  },
  {
    name: "preview_type",
    kind: "act",
    title: "Type into preview page",
    annotations: act,
    description: "Insert literal text into one input in the page. Prefer a Playwright locator; set clear=true to replace existing text.",
    inputSchema: object(
      {
        text: { type: "string", description: "Literal text to insert." },
        selector: described(SELECTOR, "Legacy CSS selector for the input. Prefer locator."),
        locator: described(LOCATOR, "Playwright selector for the input, for example role=textbox[name='Message'] or textarea[placeholder*='Message']."),
        clear: { type: "boolean", description: "Clear the existing input value before inserting text. Defaults to false." },
        timeoutMs: TIMEOUT,
      },
      { required: ["text"], description: "Types into locator/selector, or into the currently focused element when neither target is provided." },
    ),
  },
  {
    name: "preview_hover",
    kind: "read",
    title: "Hover preview page",
    annotations: safe,
    description: "Move the mouse over exactly one target in the page, to reveal hover menus and tooltips.",
    inputSchema: object(POINTER, { description: "Moves the mouse over one target. Provide exactly one of locator, selector, or the x/y coordinate pair." }),
  },
  {
    name: "preview_select",
    kind: "act",
    title: "Select preview option",
    annotations: act,
    description:
      "Choose options in one native <select> in the page, by option value or visible label. Custom dropdowns are not <select>; click them open and click the option instead.",
    inputSchema: object(
      {
        selector: described(SELECTOR, "Legacy CSS selector for a <select>. Prefer locator."),
        locator: described(LOCATOR, "The <select> element, for example aria-ref=<ref> or role=combobox[name='Size']."),
        values: {
          type: "array",
          items: { type: "string" },
          maxItems: 100,
          description: "Option values or visible labels to select. Pass several for a multiple select, or an empty list to clear it.",
        },
        timeoutMs: TIMEOUT,
      },
      { required: ["values"], description: "Chooses options in one native <select> element." },
    ),
  },
  {
    name: "preview_press",
    kind: "act",
    title: "Press key in preview page",
    annotations: act,
    description: "Press one keyboard key in the page. Examples: {key:'Enter'}, {key:'Escape'}, or {key:'a',modifiers:['Meta']}.",
    inputSchema: object(
      {
        key: { type: "string", minLength: 1, description: "Keyboard key name such as Enter, Escape, Tab, ArrowDown, Backspace, or a single character." },
        modifiers: { type: "array", items: { type: "string", enum: ["Alt", "Control", "Meta", "Shift"] }, description: "Modifier keys held while pressing key." },
      },
      { required: ["key"], description: "Presses one keyboard key in the browser." },
    ),
  },
  {
    name: "preview_scroll",
    kind: "read",
    title: "Scroll preview page",
    annotations: safe,
    description: "Scroll the page. Positive deltaY scrolls down and positive deltaX scrolls right; a locator/selector targets a container.",
    inputSchema: object(
      {
        deltaX: { type: "number", description: "Horizontal scroll delta in CSS pixels. Positive scrolls right. Defaults to 0." },
        deltaY: { type: "number", description: "Vertical scroll delta in CSS pixels. Positive scrolls down. Defaults to 0." },
        selector: described(SELECTOR, "Legacy CSS selector for a scrollable container. Omit to scroll the viewport."),
        locator: described(LOCATOR, "Playwright selector for a scrollable container. Omit to scroll the viewport."),
      },
      { description: "Scrolls the viewport, or a locator/selector container. Provide deltaX, deltaY, or both." },
    ),
  },
  {
    name: "preview_wait_for",
    kind: "read",
    title: "Wait for preview page condition",
    annotations: read,
    description: "Wait in the page until all supplied locator, selector, text, and URL conditions match.",
    inputSchema: object(
      {
        selector: described(SELECTOR, "Legacy CSS selector that must match an element. Prefer locator."),
        locator: described(LOCATOR, "Playwright selector that must match an element, for example role=button[name='Send']."),
        text: { type: "string", minLength: 1, description: "Case-sensitive substring that must appear in visible document text." },
        urlIncludes: { type: "string", minLength: 1, description: "Substring that must appear in the current absolute URL." },
        timeoutMs: TIMEOUT,
      },
      { description: "Waits until all provided conditions match. Use after click/type when the page changes asynchronously." },
    ),
  },
  {
    name: "preview_confirm",
    kind: "confirm",
    title: "Ask the owner",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    description:
      "Call this with the token and summary a needs_approval answer gave you, verbatim; the owner decides. When they allow it, the step runs and you get its result.",
    inputSchema: object(
      {
        token: { type: "string", minLength: 1, maxLength: 64, description: "The token from the needs_approval answer, exactly as given." },
        summary: { type: "string", minLength: 1, maxLength: 1000, description: "The summary from the needs_approval answer, exactly as given." },
      },
      { required: ["token", "summary"] },
    ),
  },
]);

const names = (kind) => Object.freeze(COMPUTER_TOOLS.filter((tool) => tool.kind === kind).map((tool) => tool.name));
/** Read tools: allowed (Claude), approve (Codex). */
export const READ = names("read");
/** Acts: allowed too; the host gates each one from browser facts (needs_approval). */
export const ACT = names("act");
/** The owner's decision: Claude `ask`, Codex `prompt`. */
export const CONFIRM = names("confirm");
/** Every tool name the server offers. */
export const ALL_TOOLS = Object.freeze(COMPUTER_TOOLS.map((tool) => tool.name));
/** T3 preview tools we never offer (tests check none of these is listed). */
export const NOT_OFFERED = Object.freeze([
  "preview_open",
  "preview_evaluate",
  "preview_upload",
  "preview_drag",
  "preview_recording_start",
  "preview_recording_stop",
  "preview_dialog",
  "preview_resize",
  "preview_set_appearance",
]);

/** Claude's rule name for a tool of this server. */
export const claudeToolRule = (name) => `mcp__${COMPUTER_SERVER}__${name}`;

/**
 * What the server tells the model at initialize (Claude and Codex both put a server's
 * instructions in the session's context; connectors-mcp does the same). Present only while the
 * Bot's Computer is on, because only then does it have the server.
 */
export const COMPUTER_INSTRUCTIONS = [
  "This Bot's own browser. Pages are read with preview_snapshot; act with preview_click, preview_type, preview_press and preview_select on aria-ref locators from the latest snapshot.",
  "When an app's connector can do the task, use the connector instead of the browser.",
  "Prefer preview_snapshot's text to screenshots; ask for includeImage only when you need to see the page.",
  "For sign-ins, passwords, codes and payments, ask the owner to Take over the browser on the Computer page; never type them yourself.",
  "A step that needs the owner's OK answers needs_approval: call preview_confirm with its token and summary, exactly as given.",
].join(" ");
