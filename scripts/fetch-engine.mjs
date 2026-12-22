// Puts llama.cpp's official Linux server next to the model, for the function
// in api/. Other systems use the `llama-server` on their PATH.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BUILD = "b13368";
const SHA256 = "20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83";
const WANTED = /^(llama-server|LICENSE|libllama-server-impl\.so|lib(llama|llama-common|mtmd|ggml|ggml-base)\.so\.\d+|libggml-cpu-.+\.so)$/;
// The server needs GNU OpenMP. Vercel's build image has it, its functions do not.
const OPENMP = ["/usr/lib64/libgomp.so.1", "/usr/lib/x86_64-linux-gnu/libgomp.so.1"];

const bin = fileURLToPath(new URL("../model/bin/", import.meta.url));
if (process.platform !== "linux" || process.arch !== "x64") {
  console.log("engine: using llama-server from the PATH");
  process.exit(0);
}
if (existsSync(join(bin, "llama-server"))) {
  console.log("engine: already in place");
  process.exit(0);
}

const name = `llama-${BUILD}-bin-ubuntu-x64.tar.gz`;
const response = await fetch(`https://github.com/ggml-org/llama.cpp/releases/download/${BUILD}/${name}`);
if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
const archive = Buffer.from(await response.arrayBuffer());
const hash = createHash("sha256").update(archive).digest("hex");
if (hash !== SHA256) throw new Error(`${name}: expected sha256 ${SHA256}, got ${hash}`);

const openmp = OPENMP.find((path) => existsSync(path));
if (!openmp) throw new Error("engine: libgomp.so.1 is not installed");

const work = mkdtempSync(join(tmpdir(), "llama-"));
writeFileSync(join(work, name), archive);
execFileSync("tar", ["-xzf", name], { cwd: work });
const unpacked = join(work, `llama-${BUILD}`);
mkdirSync(bin, { recursive: true });
copyFileSync(openmp, join(bin, "libgomp.so.1"));
// Copying follows the links between library versions, which a function bundle
// would not keep. The server goes last, because its presence means "done".
const files = readdirSync(unpacked).filter((file) => WANTED.test(file)).sort((a, b) => (a === "llama-server") - (b === "llama-server"));
for (const file of files) copyFileSync(join(unpacked, file), join(bin, file));
chmodSync(join(bin, "llama-server"), 0o755);
console.log(`engine: llama.cpp ${BUILD}, ${files.length + 1} files`);
