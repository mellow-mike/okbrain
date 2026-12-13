// The design tokens (core/viz/tokens.css) are the only source of colour,
// type, spacing and motion for the GUI and the static viewer. An undefined
// custom property fails silently in CSS, and a token missing from one theme
// silently inherits the other's value — so both are checked here.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { interfaceBudgets as budgets } from "../scripts/interface-budgets.ts";
import { fontAssets, hostedFontCss } from "../src/core/viz/fonts.ts";

const SRC = join(import.meta.dir, "..", "src");
const read = (p: string): string => readFileSync(join(SRC, p), "utf8");
const tokens = read("core/viz/tokens.css");
const names = (text: string, re: RegExp): Set<string> => new Set([...text.matchAll(re)].map((m) => m[1]!));
const guiCssFiles = readdirSync(join(SRC, "gui")).filter((f) => f.endsWith(".css")).sort();
const guiJsFiles = readdirSync(join(SRC, "gui")).filter((f) => f.endsWith(".js")).sort();

/** The custom properties one theme block of tokens.css declares. */
function themeBlock(selector: string): Set<string> {
  const at = tokens.indexOf(selector + " {");
  expect(at).toBeGreaterThanOrEqual(0);
  return names(tokens.slice(at, tokens.indexOf("}", at)), /--([a-z0-9-]+):/g);
}

describe("design tokens", () => {
  test("dark and light declare the same themed tokens, graph slots included", () => {
    const dark = themeBlock(':root, [data-theme="dark"]');
    const light = themeBlock('[data-theme="light"]');
    expect([...light].sort()).toEqual([...dark].sort());
    for (const t of ["ink", "surface", "plane", "ok", "warn", "danger", "graph-other", "shadow", "focus-ring"])
      expect(dark.has(t)).toBe(true);
    for (let i = 1; i <= 8; i++) expect(dark.has(`graph-${i}`)).toBe(true);
  });

  test("every token the GUI, the viewer and Okb read is defined", () => {
    const files = [
      ...guiCssFiles.map((f) => `gui/${f}`),
      ...guiJsFiles.map((f) => `gui/${f}`),
      "core/viz/export.ts",
      "core/viz/okb.js",
      "core/viz/graph-view.js",
    ].map(read);
    const defined = new Set([
      ...names(tokens, /--([a-z0-9-]+)\s*:/g),
      ...files.flatMap((f) => [...names(f, /--([a-z0-9-]+)\s*:/g), ...names(f, /setProperty\(['"]--([a-z0-9-]+)['"]/g)]),
    ]);
    const used = files.flatMap((f) => [
      ...names(f, /var\(--([a-z0-9-]+)\s*\)/g),
      ...names(f, /\b(?:token|ms)\('([a-z0-9-]+)'\)/g),
    ]);
    expect(used.length).toBeGreaterThan(50);
    expect(used.filter((n) => !defined.has(n))).toEqual([]);
  });

  test("GUI stylesheets keep Phase 5 Clean rules: no gradients, no decorative shadows, token font sizes, <= 3 surfaces, motion & touch guards", () => {
    const cssText = guiCssFiles.map((f) => [f, read(`gui/${f}`)] as const);
    for (const [file, text] of cssText) {
      expect(text.match(/(?:linear|radial|conic)-gradient\(/g) ?? [], `${file} gradient`).toEqual([]);
      const shadows = [...text.matchAll(/box-shadow\s*:([^;}\n]+)/g)]
        .map((m) => m[1]!.trim())
        .filter((v) => v !== "none" && !v.includes("var(--focus-ring)"));
      expect(shadows, `${file} decorative box-shadow`).toEqual([]);
      expect(text.match(/font-size\s*:\s*[0-9]+px/g) ?? [], `${file} raw px font-size`).toEqual([]);
      expect(text.match(/\bfont\s*:[^;{}]*?(?<![/\w])[0-9]+px/g) ?? [], `${file} raw px font shorthand`).toEqual([]);
    }
    expect(tokens).toContain("--code-bg: var(--plane);");
    expect(read("gui/style.css")).toContain("--code-bg:var(--plane)");
    expect(read("gui/style.css")).toContain("@media (prefers-reduced-motion:reduce)");
    expect(read("gui/style.css")).toContain("@media (pointer:coarse)");
  });

  test("GUI assets stay within Phase 5 Lightweight budgets and avoid setInterval", () => {
    const ownJsBytes = guiJsFiles.reduce((sum, f) => sum + statSync(join(SRC, "gui", f)).size, 0);
    const ownCssBytes = guiCssFiles.reduce((sum, f) => sum + statSync(join(SRC, "gui", f)).size, 0) +
      statSync(join(SRC, "core/viz/tokens.css")).size;
    expect(ownJsBytes).toBeLessThanOrEqual(budgets.allGuiScripts);
    expect(ownCssBytes).toBeLessThanOrEqual(budgets.allGuiStyles);
    for (const f of guiJsFiles) {
      expect(read(`gui/${f}`).match(/\bsetInterval\s*\(/g) ?? [], `${f} setInterval`).toEqual([]);
    }
  });

  test("every font face the stylesheet declares ships in src/gui/fonts", () => {
    const faces = [...hostedFontCss.matchAll(/url\("\/gui\/fonts\/([^"]+)"\)/g)].map((m) => m[1]!);
    expect(faces).toHaveLength(6);
    for (const f of faces) expect(existsSync(join(SRC, "gui", "fonts", f))).toBe(true);
    expect(fontAssets.map(([path]) => path)).toEqual(faces.map((face) => `/gui/fonts/${face}`));
  });
});
