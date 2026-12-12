// Keep assertion failures even when the test runner buries them in the middle
// of a long log. The same collector works for local and Docker commands.
import { randomUUID } from "node:crypto";
import { closeSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

const threshold = 4096;
const failure = /\b(?:fail(?:ed|ure|ures)?|error|assert(?:ion(?:error)?)?|expected|received|actual|panic|exception|not ok)\b/iu;

export function isCheckCommand(command: string): boolean {
  return /\b(test|typecheck|lint|check|build|tsc|pytest|vitest|jest|unittest|mocha|eslint|rspec|xctest)\b/u.test(command);
}

export class CheckOutput {
  #prefix = "";
  #line = "";
  #failures: string[] = [];
  #after = 0;
  #tail = "";
  #fd?: number;
  #path?: string;

  constructor(private readonly scratch: string) {}

  push(text: string) {
    if (this.#fd === undefined) {
      this.#prefix += text;
      if (Buffer.byteLength(this.#prefix) <= threshold) return;
      this.#path = join(this.scratch, `check-${randomUUID()}.log`);
      this.#fd = openSync(this.#path, "wx", 0o600);
      text = this.#prefix;
      this.#prefix = "";
    }
    // The shell delivers synchronous chunks. Don't queue an unbounded number
    // of pending writes when a test prints faster than the disk can keep up.
    writeFileSync(this.#fd, text);
    this.#tail = (this.#tail + text).slice(-768);
    const lines = (this.#line + text).split("\n");
    this.#line = lines.pop()!.slice(-2048);
    for (const line of lines) this.#consider(line);
  }

  #consider(line: string) {
    if (this.#failures.length >= 40) return;
    const clean = stripVTControlCharacters(line).trimEnd();
    if (failure.test(clean)) this.#after = 3;
    if (this.#after > 0 && clean) {
      this.#failures.push(clean.slice(0, 300));
      this.#after--;
    }
  }

  finish(failed: boolean): string {
    if (this.#fd === undefined) return this.#prefix;
    closeSync(this.#fd);
    this.#consider(this.#line);
    const details = failed ? Buffer.from(this.#failures.join("\n")).subarray(0, 2500).toString().replace(/�$/u, "") : "";
    const tail = stripVTControlCharacters(this.#tail).trim().split("\n").slice(-12).join("\n");
    return [
      ...(details && !tail.includes(details) ? [`Failure excerpts:\n${details}`] : []),
      `Output tail:\n${tail}`,
      `Full local log (use read): ${this.#path}`,
    ].join("\n");
  }
}
