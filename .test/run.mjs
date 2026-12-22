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
  ["live writing on the server", "server.mjs"]
];

const results = await Promise.all(CHECKS.map(([title, file]) => new Promise((resolve) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url))]);
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  child.on("close", (code) => {
    console.log(`\n--- ${title} ---\n${output}`);
    resolve(code === 0);
  });
})));

process.exit(results.every(Boolean) ? 0 : 1);
