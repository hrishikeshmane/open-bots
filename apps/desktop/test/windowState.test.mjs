import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { DEFAULT_SIZE, initialBounds, readWindowState, writeWindowState } from "../src/windowState.mjs";

const laptop = { x: 0, y: 25, width: 1512, height: 920 };
const monitor = { x: 1512, y: 0, width: 2560, height: 1440 };

test("the window opens where it was while that still fits a display", () => {
  const bounds = { x: 1700, y: 100, width: 1400, height: 900 };
  assert.deepEqual(initialBounds({ bounds, maximized: false }, [laptop, monitor]), bounds);
});

test("a window from an unplugged monitor opens at the default size", () => {
  const bounds = { x: 1700, y: 100, width: 1400, height: 900 };
  assert.deepEqual(initialBounds({ bounds, maximized: false }, [laptop]), DEFAULT_SIZE);
  assert.deepEqual(initialBounds(null, [laptop]), DEFAULT_SIZE);
});

test("a window snapped 1px past a display's edge still opens there; 2px past does not", () => {
  const snapped = { x: -1, y: 24, width: 1514, height: 922 };
  assert.deepEqual(initialBounds({ bounds: snapped, maximized: false }, [laptop]), snapped);
  assert.deepEqual(initialBounds({ bounds: { ...snapped, x: -2 }, maximized: false }, [laptop]), DEFAULT_SIZE);
});

test("saved state reads back; a broken file reads as none", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-desktop-"));
  const file = path.join(dir, "window-state.json");
  writeWindowState(file, { bounds: { x: 10, y: 20, width: 800, height: 600 }, maximized: true });
  assert.deepEqual(readWindowState(file), { bounds: { x: 10, y: 20, width: 800, height: 600 }, maximized: true });
  fs.writeFileSync(file, "{");
  assert.equal(readWindowState(file), null);
  assert.equal(readWindowState(path.join(dir, "missing.json")), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
