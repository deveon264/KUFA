import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const lockfilePath = path.join(repoRoot, "pnpm-lock.yaml");

if (!fs.existsSync(lockfilePath)) {
  console.error(`✗ Could not find pnpm-lock.yaml at ${lockfilePath}`);
  process.exit(2);
}

const content = fs.readFileSync(lockfilePath, "utf8");
const lines = content.split("\n");

const targets = ["@types/react", "@types/react-dom"] as const;
type Target = (typeof targets)[number];
const found: Record<Target, Set<string>> = {
  "@types/react": new Set(),
  "@types/react-dom": new Set(),
};

const packageKeyRe =
  /^  '?(@types\/react(?:-dom)?)@([0-9][^'(]*?)'?:\s*$/;

let inPackages = false;
for (const line of lines) {
  const isTopLevelKey = /^[A-Za-z]/.test(line);
  if (isTopLevelKey) {
    inPackages = line.startsWith("packages:");
    continue;
  }
  if (!inPackages) continue;

  const m = line.match(packageKeyRe);
  if (!m) continue;

  const name = m[1] as Target;
  const version = m[2];
  if (name in found) {
    found[name].add(version);
  }
}

let hasError = false;
const summary: string[] = [];

for (const name of targets) {
  const versions = [...found[name]].sort();
  if (versions.length === 1) {
    summary.push(`  ✓ ${name}: 1 resolved version (${versions[0]})`);
  } else if (versions.length === 0) {
    hasError = true;
    summary.push(
      `  ✗ ${name}: 0 resolved versions found in pnpm-lock.yaml (expected exactly 1)`,
    );
  } else {
    hasError = true;
    summary.push(
      `  ✗ ${name}: ${versions.length} resolved versions found in pnpm-lock.yaml (expected exactly 1)`,
    );
    summary.push(`      Versions: ${versions.join(", ")}`);
  }
}

const banner = "Checking pnpm-lock.yaml for duplicate React type packages...";
if (hasError) {
  console.error(banner);
  console.error(summary.join("\n"));
  console.error("");
  console.error(
    "Duplicate or missing React type packages detected in pnpm-lock.yaml.",
  );
  console.error("");
  console.error(
    "This usually means a transitive dependency (often expo / react-native or a",
  );
  console.error(
    "shadcn-ui component) pulled in another @types/react version, or the workspace",
  );
  console.error(
    "overrides / public-hoist-pattern that dedupe these types stopped taking effect.",
  );
  console.error("");
  console.error("To fix:");
  console.error(
    "  1. Confirm `overrides` in pnpm-workspace.yaml still pin @types/react and",
  );
  console.error("     @types/react-dom to a single major (e.g. ^19.2.0).");
  console.error(
    "  2. Confirm `.npmrc` still hoists them via `public-hoist-pattern[]=@types/react`",
  );
  console.error("     and `public-hoist-pattern[]=@types/react-dom`.");
  console.error(
    "  3. Run `pnpm install` after adjusting either file and re-run this check.",
  );
  console.error(
    "  4. If a new dependency forces a different major, bump the override to match.",
  );
  process.exit(1);
}

console.log(banner);
console.log(summary.join("\n"));
