import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dir, "..");
const readGui = (name: string): string => readFileSync(join(ROOT, "src", "gui", name), "utf8");

describe("Phase 5 interface regressions", () => {
  test("every src/gui/*.js script parses cleanly with zero synchronous TDZ self-references", () => {
    const files = readdirSync(join(ROOT, "src", "gui")).filter((f) => f.endsWith(".js")).sort();
    expect(files.length).toBeGreaterThan(10);
    const issues: string[] = [];
    for (const file of files) {
      const source = readGui(file);
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      const diags = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
      for (const d of diags) issues.push(`${file} syntax: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`);
      const visit = (node: ts.Node) => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
          const name = node.name.text;
          const check = (inner: ts.Node) => {
            if (ts.isFunctionLike(inner)) return;
            if (ts.isIdentifier(inner) && inner.text === name) {
              const p = inner.parent;
              if ((ts.isPropertyAssignment(p) && p.name === inner) || (ts.isPropertyAccessExpression(p) && p.name === inner)) return;
              const pos = sf.getLineAndCharacterOfPosition(inner.getStart(sf));
              issues.push(`${file}:${pos.line + 1} synchronous self-reference to ${name}`);
            }
            ts.forEachChild(inner, check);
          };
          check(node.initializer);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(issues).toEqual([]);
  });

  test("PR #37 fixes: Ask abort on route/brain switch, route-bound pane key, RSS array results, composer revision guard", () => {
    const appJs = readGui("app.js");
    const shellJs = readGui("shell.js");
    const knowledgeJs = readGui("knowledge.js");
    const viewsJs = readGui("knowledge-views.js");
    const accountsJs = readGui("accounts.js");

    expect(appJs).toContain("window.okbKnowledge.abortActiveAsk()");
    expect(knowledgeJs).toContain("abortActiveAsk");
    expect(shellJs).toContain("routeBindingKey");
    expect(shellJs).toContain("paneRouteKey=currentRouteKey");
    expect(viewsJs).toContain("var feeds=Array.isArray(res)?res:[];");
    expect(knowledgeJs).toContain("getRevision");
    expect(knowledgeJs).toContain("clearIfUnchanged");
    expect(viewsJs).toContain("clearIfUnchanged(");
    expect(accountsJs).toContain("clearIfUnchanged(");
  });

  test("Note right pane uses valid okbRender source helpers, Ask clipboard fallback, and 50-row conversation pagination", () => {
    const viewsJs = readGui("knowledge-views.js");
    const renderJs = readFileSync(join(ROOT, "src", "core", "viz", "render.js"), "utf8");

    expect(viewsJs).not.toContain("R.internalSourceId");
    expect(viewsJs).not.toContain("R.sourceList(");
    expect(viewsJs).toContain("R.sourceNoteCandidates");
    expect(viewsJs).toContain("R.sourcesList");
    expect(renderJs).toContain("sourceNoteCandidates");
    expect(renderJs).toContain("sourcesList");
    expect(viewsJs).toContain("opens===1?' open · ':' opens · '");
    expect(viewsJs).toContain("citations===1?' Ask citation':' Ask citations'");
    expect(viewsJs).toContain("Use your copy shortcut to copy the selected answer Markdown.");
    expect(viewsJs).toContain("Previous draft rows");
    expect(viewsJs).toContain("Next draft rows");
    expect(viewsJs).toContain("Previous skipped rows");
    expect(viewsJs).toContain("Next skipped rows");
  });

  test("Standalone & Team coding share coding-preview.js helpers and coding.js stays team-only", () => {
    const teamHtml = readGui("coding-team.html");
    const loaderJs = readGui("loader.js");
    const previewJs = readGui("coding-preview.js");
    const standaloneJs = readGui("coding-standalone.js");
    const codingJs = readGui("coding.js");

    expect(teamHtml.indexOf("/gui/coding-preview.js")).toBeGreaterThan(-1);
    expect(teamHtml.indexOf("/gui/coding-preview.js")).toBeLessThan(teamHtml.indexOf("/gui/coding.js"));
    expect(loaderJs).toContain("'/gui/coding-preview.js'");
    for (const fn of ["openCodingSse", "stopStreamHandle", "mountRunCopies", "mountSourceManifest", "repositoryTree", "taskProgressPanel"]) {
      expect(previewJs).toContain(fn);
    }
    expect(standaloneJs).toContain("defaultMountContextControls");
    expect(standaloneJs).toContain("Short sessions may have too little history to compact.");
    expect(codingJs).not.toContain("window.okbCodingStandalone.mount");
  });

  test("Work incremental streaming keeps composer mounted, preserves @ autocomplete, and Settings polls pause when hidden", () => {
    const workJs = readGui("work.js");
    const settingsJs = readGui("settings.js");
    const swift = readFileSync(join(ROOT, "packaging", "macos", "Okbrain.swift"), "utf8");

    expect(workJs).toContain("threadItemKey");
    expect(workJs).toContain("host.dataset.ck===ck");
    expect(workJs).toContain("if(state.acOpen&&state.acItems.length)renderAutocomplete(ta,inner);");
    expect(settingsJs).toContain("!document.hidden");
    expect(swift).toContain("#h-composer .k-composer-input");
    expect(swift).toContain(".work-empty-wrap, #work-composer-shell");
  });

  test("editor suggestions never submit, failed actions stay recoverable and review redraws keep the caret", () => {
    const appJs = readGui("app.js");
    const workJs = readGui("work.js");
    const shellJs = readGui("shell.js");

    // The suggestion list sits inside the editor form. An untyped button there saves the note.
    expect(appJs).toContain(`'<button type="button" class="small" data-act="'+act+'">'`);
    expect(appJs).toContain("delete excerpt.dataset.read;");
    expect(appJs).toContain("if(document.activeElement===document.body&&editor.contains(focused))focused.focus();");
    expect(workJs).toContain("field.focus({preventScroll:true});field.setSelectionRange(caret[0],caret[1]);");
    expect(shellJs).toContain("onclick:()=>{void load(opened);}");
  });
});
