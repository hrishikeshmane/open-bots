/**
 * The app's own pages before the web app loads: a status line (starting, failed with Try again)
 * and setup's progress, as data: URLs in the main window. Its preload bridge (`retry`) is the only
 * script they call.
 */
const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const palette = (dark) => ({
  background: dark ? "#000000" : "#fcfcfc",
  ink: dark ? "#f4f4f5" : "#111111",
  faint: dark ? "rgba(244,244,245,.55)" : "rgba(17,17,17,.55)",
  warn: dark ? "#f5b544" : "#a15c00",
});

function page(appName, dark, body, extraCss = "", reduced = false) {
  const { background, ink, faint } = palette(dark);
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>${escape(appName)}</title><style>
html,body{margin:0;height:100%}body{background:${background};color:${ink};font:14px/1.45 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;-webkit-app-region:drag;user-select:none;text-align:center;padding:0 48px}
h1{font-size:17px;font-weight:600;margin:0}p{margin:0;color:${faint};max-width:440px}button{-webkit-app-region:no-drag;margin-top:8px;font:inherit;padding:6px 14px;border-radius:999px;border:1px solid ${faint};background:transparent;color:inherit}
.dot{width:8px;height:8px;border-radius:50%;background:${faint};animation:pulse 1.2s ease-in-out infinite}@keyframes pulse{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.dot{animation:none}}${reduced ? ".dot{animation:none}" : ""}
${extraCss}</style></head><body>${body}</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/**
 * "Starting OpenBots…" with a pulsing dot, or a failure with its detail and Try again; `command`, a
 * terminal command the detail points to, on a line of its own that a person can select and copy.
 */
export function statusPage({ appName, dark, title, detail = null, command = null, retry = false, reduced = false }) {
  const { faint } = palette(dark);
  const css = command ? `code{-webkit-app-region:no-drag;user-select:all;cursor:text;max-width:440px;overflow-wrap:anywhere;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;padding:6px 10px;border:1px solid ${faint};border-radius:8px}` : "";
  return page(appName, dark, `${retry ? "" : '<div class="dot"></div>'}<h1>${escape(title)}</h1>${detail ? `<p>${escape(detail)}</p>` : ""}${command ? `<code data-testid="status-command">${escape(command)}</code>` : ""}${retry ? '<button onclick="window.openbotsDesktop.retry()">Try again</button>' : ""}`, css, reduced);
}

const GLYPH = { done: "✓", warn: "!", active: "", pending: "" };

/** Setup's progress (firstRun.mjs setupProgress): one row per step, the running one pulsing. */
export function progressPage({ appName, dark, title, line, steps, reduced = false }) {
  const { faint, warn } = palette(dark);
  const rows = steps
    .map(
      (step) =>
        `<li data-state="${step.state}"><span class="mark">${step.state === "active" ? '<span class="dot"></span>' : GLYPH[step.state]}</span><span><span class="title">${escape(step.title)}</span>${step.detail ? `<span class="detail">${escape(step.detail)}</span>` : ""}</span></li>`,
    )
    .join("");
  const css = `ul{list-style:none;margin:14px 0 0;padding:0;display:grid;gap:10px;text-align:left;min-width:300px}
li{display:grid;grid-template-columns:18px 1fr;gap:10px;align-items:start}li[data-state=pending]{color:${faint}}
.mark{display:flex;justify-content:center;align-items:center;height:20px;font-weight:600}li[data-state=warn] .mark{color:${warn}}
.title{display:block}.detail{display:block;font-size:12.5px;color:${faint};max-width:380px}`;
  return page(appName, dark, `<h1>${escape(title)}</h1><p>${escape(line)}</p><ul data-testid="setup-steps">${rows}</ul>`, css, reduced);
}
