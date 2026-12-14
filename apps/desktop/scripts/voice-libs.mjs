// Builds sherpa-onnx (the built-in voice engine) before the app, so a clean
// build works the first time.
//
// Two things go wrong otherwise:
// - sherpa-rs-sys's build script downloads the engine's shared libraries and
//   copies them into target/<profile>/deps, which newer cargo (with its
//   separate build-dir layout) no longer creates, so the copy fails.
// - The app's build script copies those libraries into voice-libs/ for the
//   installer, but cargo is free to run it before sherpa-rs-sys has fetched
//   them, and the bundler then stops on a missing resource.
//
// Usage: node scripts/voice-libs.mjs [--release]

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tauriDir = resolve(here, "..", "src-tauri");
const release = process.argv.includes("--release");
const profile = release ? "release" : "debug";
const targetDir = process.env.CARGO_TARGET_DIR
  ? resolve(process.env.CARGO_TARGET_DIR)
  : resolve(here, "..", "..", "..", "target");

mkdirSync(join(targetDir, profile, "deps"), { recursive: true });

const env = { ...process.env };
if (process.platform === "win32" && !env.LIBCLANG_PATH) {
  // bindgen needs libclang; LLVM's installer doesn't always reach PATH of an
  // already-open terminal, so point at its default place when it's there.
  const llvm = join(env.ProgramFiles ?? "C:\\Program Files", "LLVM", "bin");
  if (existsSync(join(llvm, "libclang.dll"))) env.LIBCLANG_PATH = llvm;
}

const args = ["build", "-p", "sherpa-rs-sys"];
if (release) args.push("--release");
console.log(`voice-libs: cargo ${args.join(" ")}`);
const r = spawnSync("cargo", args, { cwd: tauriDir, env, stdio: "inherit", shell: process.platform === "win32" });
if (r.status !== 0) {
  if (process.platform === "win32" && !env.LIBCLANG_PATH) {
    console.error("voice-libs: if the error mentions libclang, install LLVM (winget install LLVM.LLVM) and try again.");
  }
  process.exit(r.status ?? 1);
}
