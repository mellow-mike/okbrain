#!/usr/bin/env bun
/* Measures okbrain interface budgets from CONTEXT.md
   against the compiled bin/okb serving a copy of bundles/example in Chromium. */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";

import { interfaceBudgets as budgets } from "./interface-budgets.ts";

const ROOT = resolve(import.meta.dir, "..");
const BIN = join(ROOT, "bin", process.platform === "win32" ? "okb.exe" : "okb");
const EXAMPLE_BUNDLE = join(ROOT, "bundles", "example");

function parseArgs(argv: string[]) {
  let screenshotsDir: string | null = null;
  let jsonOutput = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--screenshots" && argv[i + 1]) screenshotsDir = resolve(argv[++i]!);
    else if (argv[i] === "--json") jsonOutput = true;
  }
  return { screenshotsDir, jsonOutput };
}

function findChromium(): string | undefined {
  if (process.env.OKB_SMOKE_CHROMIUM && existsSync(process.env.OKB_SMOKE_CHROMIUM)) {
    return process.env.OKB_SMOKE_CHROMIUM;
  }
  const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (process.platform === "darwin" && existsSync(macChrome)) return macChrome;
  return undefined;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function measureStaticAssets() {
  const guiDir = join(ROOT, "src", "gui");
  const vizDir = join(ROOT, "src", "core", "viz");
  const guiFiles = readdirSync(guiDir);
  let ownJsBytes = 0;
  let ownCssBytes = 0;
  let setIntervalCount = 0;
  let cssGradients = 0;
  let cssShadows = 0;
  for (const name of guiFiles) {
    if (name.startsWith(".")) continue;
    const full = join(guiDir, name);
    if (!statSync(full).isFile()) continue;
    if (name.endsWith(".js")) {
      ownJsBytes += statSync(full).size;
      const text = readFileSync(full, "utf8");
      const matches = text.match(/\bsetInterval\s*\(/g);
      if (matches) setIntervalCount += matches.length;
    } else if (name.endsWith(".css")) {
      ownCssBytes += statSync(full).size;
      const css = readFileSync(full, "utf8");
      cssGradients += (css.match(/gradient\(/g) || []).length;
      cssShadows += (css.match(/box-shadow\s*:/g) || []).length;
    }
  }
  const tokensCss = join(vizDir, "tokens.css");
  if (existsSync(tokensCss)) ownCssBytes += statSync(tokensCss).size;

  const vizHelpers = ["okb.js", "render.js", "safe-markdown.js", "graph-view.js"];
  let sharedVizBytes = 0;
  for (const name of vizHelpers) {
    const full = join(vizDir, name);
    if (existsSync(full)) sharedVizBytes += statSync(full).size;
  }
  return { ownJsBytes, ownCssBytes, sharedVizBytes, setIntervalCount, cssGradients, cssShadows };
}

async function startServer(bundle: string, xdgConfig: string, xdgData: string) {
  const startedAt = performance.now();
  const proc = Bun.spawn([BIN, "--bundle", bundle, "serve", "--desktop"], {
    env: {
      ...process.env,
      // Render the composer even on machines without a configured provider.
      // This benchmark simulates the stream and sends no model requests.
      OPENAI_API_KEY: "offline-interface-fixture",
      XDG_CONFIG_HOME: xdgConfig,
      XDG_DATA_HOME: xdgData,
      APPDATA: xdgConfig,
      LOCALAPPDATA: xdgData,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let url = "";
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const nl = buffer.indexOf("\n");
    if (nl >= 0) {
      url = buffer.slice(0, nl).trim();
      break;
    }
  }
  reader.releaseLock();
  const readyMs = Math.round(performance.now() - startedAt);
  if (!url.startsWith("http://127.0.0.1:")) {
    proc.kill();
    const errText = await new Response(proc.stderr).text();
    throw new Error(`Compiled okb serve failed to report address: ${errText || buffer}`);
  }
  return { proc, url, readyMs };
}

async function measureColdLoad(browser: Browser, url: string, cpuRate = 1) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const origin = new URL(url).origin;
  let scriptBytes = 0;
  let scriptCount = 0;
  let cssBytes = 0;
  let fontBytes = 0;
  const fonts = new Set<string>();
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];
  const externalRequests: string[] = [];

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("request", (req) => {
    if (new URL(req.url()).origin !== origin) externalRequests.push(req.url());
  });
  page.on("response", async (res) => {
    const status = res.status();
    if (status >= 500) serverErrors.push(`${status} ${res.url()}`);
    const pathname = new URL(res.url()).pathname;
    try {
      const body = await res.body();
      if (pathname.startsWith("/gui/") && pathname.endsWith(".js")) {
        scriptBytes += body.byteLength;
        scriptCount += 1;
      } else if (pathname.startsWith("/gui/") && pathname.endsWith(".css")) {
        cssBytes += body.byteLength;
      } else if (pathname.startsWith("/gui/fonts/") && pathname.endsWith(".woff2")) {
        fontBytes += body.byteLength;
        fonts.add(pathname.split("/").pop()!);
      }
    } catch { /* ignore body read error on closed context */ }
  });

  if (cpuRate > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  }

  await page.addInitScript(() => {
    (window as unknown as { __longTasks: number[] }).__longTasks = [];
    if (typeof PerformanceObserver === "function") {
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            (window as unknown as { __longTasks: number[] }).__longTasks.push(entry.duration);
          }
        });
        obs.observe({ entryTypes: ["longtask"] });
      } catch { /* unsupported */ }
    }
  });

  const t0 = performance.now();
  await page.goto(url + "#home", { waitUntil: "domcontentloaded" });
  const dclMs = Math.round(performance.now() - t0);
  await page.locator("#view h2, #view .card, #view #h-cap-text").first().waitFor({ timeout: 10000 });
  await page.evaluate(() => document.fonts.ready);
  const ttiMs = Math.round(performance.now() - t0);
  const longTasks = await page.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks || []);
  const maxLongTaskMs = longTasks.length ? Math.round(Math.max(...longTasks)) : 0;

  await context.close();
  return {
    scriptBytes,
    scriptCount,
    cssBytes,
    fontBytes,
    fonts: [...fonts].sort(),
    dclMs,
    ttiMs,
    maxLongTaskMs,
    pageErrors,
    serverErrors,
    externalRequests,
  };
}

async function auditScreen(page: Page, width: number) {
  return page.evaluate((vw) => {
    const overflow = document.documentElement.scrollWidth > vw;
    const isVisible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const controls = Array.from(document.querySelectorAll(
      'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="combobox"], [role="option"], [role="tab"]',
    )).filter(isVisible);

    const unnamed: string[] = [];
    let smallTargets = 0;
    const smallDetails: string[] = [];
    let primaryButtons = 0;

    for (const el of controls) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 24 || rect.height < 24) {
        // Inline prose text links inside paragraphs/lists/tables are exempt from 24x24 button sizing per WCAG 2.5.8 inline exception.
        const isInlineTextLink = el.tagName === "A" && !el.classList.contains("link-button") && !el.classList.contains("tag-link") &&
          Boolean(el.closest("p, li, dd, td, .md, .notice, .k-composer-status, .k-note-status, .settings-related, #nav-status"));
        if (!isInlineTextLink) {
          smallTargets += 1;
          smallDetails.push(`${el.tagName.toLowerCase()}#${el.id}.${el.className}(${Math.round(rect.width)}x${Math.round(rect.height)})`);
        }
      }
      if (el.classList.contains("primary")) primaryButtons += 1;

      const htmlEl = el as HTMLElement;
      const ariaLabel = htmlEl.getAttribute("aria-label")?.trim();
      const ariaLabelledBy = htmlEl.getAttribute("aria-labelledby");
      let labelledByText = "";
      if (ariaLabelledBy) {
        labelledByText = ariaLabelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() || "")
          .join(" ")
          .trim();
      }
      const title = htmlEl.getAttribute("title")?.trim();
      let labelText = "";
      if ("labels" in htmlEl && (htmlEl as HTMLInputElement).labels?.length) {
        labelText = Array.from((htmlEl as HTMLInputElement).labels || [])
          .map((l) => l.textContent?.trim() || "")
          .join(" ")
          .trim();
      }
      const text = (htmlEl.textContent || "").trim();
      const value = (htmlEl as HTMLInputElement).value?.trim();
      const placeholder = htmlEl.getAttribute("placeholder")?.trim();
      const name = ariaLabel || labelledByText || labelText || text || title ||
        ((htmlEl.tagName === "INPUT" && (htmlEl as HTMLInputElement).type === "submit") ? value : "") || "";
      if (!name) {
        unnamed.push(`${htmlEl.tagName.toLowerCase()}#${htmlEl.id || ""}.${htmlEl.className || ""}` + (placeholder ? `[placeholder=${placeholder}]` : ""));
      }
    }
    return {
      overflow,
      scrollWidth: document.documentElement.scrollWidth,
      unnamed,
      smallTargets,
      smallDetails,
      primaryButtons,
      domNodes: document.querySelectorAll("*").length,
      buttonsTotal: document.querySelectorAll("button").length,
      buttonsVisible: Array.from(document.querySelectorAll("button")).filter(isVisible).length,
      inputsTotal: document.querySelectorAll("input, textarea, select").length,
      inputsVisible: Array.from(document.querySelectorAll("input, textarea, select")).filter(isVisible).length,
      detailsCount: document.querySelectorAll("details").length,
      headingsVisible: Array.from(document.querySelectorAll("h1, h2, h3, h4, summary")).filter(isVisible).length,
    };
  }, width);
}

async function main() {
  const { screenshotsDir, jsonOutput } = parseArgs(process.argv.slice(2));
  if (!existsSync(BIN)) {
    console.error(`Compiled binary not found at ${BIN}. Run \`bun run build\` first.`);
    process.exit(1);
  }
  if (screenshotsDir) mkdirSync(screenshotsDir, { recursive: true });

  const staticStats = measureStaticAssets();
  const tempRoot = mkdtempSync(join(tmpdir(), "okb-measure-"));
  const bundle = join(tempRoot, "example");
  const xdgConfig = join(tempRoot, "config");
  const xdgData = join(tempRoot, "data");
  cpSync(EXAMPLE_BUNDLE, bundle, { recursive: true });
  mkdirSync(xdgConfig, { recursive: true });
  mkdirSync(xdgData, { recursive: true });

  const srv = await startServer(bundle, xdgConfig, xdgData);
  let browser: Browser | undefined;

  try {
    browser = await chromium.launch({ executablePath: findChromium() });

    // 7 cold loads of Knowledge Home
    const coldRuns = [];
    for (let i = 0; i < 7; i++) coldRuns.push(await measureColdLoad(browser, srv.url, 1));
    // 3 cold loads at 4x CPU slowdown
    const slowRuns = [];
    for (let i = 0; i < 3; i++) slowRuns.push(await measureColdLoad(browser, srv.url, 4));

    const allPageErrors: string[] = [];
    const allServerErrors: string[] = [];
    const allExternal: string[] = [];
    for (const run of [...coldRuns, ...slowRuns]) {
      allPageErrors.push(...run.pageErrors);
      allServerErrors.push(...run.serverErrors);
      allExternal.push(...run.externalRequests);
    }

    // Route transitions, idle check, keyboard pass, and multi-width / multi-theme sweep
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const origin = new URL(srv.url).origin;
    page.on("pageerror", (err) => allPageErrors.push(err.message));
    page.on("request", (req) => {
      if (new URL(req.url()).origin !== origin) allExternal.push(req.url());
    });
    page.on("response", (res) => {
      if (res.status() >= 500) allServerErrors.push(`${res.status()} ${res.url()}`);
    });

    await page.addInitScript(() => {
      (window as unknown as { __idleLongTasks: number }).__idleLongTasks = 0;
      if (typeof PerformanceObserver === "function") {
        try {
          new PerformanceObserver((list) => {
            (window as unknown as { __idleLongTasks: number }).__idleLongTasks += list.getEntries().length;
          }).observe({ entryTypes: ["longtask"] });
        } catch { /* unsupported */ }
      }
    });

    await page.goto(srv.url + "#home", { waitUntil: "domcontentloaded" });
    await page.locator("#view h2, #view .card, #view #h-cap-text").first().waitFor();

    // Measure route changes inside workspace (1440px) + verify input is never swallowed
    const routeLatencies: number[] = [];
    const navHops = ["#browse", "#add", "#home", "#browse", "#home"];
    for (const target of navHops) {
      const start = performance.now();
      await page.evaluate((hash) => { location.hash = hash; }, target);
      await page.waitForFunction((expected) => location.hash === expected, target);
      await page.locator("#view h2").first().waitFor();
      routeLatencies.push(Math.round(performance.now() - start));
    }

    // Idle check (3s after settle)
    let idleRequests = 0;
    const countReq = () => { idleRequests += 1; };
    await page.waitForTimeout(300);
    await page.evaluate(() => { (window as unknown as { __idleLongTasks: number }).__idleLongTasks = 0; });
    page.on("request", countReq);
    await page.waitForTimeout(3000);
    page.off("request", countReq);
    const idleLongTasks = await page.evaluate(() => (window as unknown as { __idleLongTasks: number }).__idleLongTasks);

    // Keyboard-only pass: palette (Ctrl/Meta+K), shortcuts (Ctrl/Meta+/), Escape precedence, / search
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.press(`${mod}+k`);
    await page.locator("#shell-palette:not([hidden])").waitFor();
    await page.keyboard.type("setup");
    await page.keyboard.press("Escape");
    await page.locator("#shell-palette[hidden]").waitFor({ state: "attached" });

    await page.keyboard.press(`${mod}+/`);
    await page.locator("#right-pane:not([hidden])").waitFor();
    const shortcutsVisible = await page.locator("#shell-pane-title").textContent();
    await page.keyboard.press("Escape");
    await page.locator("#right-pane[hidden]").waitFor({ state: "attached" });

    await page.keyboard.press("/");
    await page.locator("#b-q").waitFor({ timeout: 5000 });
    const searchFocused = await page.evaluate(() => document.activeElement?.id === "b-q");
    await page.keyboard.press("Escape");
    await page.evaluate(() => { location.hash = "#home"; });
    await page.locator("#view h2").first().waitFor();

    // Multi-width, multi-theme audit + optional screenshots
    const screens: Array<{ name: string; hash: string; action?: () => Promise<void>; cleanup?: () => Promise<void> }> = [
      { name: "home", hash: "#home" },
      { name: "browse", hash: "#browse" },
      { name: "note", hash: "#concept/notes%2Fzettelkasten" },
      {
        name: "note-pane",
        hash: "#concept/notes%2Fzettelkasten",
        action: async () => {
          const btn = page.locator("#c-pane-btn");
          if (await btn.count()) {
            await btn.click();
            await page.locator("#right-pane:not([hidden])").waitFor();
          }
        },
        cleanup: async () => {
          await page.evaluate(() => { window.okbShell?.pane?.close?.(); });
          await page.locator("#right-pane[hidden]").waitFor({ state: "attached" });
        },
      },
      { name: "edit", hash: "#edit" },
      { name: "graph", hash: "#graph" },
      { name: "map", hash: "#map" },
      { name: "search", hash: "#search" },
      { name: "ask", hash: "#ask" },
      { name: "ask-plan", hash: "#ask-plan" },
      { name: "add", hash: "#add" },
      { name: "sources", hash: "#sources" },
      { name: "review", hash: "#review" },
      { name: "inbox", hash: "#inbox" },
      { name: "claims", hash: "#claims" },
      { name: "stats", hash: "#stats" },
      { name: "accounts", hash: "#accounts" },
      { name: "settings-overview", hash: "#settings/overview" },
      { name: "settings-brains", hash: "#settings/brains" },
      { name: "settings-ai", hash: "#settings/ai" },
      { name: "settings-sync", hash: "#settings/sync" },
      { name: "settings-search", hash: "#settings/search" },
      { name: "settings-maintenance", hash: "#settings/maintenance" },
      { name: "settings-exports", hash: "#settings/exports" },
      { name: "settings-connections", hash: "#settings/connections" },
      { name: "settings-privacy", hash: "#settings/privacy" },
      { name: "settings-advanced", hash: "#settings/advanced" },
      { name: "setup", hash: "#setup" },
      { name: "coding", hash: "#coding" },
      {
        name: "palette",
        hash: "#home",
        action: async () => {
          await page.keyboard.press(`${mod}+k`);
          await page.locator("#shell-palette:not([hidden])").waitFor();
        },
        cleanup: async () => {
          await page.keyboard.press("Escape");
          await page.locator("#shell-palette[hidden]").waitFor({ state: "attached" });
        },
      },
      {
        name: "shortcuts",
        hash: "#home",
        action: async () => {
          await page.keyboard.press(`${mod}+/`);
          await page.locator("#right-pane:not([hidden])").waitFor();
        },
        cleanup: async () => {
          await page.keyboard.press("Escape");
          await page.locator("#right-pane[hidden]").waitFor({ state: "attached" });
        },
      },
    ];

    const widths = [1440, 900, 375];
    const themes = ["dark", "light"] as const;
    const sweepFailures: string[] = [];
    let maxSmallTargets = 0;
    let totalUnnamed = 0;
    let totalOverflows = 0;
    let maxPrimaryButtons = 0;

    for (const theme of themes) {
      await page.evaluate((t) => {
        document.documentElement.setAttribute("data-theme", t);
        try { localStorage.setItem("okb-gui-theme", t); } catch {}
      }, theme);
      for (const width of widths) {
        const height = width === 375 ? 700 : width === 900 ? 760 : 900;
        await page.setViewportSize({ width, height });
        for (const screen of screens) {
          await page.evaluate((hash) => { location.hash = hash; }, screen.hash);
          await page.waitForTimeout(160);
          if (screen.action) await screen.action();
          await page.waitForTimeout(80);
          const audit = await auditScreen(page, width);
          if (audit.overflow) {
            totalOverflows += 1;
            sweepFailures.push(`overflow on ${screen.name} (${theme} ${width}px): scrollWidth=${audit.scrollWidth}`);
          }
          if (audit.unnamed.length) {
            totalUnnamed += audit.unnamed.length;
            sweepFailures.push(`unnamed controls on ${screen.name} (${theme} ${width}px): ${audit.unnamed.join(", ")}`);
          }
          if (audit.smallTargets > maxSmallTargets) maxSmallTargets = audit.smallTargets;
          if (audit.smallTargets > 0) sweepFailures.push(`small target on ${screen.name} (${theme} ${width}px): ${audit.smallDetails.join(", ")}`);
          if (audit.primaryButtons > maxPrimaryButtons) maxPrimaryButtons = audit.primaryButtons;
          if (audit.primaryButtons > 1) {
            sweepFailures.push(`${screen.name} (${theme} ${width}px) has ${audit.primaryButtons} visible primary buttons (target <= 1)`);
          }
          if (screenshotsDir && ["home", "browse", "note", "note-pane", "ask", "add", "sources", "setup", "coding", "coding-project", "palette", "shortcuts", "settings-overview", "settings-connections"].includes(screen.name)) {
            await page.screenshot({ path: join(screenshotsDir, `${screen.name}-${theme}-${width}.png`) });
          }
          if (screen.cleanup) await screen.cleanup();
        }
      }
    }

    // Phase 3: register a temporary local Git repo as a Work project and audit Work with one project
    const demoRepo = join(tempRoot, "demo-work-repo");
    mkdirSync(join(demoRepo, "src"), { recursive: true });
    Bun.spawnSync(["git", "init", "-b", "main"], { cwd: demoRepo });
    Bun.spawnSync(["git", "config", "user.name", "Measure"], { cwd: demoRepo });
    Bun.spawnSync(["git", "config", "user.email", "measure@example.com"], { cwd: demoRepo });
    await Bun.write(join(demoRepo, "src", "date.ts"), "export function parseDate(s: string) { return new Date(s); }\n");
    Bun.spawnSync(["git", "add", "."], { cwd: demoRepo });
    Bun.spawnSync(["git", "commit", "-m", "Initial commit"], { cwd: demoRepo });

    const workProjectMetrics: Record<number, { renderMs: number; domNodes: number; buttonsTotal: number; buttonsVisible: number; inputsTotal: number; inputsVisible: number; detailsCount: number; primaryButtons: number; headingsVisible: number }> = {};
    const projectCreated = await page.evaluate(async (workspace) => {
      const token = (window as unknown as { OKB_TOKEN?: string }).OKB_TOKEN || "";
      const res = await fetch("/api/coding/projects", {
        method: "POST",
        headers: { "content-type": "application/json", "x-okb-token": token },
        body: JSON.stringify({ workspace }),
      });
      return res.ok;
    }, demoRepo);
    if (!projectCreated) sweepFailures.push("failed to register temporary Work project via default POST /api/coding/projects");

    // Work keyboard pass: / focuses #work-session-filter
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { location.hash = "#coding"; });
    await page.locator(".work-centered-title").waitFor();
    await page.keyboard.press("/");
    const workFilterFocused = await page.evaluate(() => document.activeElement?.id === "work-session-filter");
    if (!workFilterFocused) sweepFailures.push("pressing / in Work did not focus #work-session-filter");
    await page.keyboard.press("Escape");
    await page.locator("#work-composer-input").focus();
    await page.keyboard.press(`${mod}+Shift+D`);
    const workChangesOpened = await page.locator("#right-pane:not([hidden])").isVisible();
    if (!workChangesOpened) sweepFailures.push("Cmd/Ctrl+Shift+D in Work did not open Changes right pane");
    await page.keyboard.press(`${mod}+Shift+D`);
    await page.locator("#right-pane[hidden]").waitFor({ state: "attached" });
    await page.keyboard.press("Control+`");
    const workCommandsOpened = await page.locator("#right-pane:not([hidden])").isVisible();
    if (!workCommandsOpened) sweepFailures.push("Ctrl+` in Work did not open Commands right pane");
    await page.keyboard.press("Control+`");
    await page.locator("#right-pane[hidden]").waitFor({ state: "attached" });
    await page.keyboard.press(`${mod}+p`);
    const workFileFilterOk = await page.evaluate(() => (document.getElementById("work-composer-input") as HTMLTextAreaElement | null)?.value.includes("@"));
    if (!workFileFilterOk) sweepFailures.push("Cmd/Ctrl+P in Work did not insert @ file filter");
    await page.evaluate(() => {
      const ta = document.getElementById("work-composer-input") as HTMLTextAreaElement | null;
      if (ta) { ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); }
    });

    // 375px narrow keyboard pass (drawer focus trap + full-screen sheet Esc restore)
    await page.setViewportSize({ width: 375, height: 700 });
    await page.evaluate(() => { location.hash = "#home"; });
    await page.locator("#shell-drawer-toggle").waitFor();
    await page.locator("#shell-drawer-toggle").click();
    await page.locator("body.drawer-open").waitFor();
    await page.keyboard.press("Shift+Tab");
    const drawerTrapped = await page.evaluate(() => Boolean(document.getElementById("nav")?.contains(document.activeElement)));
    if (!drawerTrapped) sweepFailures.push("375px drawer did not trap Shift+Tab focus inside #nav");
    await page.keyboard.press("Escape");
    const drawerRestored = await page.evaluate(() => document.activeElement?.id === "shell-drawer-toggle");
    if (!drawerRestored) sweepFailures.push("375px drawer Escape did not restore focus to #shell-drawer-toggle");

    // Reduced-motion pass: no route animation and no theme flood class
    await page.emulateMedia({ reducedMotion: "reduce" });
    const reducedOk = await page.evaluate(async () => {
      const okb = (window as unknown as { Okb?: { reduced: () => boolean; theme: { toggle: (el?: Element | null) => Promise<void>; get: () => string } } }).Okb;
      if (!okb || !okb.reduced()) return { ok: false, reason: "Okb.reduced() returned false" };
      const before = okb.theme.get();
      const btn = document.getElementById("theme");
      await okb.theme.toggle(btn);
      const flooding = document.documentElement.classList.contains("flooding");
      const after = okb.theme.get();
      await okb.theme.toggle(btn);
      location.hash = "#browse";
      await new Promise((r) => setTimeout(r, 60));
      const entering = document.getElementById("view")?.classList.contains("route-entering") || false;
      return { ok: before !== after && !flooding && !entering, reason: `before=${before} after=${after} flooding=${flooding} entering=${entering}` };
    });
    if (!reducedOk.ok) sweepFailures.push(`reduced-motion check failed: ${reducedOk.reason}`);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1440, height: 900 });

    // Work idle check (3s after settle -> 0 requests, 0 long tasks)
    let workIdleRequests = 0;
    const countWorkReq = () => { workIdleRequests += 1; };
    await page.waitForTimeout(300);
    await page.evaluate(() => { (window as unknown as { __idleLongTasks: number }).__idleLongTasks = 0; });
    page.on("request", countWorkReq);
    await page.waitForTimeout(3000);
    page.off("request", countWorkReq);
    const workIdleLongTasks = await page.evaluate(() => (window as unknown as { __idleLongTasks: number }).__idleLongTasks);
    if (workIdleRequests > 0) sweepFailures.push(`Work had ${workIdleRequests} requests while idle`);
    if (workIdleLongTasks > 0) sweepFailures.push(`Work had ${workIdleLongTasks} long tasks while idle`);

    // 500-step faux streaming + typing + scripted scroll benchmark
    const streamPerf = {
      stepsRendered: 0,
      typingIntact: false,
      maxStreamLongTaskMs: 0,
      maxScrollFrameMs: 0,
      scrollLongTasks: 0,
    };
    {
      const projId = await page.evaluate(async () => {
        const token = (window as unknown as { OKB_TOKEN?: string }).OKB_TOKEN || "";
        const r = await fetch("/api/coding/projects", { headers: { "x-okb-token": token } });
        const j = await r.json() as { result?: Array<{ id: string }> };
        return j.result?.[0]?.id || "";
      });
      await page.evaluate((ws) => {
        const origFetch = window.fetch.bind(window);
        (window as unknown as { __origFetch?: typeof window.fetch }).__origFetch = origFetch;
        const enc = new TextEncoder();
        const summary = {
          session: "perf-500",
          workspace: ws,
          title: "500-step stream benchmark",
          branch: "okb/perf-500",
          status: "working",
          mode: "agent",
          provider: "openai",
          model: "gpt-4o-mini",
          thinking: "medium",
          checks: [],
        };
        window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
          if (url.includes("/api/coding/agent/sessions")) {
            return Promise.resolve(new Response(JSON.stringify({ result: [summary] }), { status: 200, headers: { "content-type": "application/json" } }));
          }
          if (url.includes("/api/coding/agent/changes") && url.includes("perf-500")) {
            return Promise.resolve(new Response(JSON.stringify({ result: { files: [], insertions: 0, deletions: 0, diff: "" } }), { status: 200, headers: { "content-type": "application/json" } }));
          }
          if (url.includes("/api/coding/agent/events") && url.includes("perf-500")) {
            let timer: ReturnType<typeof setInterval> | null = null;
            const stream = new ReadableStream({
              start(controller) {
                const send = (ev: string, data: unknown) => {
                  controller.enqueue(enc.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`));
                };
                send("snapshot", {
                  session: summary,
                  entries: [{ id: "u0", model: [{ role: "user", content: "Inspect 500 steps." }] }],
                  tools: [],
                  approvals: [],
                  plan: null,
                  checks: [],
                  inbox: [],
                  usage: { input: 1200, output: 400, cacheRead: 0, totalTokens: 1600 },
                  generation: null,
                  compactions: [],
                });
                let step = 0;
                timer = setInterval(() => {
                  const batch: unknown[] = [];
                  for (let k = 0; k < 10 && step < 500; k += 1, step += 1) {
                    const cid = `call-${step}`;
                    batch.push({
                      type: "entry_appended",
                      entry: {
                        id: `a-${step}`,
                        model: [{ role: "assistant", content: [{ type: "toolCall", id: cid, name: "read", arguments: { path: `src/file-${step}.ts` } }] }],
                      },
                    });
                    batch.push({
                      type: "entry_appended",
                      entry: {
                        id: `r-${step}`,
                        model: [{ role: "toolResult", toolCallId: cid, content: [{ type: "text", text: `line 1 of file-${step}.ts` }], isError: false }],
                      },
                    });
                  }
                  send("events", batch);
                  if (step >= 500) {
                    if (timer) clearInterval(timer);
                    send("session", { ...summary, status: "done" });
                  }
                }, 12);
              },
              cancel() {
                if (timer) clearInterval(timer);
              },
            });
            return Promise.resolve(new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
          }
          return origFetch(input, init);
        };
      }, demoRepo);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate((id) => { location.hash = `#coding/${id}?agent=perf-500`; }, projId);
      await page.locator("#work-composer-input").waitFor();
      await page.getByRole("button", { name: "Detailed", exact: true }).click();
      await page.evaluate(() => {
        (window as unknown as { __streamMaxLt?: number; __streamObs?: PerformanceObserver }).__streamMaxLt = 0;
        const obs = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (e.duration > ((window as unknown as { __streamMaxLt: number }).__streamMaxLt || 0)) {
              (window as unknown as { __streamMaxLt: number }).__streamMaxLt = Math.round(e.duration);
            }
          }
        });
        obs.observe({ type: "longtask", buffered: false });
        (window as unknown as { __streamObs?: PerformanceObserver }).__streamObs = obs;
      });
      const sampleText = "Steer the 500-step run cleanly";
      await page.locator("#work-composer-input").focus();
      await page.keyboard.type(sampleText, { delay: 15 });
      await page.waitForFunction(() => document.querySelectorAll(".work-activity-row").length >= 500, { timeout: 10000 });
      const streamCheck = await page.evaluate((expected) => {
        const ta = document.getElementById("work-composer-input") as HTMLTextAreaElement | null;
        const maxLt = (window as unknown as { __streamMaxLt?: number }).__streamMaxLt || 0;
        (window as unknown as { __streamObs?: PerformanceObserver }).__streamObs?.disconnect();
        return {
          stepsRendered: document.querySelectorAll(".work-activity-row").length,
          typingIntact: Boolean(ta && ta.value === expected && document.activeElement === ta),
          maxStreamLongTaskMs: maxLt,
        };
      }, sampleText);
      streamPerf.stepsRendered = streamCheck.stepsRendered;
      streamPerf.typingIntact = streamCheck.typingIntact;
      streamPerf.maxStreamLongTaskMs = streamCheck.maxStreamLongTaskMs;

      // Scripted 500-step thread scroll measurement
      const scrollCheck = await page.evaluate(async () => {
        const sc = document.getElementById("work-thread-scroll");
        if (!sc) return { maxFrameMs: 999, longTasks: 1 };
        let longTasks = 0;
        const obs = new PerformanceObserver((list) => { longTasks += list.getEntries().length; });
        obs.observe({ type: "longtask", buffered: false });
        sc.scrollTop = 0;
        await new Promise((r) => requestAnimationFrame(r));
        const maxTop = Math.max(1, sc.scrollHeight - sc.clientHeight);
        let maxFrameMs = 0;
        let prev = performance.now();
        for (let i = 1; i <= 20; i += 1) {
          sc.scrollTop = Math.round((maxTop * i) / 20);
          await new Promise((r) => requestAnimationFrame(r));
          const now = performance.now();
          const dt = now - prev;
          if (dt > maxFrameMs) maxFrameMs = dt;
          prev = now;
        }
        obs.disconnect();
        return { maxFrameMs: Math.round(maxFrameMs), longTasks };
      });
      streamPerf.maxScrollFrameMs = scrollCheck.maxFrameMs;
      streamPerf.scrollLongTasks = scrollCheck.longTasks;
      await page.evaluate(() => {
        const orig = (window as unknown as { __origFetch?: typeof window.fetch }).__origFetch;
        if (orig) window.fetch = orig;
        const ta = document.getElementById("work-composer-input") as HTMLTextAreaElement | null;
        if (ta) { ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); }
      });
      if (!streamPerf.typingIntact) sweepFailures.push("typing into composer during 500-step stream lost focus or characters");
      if (streamPerf.maxStreamLongTaskMs > 50) sweepFailures.push(`500-step stream had long task ${streamPerf.maxStreamLongTaskMs} ms (> 50 ms)`);
      if (streamPerf.maxScrollFrameMs > 50 || streamPerf.scrollLongTasks > 0) {
        sweepFailures.push(`500-step thread scroll had frame ${streamPerf.maxScrollFrameMs} ms / ${streamPerf.scrollLongTasks} long tasks`);
      }
    }

    for (const theme of themes) {
      await page.evaluate((t) => {
        document.documentElement.setAttribute("data-theme", t);
        try { localStorage.setItem("okb-gui-theme", t); } catch {}
      }, theme);
      for (const width of widths) {
        const height = width === 375 ? 700 : width === 900 ? 760 : 900;
        await page.setViewportSize({ width, height });
        await page.evaluate(() => { location.hash = "#home"; });
        await page.waitForTimeout(100);
        const startRender = performance.now();
        await page.evaluate(() => { location.hash = "#coding"; });
        await page.locator(".work-centered-title").waitFor();
        const renderMs = Math.round(performance.now() - startRender);
        await page.waitForTimeout(80);
        const audit = await auditScreen(page, width);
        if (theme === "dark") {
          workProjectMetrics[width] = {
            renderMs,
            domNodes: audit.domNodes,
            buttonsTotal: audit.buttonsTotal,
            buttonsVisible: audit.buttonsVisible,
            inputsTotal: audit.inputsTotal,
            inputsVisible: audit.inputsVisible,
            detailsCount: audit.detailsCount,
            primaryButtons: audit.primaryButtons,
            headingsVisible: audit.headingsVisible,
          };
        }
        if (audit.overflow) {
          totalOverflows += 1;
          sweepFailures.push(`overflow on coding-project (${theme} ${width}px): scrollWidth=${audit.scrollWidth}`);
        }
        if (audit.unnamed.length) {
          totalUnnamed += audit.unnamed.length;
          sweepFailures.push(`unnamed controls on coding-project (${theme} ${width}px): ${audit.unnamed.join(", ")}`);
        }
        if (audit.primaryButtons > 1) {
          sweepFailures.push(`coding-project (${theme} ${width}px) has ${audit.primaryButtons} visible primary buttons (target <= 1)`);
        }
        if (audit.smallTargets > maxSmallTargets) maxSmallTargets = audit.smallTargets;
        if (audit.smallTargets > 0) sweepFailures.push(`small Work target on coding-project (${theme} ${width}px): ${audit.smallDetails.join(", ")}`);
        if (audit.primaryButtons > maxPrimaryButtons) maxPrimaryButtons = audit.primaryButtons;
        if (screenshotsDir) {
          await page.screenshot({ path: join(screenshotsDir, `coding-project-${theme}-${width}.png`) });
        }
      }
    }

    await context.close();

    const report = {
      static: {
        ownJsBytes: staticStats.ownJsBytes,
        ownJsTarget: budgets.allGuiScripts,
        ownCssBytes: staticStats.ownCssBytes,
        ownCssTarget: budgets.allGuiStyles,
        sharedVizBytes: staticStats.sharedVizBytes,
        setIntervalCount: staticStats.setIntervalCount,
        cssGradients: staticStats.cssGradients,
        cssShadows: staticStats.cssShadows,
      },
      load: {
        serverReadyMs: srv.readyMs,
        homeScriptBytes: median(coldRuns.map((r) => r.scriptBytes)),
        homeScriptRequests: median(coldRuns.map((r) => r.scriptCount)),
        homeScriptTarget: budgets.homeScripts,
        homeAssetBytes: median(coldRuns.map((r) => r.scriptBytes + r.cssBytes + r.fontBytes)),
        homeAssetTarget: budgets.homeScriptsStylesFonts,
        homeCssBytes: median(coldRuns.map((r) => r.cssBytes)),
        homeFontBytes: median(coldRuns.map((r) => r.fontBytes)),
        homeFonts: coldRuns[0]?.fonts ?? [],
        homeDclMs: median(coldRuns.map((r) => r.dclMs)),
        homeTtiMs: median(coldRuns.map((r) => r.ttiMs)),
        homeTti4xMs: median(slowRuns.map((r) => r.ttiMs)),
        homeMaxLongTaskMs: Math.max(...coldRuns.map((r) => r.maxLongTaskMs)),
        routeMedianMs: median(routeLatencies),
        routeMaxMs: Math.max(...routeLatencies),
        idleRequests,
        idleLongTasks,
      },
      workProject: workProjectMetrics,
      workStream500: streamPerf,
      checks: {
        keyboardShortcutsTitle: shortcutsVisible,
        slashFocusesSearch: searchFocused,
        pageErrors: allPageErrors,
        serverErrors: allServerErrors,
        externalRequests: allExternal,
        totalOverflows,
        totalUnnamed,
        maxSmallTargets,
        maxPrimaryButtons,
        reducedMotionOk: reducedOk.ok,
        sweepFailures,
      },
    };

    if (jsonOutput) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log("| Metric | Measured | Target |");
      console.log("| --- | ---: | ---: |");
      console.log(`| Script bytes before Home interactive | ${report.load.homeScriptBytes.toLocaleString()} B (${report.load.homeScriptRequests} req) | <= ${budgets.homeScripts.toLocaleString()} B |`);
      console.log(`| Home scripts, stylesheets and fonts | ${report.load.homeAssetBytes.toLocaleString()} B | <= ${budgets.homeScriptsStylesFonts.toLocaleString()} B |`);
      console.log(`| Own interface JS (src/gui/*.js) | ${report.static.ownJsBytes.toLocaleString()} B | <= ${budgets.allGuiScripts.toLocaleString()} B |`);
      console.log(`| Own interface CSS (src/gui/*.css + tokens.css) | ${report.static.ownCssBytes.toLocaleString()} B | <= ${budgets.allGuiStyles.toLocaleString()} B |`);
      console.log(`| Shared viz helpers | ${report.static.sharedVizBytes.toLocaleString()} B | Reported |`);
      console.log(`| CSS served to Home | ${report.load.homeCssBytes.toLocaleString()} B | Reported |`);
      console.log(`| Fonts downloaded on Home | ${report.load.homeFontBytes.toLocaleString()} B (${report.load.homeFonts.join(", ") || "none"}) | Drop Recursive fallback |`);
      console.log(`| Time to interactive, Home (median of 7) | ${report.load.homeTtiMs} ms (DCL ${report.load.homeDclMs} ms) | <= 500 ms |`);
      console.log(`| Time to interactive, 4x CPU slowdown | ${report.load.homeTti4xMs} ms | < 500 ms |`);
      console.log(`| Server ready after launch | ${report.load.serverReadyMs} ms | Reported |`);
      console.log(`| Longest main-thread task during load | ${report.load.homeMaxLongTaskMs} ms | <= 50 ms |`);
      console.log(`| Route change inside workspace (1440 px) | ${report.load.routeMedianMs} ms median (${report.load.routeMaxMs} ms max) | <= 150 ms |`);
      console.log(`| setInterval in src/gui | ${report.static.setIntervalCount} | 0 |`);
      console.log(`| Idle requests / long tasks | ${report.load.idleRequests} / ${report.load.idleLongTasks} | 0 / 0 |`);
      console.log(`| Horizontal overflows (1440/900/375, both themes) | ${report.checks.totalOverflows} | 0 |`);
      console.log(`| Controls without accessible name | ${report.checks.totalUnnamed} | 0 |`);
      console.log(`| Targets < 24 px (all 31 screens) | ${report.checks.maxSmallTargets} | 0 |`);
      console.log(`| Max visible primary buttons (all 31 screens) | ${report.checks.maxPrimaryButtons} | <= 1 |`);
      console.log(`| CSS gradients / decorative shadows | ${report.static.cssGradients} / ${report.static.cssShadows} | 0 / 0 |`);
      console.log(`| Reduced-motion pass | ${report.checks.reducedMotionOk ? "pass" : "FAIL"} | pass |`);
      console.log(`| 500-step Work stream typing / max long task | ${streamPerf.typingIntact ? "intact" : "DROPPED"} (${streamPerf.stepsRendered} rows) / ${streamPerf.maxStreamLongTaskMs} ms | intact / <= 50 ms |`);
      console.log(`| 500-step thread scroll max frame / long tasks | ${streamPerf.maxScrollFrameMs} ms / ${streamPerf.scrollLongTasks} | <= 50 ms / 0 |`);
      console.log(`| Page errors / 5xx / external requests | ${allPageErrors.length} / ${allServerErrors.length} / ${allExternal.length} | 0 / 0 / 0 |`);
      const wp1440 = workProjectMetrics[1440];
      if (wp1440) {
        console.log(`| Work (1 project, 1440 px) render / DOM | ${wp1440.renderMs} ms / ${wp1440.domNodes} nodes | < 98 ms / < 856 nodes |`);
        console.log(`| Work (1 project, 1440 px) buttons / inputs / details | ${wp1440.buttonsTotal} (${wp1440.buttonsVisible} vis) / ${wp1440.inputsTotal} (${wp1440.inputsVisible} vis) / ${wp1440.detailsCount} | << 73 / 83 / 23 |`);
        console.log(`| Work (1 project, 1440 px) visible primary buttons | ${wp1440.primaryButtons} | <= 1 |`);
      }
      if (sweepFailures.length) {
        console.error("\nSweep failures:");
        for (const f of sweepFailures) console.error(" - " + f);
      }
    }

    const failed =
      allPageErrors.length > 0 ||
      allServerErrors.length > 0 ||
      allExternal.length > 0 ||
      totalOverflows > 0 ||
      totalUnnamed > 0 ||
      maxSmallTargets > 0 ||
      maxPrimaryButtons > 1 ||
      staticStats.setIntervalCount > 0 ||
      staticStats.cssGradients > 0 ||
      staticStats.cssShadows > 0 ||
      staticStats.ownJsBytes > budgets.allGuiScripts ||
      staticStats.ownCssBytes > budgets.allGuiStyles ||
      report.load.homeScriptBytes > budgets.homeScripts ||
      report.load.homeAssetBytes > budgets.homeScriptsStylesFonts ||
      !searchFocused ||
      !reducedOk.ok ||
      sweepFailures.length > 0 ||
      shortcutsVisible !== "Keyboard shortcuts";

    if (failed) process.exit(1);
  } finally {
    await browser?.close();
    srv.proc.kill();
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

await main();
