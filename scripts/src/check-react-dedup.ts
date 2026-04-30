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

const targets = [
  "react",
  "react-dom",
  "@types/react",
  "@types/react-dom",
] as const;
type Target = (typeof targets)[number];

const found: Record<Target, Set<string>> = {
  react: new Set(),
  "react-dom": new Set(),
  "@types/react": new Set(),
  "@types/react-dom": new Set(),
};

const escapeRe = (s: string) => s.replace(/[/\\^$*+?.()|[\]{}]/g, "\\$&");
// Sort longest-first so the regex prefers `react-dom` over `react` and
// `@types/react-dom` over `@types/react` when alternation backtracks.
const namesPattern = [...targets]
  .sort((a, b) => b.length - a.length)
  .map(escapeRe)
  .join("|");
const packageKeyRe = new RegExp(
  `^  '?(${namesPattern})@([0-9][^'(]*?)'?:\\s*$`,
);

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

const banner =
  "Checking pnpm-lock.yaml for duplicate React and React type packages...";
if (hasError) {
  console.error(banner);
  console.error(summary.join("\n"));
  console.error("");
  console.error(
    "Duplicate or missing React / React type packages detected in pnpm-lock.yaml.",
  );
  console.error("");
  console.error(
    "For `react` / `react-dom`: two copies of React in the same app surface as cryptic",
  );
  console.error(
    '  "Invalid hook call" / "two copies of React" errors at runtime in the mobile app',
  );
  console.error(
    "  and mockup-sandbox, not at typecheck time. The catalog pins both to an exact",
  );
  console.error(
    "  version (currently 19.1.0) because expo requires that version, and the workspace",
  );
  console.error("  catalog is what enforces a single resolution.");
  console.error("");
  console.error(
    "For `@types/react` / `@types/react-dom`: a transitive dependency (often expo /",
  );
  console.error(
    "  react-native or a shadcn-ui component) can pull in another @types/react version",
  );
  console.error(
    "  that pnpm hoists alongside the workspace one, leading to TS2322",
  );
  console.error(
    '  "Two different types with this name exist, but they are unrelated." errors.',
  );
  console.error("");
  console.error("To fix:");
  console.error(
    "  1. Confirm the `catalog:` entries in pnpm-workspace.yaml still pin",
  );
  console.error("     `react` and `react-dom` to a single exact version.");
  console.error(
    "  2. Confirm `overrides` in pnpm-workspace.yaml still pin @types/react and",
  );
  console.error("     @types/react-dom to a single major (e.g. ^19.2.0).");
  console.error(
    "  3. Confirm `.npmrc` still hoists the type packages via",
  );
  console.error(
    "     `public-hoist-pattern[]=@types/react` and `public-hoist-pattern[]=@types/react-dom`.",
  );
  console.error(
    "  4. Run `pnpm install` after adjusting either file and re-run this check.",
  );
  console.error(
    "  5. If a new dependency forces a different version, bump the catalog pin or",
  );
  console.error(
    "     override to match (and verify expo still accepts it for `react` / `react-dom`).",
  );
  process.exit(1);
}

console.log(banner);
console.log(summary.join("\n"));
