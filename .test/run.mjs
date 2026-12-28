// Runs every check in parallel and prints each one's output whole.
// Node runs the TypeScript directly (native type stripping), so there is no
// bundling step.
// Usage: npm test
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const CHECKS = [
  ["cross-validation vs google-deepmind/synthid-text", "xval_check.mjs"],
  ["accuracy harness", "harness.mjs"],
  ["recorded runs of the shipped model", "recorded.mjs"],
  ["live writing on the server", "server.mjs"],
  ["textGrain vs openai/textgrain, keyed draw vs vLLM, and the Compare page's recordings", "methods.mjs"],
  ["SynthID-Text on the Compare page", "methods.mjs", "synthid"],
  ["textGrain on the Compare page", "methods.mjs", "textgrain"],
  ["keyed draw on the Compare page", "methods.mjs", "keyed"]
];

const results = await Promise.all(CHECKS.map(([title, file, ...args]) => new Promise((resolve) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...args]);
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  child.on("close", (code) => {
    console.log(`\n--- ${title} ---\n${output}`);
    resolve(code === 0);
  });
})));

process.exit(results.every(Boolean) ? 0 : 1);
