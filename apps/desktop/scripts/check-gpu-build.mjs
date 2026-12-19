// Checks a Windows machine for the graphics-card build (the gpu-whisper
// feature) before cargo starts, so a missing piece fails in seconds with a
// clear message rather than half an hour into compiling whisper.cpp.
//
// Two things broke the first GPU build on Windows:
// - CMake's Visual Studio generator says "No CUDA toolset found" when CUDA's
//   MSBuild extensions aren't in Visual Studio's BuildCustomizations folder.
// - bindgen with a very new libclang (LLVM 23) turned whisper_full_params
//   into a 1-byte struct, so whisper-rs-sys's size check failed. LLVM 19
//   works.
//
// Usage: node scripts/check-gpu-build.mjs
// Set AGENT_RS_ALLOW_NEW_LIBCLANG=1 to build with a libclang this script
// thinks is too new.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";

/// The newest libclang known to give whisper.cpp working bindings, and the
/// first one known to break them.
const GOOD_LIBCLANG = 19;
const BAD_LIBCLANG = 23;

const problems = [];
const notes = [];

if (process.platform !== "win32") {
  console.log("check-gpu-build: nothing to check off Windows.");
  process.exit(0);
}

checkCuda();
checkLibclang();

for (const n of notes) console.log(`check-gpu-build: ${n}`);
if (problems.length) {
  console.error("\nThe graphics-card build can't start yet:\n");
  problems.forEach((p, i) => console.error(`${i + 1}. ${p}\n`));
  console.error("See \"The graphics-card build\" in docs/GUIDE.md.");
  process.exit(1);
}
console.log("check-gpu-build: ready for the graphics-card build.");

function checkCuda() {
  const cuda = process.env.CUDA_PATH;
  if (!cuda || !existsSync(cuda)) {
    problems.push(
      "CUDA_PATH isn't set. Install the CUDA toolkit 12.x (winget install Nvidia.CUDA) and open a new terminal.",
    );
    return;
  }
  if (!existsSync(join(cuda, "bin", "nvcc.exe"))) {
    problems.push(`nvcc.exe isn't in ${join(cuda, "bin")}. Reinstall the CUDA toolkit.`);
    return;
  }
  // Ninja doesn't use MSBuild, so it doesn't need the extensions.
  if (/ninja/i.test(process.env.CMAKE_GENERATOR ?? "")) return;

  const version = basename(cuda).match(/^v(\d+\.\d+)$/)?.[1];
  const props = version ? `CUDA ${version}.props` : null;
  const installs = visualStudios();
  if (!installs.length) {
    notes.push("couldn't find Visual Studio with vswhere, so the CUDA extensions weren't checked.");
    return;
  }
  const missing = [];
  for (const vs of installs) {
    const vcRoot = join(vs, "MSBuild", "Microsoft", "VC");
    if (!existsSync(vcRoot)) continue;
    for (const ver of readdirSync(vcRoot)) {
      const dir = join(vcRoot, ver, "BuildCustomizations");
      if (!existsSync(dir)) continue;
      const files = readdirSync(dir);
      const has = props ? files.includes(props) : files.some((f) => /^CUDA .*\.props$/.test(f));
      if (!has) missing.push(dir);
    }
  }
  if (missing.length) {
    const from = join(cuda, "extras", "visual_studio_integration", "MSBuildExtensions");
    problems.push(
      `CUDA's MSBuild extensions${props ? ` (${props})` : ""} aren't in Visual Studio, so CMake would say "No CUDA toolset found". ` +
        `In PowerShell as administrator, copy them in:\n` +
        missing.map((to) => `   Copy-Item "${from}\\*" "${to}\\"`).join("\n") +
        `\n   Or build with Ninja from a "x64 Native Tools" prompt: $env:CMAKE_GENERATOR="Ninja".`,
    );
  }
}

/// Visual Studio installs, newest first, as vswhere lists them.
function visualStudios() {
  const vswhere = join(
    process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft Visual Studio",
    "Installer",
    "vswhere.exe",
  );
  if (!existsSync(vswhere)) return [];
  const r = spawnSync(vswhere, ["-products", "*", "-property", "installationPath"], { encoding: "utf8" });
  if (r.status !== 0) return [];
  return r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function checkLibclang() {
  const dir = libclangDir();
  if (dir === false) return;
  if (!dir) {
    problems.push(
      `libclang.dll wasn't found. Install LLVM ${GOOD_LIBCLANG} (winget install LLVM.LLVM --version ${GOOD_LIBCLANG}.1.7) and set LIBCLANG_PATH to its bin folder.`,
    );
    return;
  }
  const major = clangMajor(dir);
  if (major == null) {
    notes.push(`using libclang in ${dir}; couldn't tell its version.`);
    return;
  }
  notes.push(`using libclang ${major} in ${dir}.`);
  const fix =
    `Install LLVM ${GOOD_LIBCLANG} next to it (for example from the LLVM ${GOOD_LIBCLANG}.1.7 release into C:\\LLVM19) ` +
    `and point LIBCLANG_PATH at its bin folder for this build: $env:LIBCLANG_PATH="C:\\LLVM19\\bin".`;
  if (major >= BAD_LIBCLANG) {
    if (process.env.AGENT_RS_ALLOW_NEW_LIBCLANG === "1") {
      notes.push(`libclang ${major} is newer than tested; building anyway because AGENT_RS_ALLOW_NEW_LIBCLANG=1.`);
    } else {
      problems.push(
        `libclang ${major} (in ${dir}) makes broken whisper.cpp bindings (whisper_full_params comes out as 1 byte). ${fix} ` +
          `To try it anyway, set AGENT_RS_ALLOW_NEW_LIBCLANG=1.`,
      );
    }
  } else if (major > GOOD_LIBCLANG) {
    notes.push(`libclang ${major} hasn't been tried with whisper.cpp; ${GOOD_LIBCLANG} is known to work. If the build fails on a size check, ${fix}`);
  }
}

/// The folder bindgen (through clang-sys) is likely to load libclang from:
/// LIBCLANG_PATH, then llvm-config, then PATH, then the usual install folders.
/// False when LIBCLANG_PATH is set but wrong (already reported).
function libclangDir() {
  const has = (d) => d && existsSync(join(d, "libclang.dll"));
  const env = process.env.LIBCLANG_PATH;
  if (env) {
    if (has(env)) return env;
    if (env.toLowerCase().endsWith(".dll") && existsSync(env)) return dirname(env);
    problems.push(`LIBCLANG_PATH is ${env}, but there's no libclang.dll there.`);
    return false;
  }
  const cfg = spawnSync("llvm-config", ["--prefix"], { encoding: "utf8" });
  if (cfg.status === 0) {
    const prefix = cfg.stdout.trim();
    for (const d of [join(prefix, "bin"), join(prefix, "lib")]) if (has(d)) return d;
  }
  for (const d of (process.env.PATH ?? "").split(delimiter)) if (has(d)) return d;
  for (const d of ["C:\\Program Files\\LLVM\\bin", "C:\\Program Files (x86)\\LLVM\\bin", "C:\\LLVM\\bin"]) if (has(d)) return d;
  return null;
}

/// LLVM's major version: from lib\clang\<N> next to the bin folder, or from
/// clang --version in the same folder.
function clangMajor(dir) {
  const res = join(dir, "..", "lib", "clang");
  if (existsSync(res)) {
    const majors = readdirSync(res).map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n));
    if (majors.length) return Math.max(...majors);
  }
  const clang = join(dir, "clang.exe");
  if (existsSync(clang)) {
    const r = spawnSync(clang, ["--version"], { encoding: "utf8" });
    const m = r.stdout?.match(/clang version (\d+)/);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}
