// Measures the interface budgets in docs/plans/2026-12-04-interface.md
// (section 10) against the compiled bin/okb in headless Chromium, the same way
// the phase 0 baseline did, so every interface pull request reports the same
// figures. Build first, then run:
//
//   bun run build
//   bun run scripts/measure-interface.ts [--runs 7] [--idle 15000] [--json out.json]
//
// Set OKB_SMOKE_CHROMIUM to a Chromium binary when Playwright's own build is
// missing. The run uses a copy of bundles/example and temporary user data. It
// exits 1 when a budget is over, or on a page error, a 5xx response, or a
// request that leaves the local server.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";

const root = join(import.meta.dir, "..");
const binary = join(root, "bin", process.platform === "win32" ? "okb.exe" : "okb");
const option = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
};
const runs = Math.max(1, Number(option("--runs", "7")));
const idleMs = Math.max(0, Number(option("--idle", "15000")));
const jsonOut = option("--json", "");

if (!existsSync(binary)) {
  console.error(`No compiled binary at ${binary}. Run bun run build first.`);
  process.exit(2);
}

// ---- code size ------------------------------------------------------------------
const bytes = (dir: string, pattern: RegExp) =>
  readdirSync(dir).filter((name) => pattern.test(name)).reduce((sum, name) => sum + statSync(join(dir, name)).size, 0);
const gui = join(root, "src", "gui");
const viz = join(root, "src", "core", "viz");
const ownJs = bytes(gui, /\.js$/);
const ownCss = bytes(gui, /\.css$/) + statSync(join(viz, "tokens.css")).size;
const vizHelpers = ["okb.js", "render.js", "safe-markdown.js", "graph-view.js"].reduce((sum, name) => sum + statSync(join(viz, name)).size, 0);

// ---- the server -------------------------------------------------------------------
const work = await mkdtemp(join(tmpdir(), "okbrain-measure-"));
const bundle = join(work, "brain");
await cp(join(root, "bundles", "example"), bundle, { recursive: true });
const env = {
  ...process.env, HOME: join(work, "home"), USERPROFILE: join(work, "home"),
  XDG_CONFIG_HOME: join(work, "config"), XDG_DATA_HOME: join(work, "data"),
  APPDATA: join(work, "config"), LOCALAPPDATA: join(work, "data"),
};
async function okb(args: string[]) {
  const child = Bun.spawn([binary, ...args], { env, stdout: "pipe", stderr: "pipe" });
  if (await child.exited !== 0) throw new Error(`okb ${args.join(" ")} failed: ${await new Response(child.stderr).text()}`);
}
await okb(["index", "--bundle", bundle]);
const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
const port = probe.port;
probe.stop(true);
const base = `http://127.0.0.1:${port}/`;
const spawnedAt = performance.now();
const server = Bun.spawn([binary, "serve", "--port", String(port), "--bundle", bundle], { env, stdout: "ignore", stderr: "pipe" });
let serverReadyMs = 0;
for (let i = 0; i < 400 && !serverReadyMs; i++) {
  try {
    const token = (await Bun.file(join(work, "config", "okbrain", "serve-token")).text()).trim();
    const res = await fetch(base + "api/status", { headers: { "x-okb-token": token } });
    if (res.ok && (await res.json() as { bundle?: string }).bundle === bundle) serverReadyMs = performance.now() - spawnedAt;
  } catch { /* not up yet */ }
  if (!serverReadyMs) await Bun.sleep(25);
}
if (!serverReadyMs) {
  server.kill();
  throw new Error("okb serve did not start: " + await new Response(server.stderr).text());
}

// ---- the browser ------------------------------------------------------------------
const failures: string[] = [];
function attach(page: Page, label: string) {
  page.on("pageerror", (error) => failures.push(`${label}: page error ${error.message}`));
  page.on("response", (res) => { if (res.status() >= 500) failures.push(`${label}: HTTP ${res.status()} ${res.url()}`); });
  page.on("request", (req) => {
    if (!req.url().startsWith(base) && !req.url().startsWith("data:") && !req.url().startsWith("blob:"))
      failures.push(`${label}: request outside the local server ${req.url()}`);
  });
}
/** Long tasks, view transitions, and the moment Knowledge Home's heading renders. */
const instrument = () => {
  const w = window as unknown as { __lt: [number, number][]; __vt: number; __rendered: number };
  w.__lt = [];
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) w.__lt.push([e.startTime, e.duration]); })
      .observe({ type: "longtask", buffered: true });
  } catch { /* unsupported */ }
  w.__vt = 0;
  const start = document.startViewTransition?.bind(document);
  if (start) (document as unknown as { startViewTransition: unknown }).startViewTransition = (cb: () => void) => { w.__vt++; return start(cb); };
  w.__rendered = 0;
  const check = () => { if (!w.__rendered && document.querySelector("#view h2.display")) w.__rendered = performance.now(); };
  new MutationObserver(check).observe(document, { childList: true, subtree: true });
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : 0;
};
const settle = async (page: Page) => {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(300);
};

interface Load {
  tti: number; dcl: number; rendered: number; longestTask: number;
  scriptBytes: number; scriptRequests: number; cssBytes: number; fontBytes: number; documentBytes: number; scripts: string[];
}
async function coldLoad(browser: Browser, throttle: number): Promise<Load> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  attach(page, "load");
  if (throttle > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  }
  await page.goto(base + "#home");
  await page.waitForFunction(() => (window as unknown as { __rendered: number }).__rendered > 0, undefined, { timeout: 20000 });
  await page.waitForTimeout(1500);
  const load = await page.evaluate(() => {
    const w = window as unknown as { __lt: [number, number][]; __rendered: number };
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const resources = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).map((r) => ({
      path: new URL(r.name).pathname, end: r.responseEnd, bytes: r.decodedBodySize,
    }));
    const lastLongTask = Math.max(0, ...w.__lt.filter(([start]) => start < w.__rendered + 1000).map(([start, d]) => start + d));
    const tti = Math.max(w.__rendered, lastLongTask, nav.domContentLoadedEventEnd);
    const before = resources.filter((r) => r.end <= tti && r.path.endsWith(".js"));
    const sum = (pattern: RegExp) => resources.filter((r) => pattern.test(r.path)).reduce((n, r) => n + r.bytes, 0);
    return {
      tti, dcl: nav.domContentLoadedEventEnd, rendered: w.__rendered, longestTask: Math.max(0, ...w.__lt.map(([, d]) => d)),
      scriptBytes: before.reduce((n, r) => n + r.bytes, 0), scriptRequests: before.length,
      cssBytes: sum(/\.css$/), fontBytes: sum(/\.woff2?$/), documentBytes: nav.decodedBodySize, scripts: before.map((r) => r.path),
    };
  });
  await context.close();
  return load;
}

const browser = await chromium.launch({ executablePath: process.env.OKB_SMOKE_CHROMIUM || undefined });
const loads: Load[] = [];
for (let i = 0; i < runs; i++) loads.push(await coldLoad(browser, 1));
const throttled: Load[] = [];
for (let i = 0; i < runs; i++) throttled.push(await coldLoad(browser, 4));
const first = loads[0]!;

// ---- route changes inside Knowledge, and input during one ---------------------------
const routeChanges = await (async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  attach(page, "routes");
  await page.goto(base + "#home");
  await settle(page);
  const samples: number[] = [];
  const longest: number[] = [];
  for (const hash of ["browse", "ask", "search", "review", "inbox", "claims", "stats", "add", "home", "browse", "home"]) {
    const result = await page.evaluate(async (target) => {
      const w = window as unknown as { __lt: [number, number][] };
      const view = document.getElementById("view")!;
      const tasks = w.__lt.length;
      let changed = 0;
      const observer = new MutationObserver(() => { if (!changed) changed = performance.now(); });
      observer.observe(view, { childList: true, subtree: true, attributes: true });
      const start = performance.now();
      location.hash = target;
      while (!changed && performance.now() - start < 5000) await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      observer.disconnect();
      const shown = performance.now() - start;
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { shown, longest: Math.max(0, ...w.__lt.slice(tasks).map(([, d]) => d)) };
    }, hash);
    samples.push(result.shown);
    longest.push(result.longest);
    await settle(page);
  }
  // Click a link, then check 30 ms later that the search box still takes the pointer.
  const input = await page.evaluate(async () => {
    const box = document.getElementById("qs-in") as HTMLInputElement;
    (document.querySelector('#nav .links a[href="#browse"]') as HTMLAnchorElement).click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const r = box.getBoundingClientRect();
    return {
      searchTakesInput: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === box,
      viewTransitions: (window as unknown as { __vt: number }).__vt,
    };
  });
  await context.close();
  return { median: median(samples), max: Math.max(...samples), longestTask: Math.max(...longest), ...input };
})();

// ---- what each module loads on first use --------------------------------------------
const modules = await (async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  attach(page, "modules");
  await page.goto(base + "#home");
  await settle(page);
  const map = await page.evaluate(() => (window as unknown as { okbLoad: { modules: Record<string, string[]> } }).okbLoad.modules);
  await context.close();
  const out: Record<string, number> = {};
  for (const [name, files] of Object.entries(map)) {
    let total = 0;
    for (const file of files) total += (await (await fetch(base + file.replace(/^\//, ""))).arrayBuffer()).byteLength;
    out[name] = total;
  }
  return out;
})();

// ---- idle: no requests and no long tasks without input -------------------------------
async function idle(hash: string, ready: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  attach(page, "idle " + hash);
  await page.goto(base + "#" + hash);
  await page.waitForSelector(ready, { timeout: 20000 });
  await settle(page);
  await page.waitForTimeout(1000);
  let requests = 0;
  page.on("request", () => { requests++; });
  const before = await page.evaluate(() => (window as unknown as { __lt: unknown[] }).__lt.length);
  await page.waitForTimeout(idleMs);
  const after = await page.evaluate(() => (window as unknown as { __lt: unknown[] }).__lt.length);
  await context.close();
  return { requests, longTasks: after - before };
}
const idleHome = idleMs ? await idle("home", "#view h2.display") : null;
const idleWork = idleMs ? await idle("coding", ".coding-page") : null;

await browser.close();
server.kill();
await server.exited;
await rm(work, { recursive: true, force: true });

// ---- report -----------------------------------------------------------------------
const setIntervalUses = readdirSync(gui).filter((name) => name.endsWith(".js"))
  .reduce((n, name) => n + (readFileSync(join(gui, name), "utf8").match(/\bsetInterval\s*\(/g)?.length ?? 0), 0);
const ms = (value: number) => `${Math.round(value)} ms`;
const b = (value: number) => `${value.toLocaleString("en-US")} B`;
const rows: [string, string, string, boolean | null][] = [
  ["Script requested before Knowledge Home is interactive", `${b(first.scriptBytes)} in ${first.scriptRequests} requests`, "≤ 400,000 B", first.scriptBytes <= 400_000],
  ["Own interface JavaScript (src/gui/*.js)", b(ownJs), "≤ 740,562 B", ownJs <= 740_562],
  ["Own interface CSS (src/gui/*.css and tokens.css)", b(ownCss), "≤ 86,202 B", ownCss <= 86_202],
  ["Shared viz helpers in src/core/viz/", b(vizHelpers), "Reported", null],
  ["CSS served to Home", b(first.cssBytes), "Reported", null],
  ["Fonts downloaded on Home", b(first.fontBytes), "Reported", null],
  ["Time to interactive, Knowledge Home (median)", `${ms(median(loads.map((l) => l.tti)))} (DOMContentLoaded ${ms(median(loads.map((l) => l.dcl)))})`, "≤ 500 ms",
    median(loads.map((l) => l.tti)) <= 500],
  ["Time to interactive, 4× CPU slowdown (median)", ms(median(throttled.map((l) => l.tti))), "Reported, aiming under 500 ms", null],
  ["Server ready after launch", ms(serverReadyMs), "Reported", null],
  ["Longest main-thread task during load", ms(Math.max(...loads.map((l) => l.longestTask))), "≤ 50 ms", Math.max(...loads.map((l) => l.longestTask)) <= 50],
  ["Route change inside a workspace", `${ms(routeChanges.median)} median, ${ms(routeChanges.max)} max; longest task ${ms(routeChanges.longestTask)}`,
    "≤ 150 ms, CSS only", routeChanges.max <= 150 && routeChanges.longestTask <= 50],
  ["Input during a route change", `${routeChanges.searchTakesInput ? "never blocked" : "blocked"}; ${routeChanges.viewTransitions} view transitions`,
    "Never blocked", routeChanges.searchTakesInput && routeChanges.viewTransitions === 0],
  ["Typing in the composer while a run streams", "Not measurable until the Work thread streams (phase 3)", "No task over 50 ms", null],
  ["setInterval in src/gui", String(setIntervalUses), "0", setIntervalUses === 0],
  ["Requests and long tasks while idle, Home and Work",
    idleHome && idleWork ? `${idleHome.requests} and ${idleHome.longTasks}; ${idleWork.requests} and ${idleWork.longTasks} (${idleMs / 1000} s each)` : "Skipped",
    "0 and 0", idleHome && idleWork ? idleHome.requests + idleHome.longTasks + idleWork.requests + idleWork.longTasks === 0 : null],
];
console.log("| Budget | Measured | Target | |\n| --- | --- | --- | --- |");
for (const [name, value, target, pass] of rows) console.log(`| ${name} | ${value} | ${target} | ${pass === null ? "" : pass ? "met" : "**over**"} |`);
console.log("\nLoaded on first use: " + Object.entries(modules).map(([name, size]) => `${name} ${b(size)}`).join(", "));
console.log("Scripts before interactive: " + first.scripts.join(", "));
console.log(`Runs: ${runs} cold loads each, unthrottled and at 4× CPU slowdown.`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({
  measuredAt: new Date().toISOString(), runs, ownJs, ownCss, vizHelpers, serverReadyMs, loads, throttled, routeChanges, modules,
  idle: { home: idleHome, work: idleWork }, setIntervalUses, failures,
}, null, 2));
if (failures.length) console.log("\nProblems:\n" + failures.map((f) => "- " + f).join("\n"));
const over = rows.filter(([, , , pass]) => pass === false).map(([name]) => name);
if (over.length) console.log("\nOver budget: " + over.join("; "));
process.exit(failures.length || over.length ? 1 : 0);
