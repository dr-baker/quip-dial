import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { buildGeneratedArtifacts } from "./compile-config.js";

const ROOT = resolve(import.meta.dirname, "..");
const SRC_DIR = join(ROOT, "src");
const CORE_DIR = join(SRC_DIR, "core");
const GENERATED_DIR = join(SRC_DIR, "generated");

interface Violation {
  rule: string;
  file: string;
  detail: string;
}

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

function runLints(): Violation[] {
  const violations: Violation[] = [];

  // Rule 1: Core engine must remain pure and I/O-free (no server, client, fs, http, ws, or env access).
  const coreFiles = walkTsFiles(CORE_DIR).filter((file) => !file.includes("__tests__"));
  const forbiddenImportPattern =
    /from\s+["']((?:[^"']*(?:server\/|client\/)|node:fs|node:http|node:net|node:child_process|ws|qrcode)[^"']*)["']/g;

  for (const file of coreFiles) {
    const rel = relative(ROOT, file);
    const content = readFileSync(file, "utf8");
    for (const match of content.matchAll(forbiddenImportPattern)) {
      violations.push({
        rule: "core-purity",
        file: rel,
        detail: `Forbidden I/O or shell import in core engine: ${match[1]}`
      });
    }
    if (/\bprocess\.env\b/.test(content)) {
      violations.push({
        rule: "core-purity",
        file: rel,
        detail: "Direct process.env access is forbidden inside src/core"
      });
    }
  }

  // Rule 2: No console.log in shipped src/ code.
  const allSrcFiles = walkTsFiles(SRC_DIR).filter(
    (file) => !file.includes("__tests__") && !file.includes("/generated/")
  );
  for (const file of allSrcFiles) {
    const rel = relative(ROOT, file);
    const content = readFileSync(file, "utf8");
    if (/\bconsole\.log\s*\(/.test(content)) {
      violations.push({
        rule: "no-console-log",
        file: rel,
        detail: "Use structured logger instead of console.log in shipped source files"
      });
    }
  }

  // Rule 3: Compiled config & prompt packs must be valid and up to date with JSON sources.
  try {
    const expected = buildGeneratedArtifacts();
    const actualConfig = readFileSync(join(GENERATED_DIR, "config.ts"), "utf8");
    const actualPacks = readFileSync(join(GENERATED_DIR, "packs.ts"), "utf8");
    if (actualConfig !== expected.configSource) {
      violations.push({
        rule: "generated-config-fresh",
        file: "src/generated/config.ts",
        detail: "Stale generated config. Run `npm run compile:config`."
      });
    }
    if (actualPacks !== expected.packsSource) {
      violations.push({
        rule: "generated-packs-fresh",
        file: "src/generated/packs.ts",
        detail: "Stale generated prompt packs. Run `npm run compile:config`."
      });
    }
  } catch (error) {
    violations.push({
      rule: "config-pack-schema",
      file: "src/data/packs",
      detail: error instanceof Error ? error.message : String(error)
    });
  }

  return violations;
}

const violations = runLints();
if (violations.length > 0) {
  for (const v of violations) {
    process.stderr.write(`[${v.rule}] ${v.file}: ${v.detail}\n`);
  }
  process.exit(1);
}

process.stdout.write("All repository invariant lints passed.\n");
