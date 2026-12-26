use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// sherpa-onnx's Windows libraries, which the installer puts next to the exe.
const WINDOWS_LIBS: [&str; 5] = [
    "onnxruntime.dll",
    "onnxruntime_providers_shared.dll",
    "sherpa-onnx-c-api.dll",
    "sherpa-onnx-cxx-api.dll",
    "cargs.dll",
];

/// sherpa-onnx's macOS libraries, which the .app bundle carries in
/// Contents/Frameworks (see tauri.macos.conf.json).
const MAC_LIBS: [&str; 3] = [
    "libsherpa-onnx-c-api.dylib",
    "libsherpa-onnx-cxx-api.dylib",
    "libonnxruntime.1.17.1.dylib",
];

fn main() {
    // Stamp the git commit into the app so a stale build is easy to spot.
    let id = Command::new("git")
        .args(["rev-parse", "--short=7", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".into());
    println!("cargo:rustc-env=AGENT_BUILD={id}");
    println!("cargo:rustc-env=APP_NAME={}", app_name());
    println!("cargo:rerun-if-changed=../../../.git/HEAD");
    println!("cargo:rerun-if-changed=../../../.git/refs/heads");
    // sherpa-onnx (built-in voice) is a shared library copied next to the
    // binary; on Linux, look for it there.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN");
    }
    match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("windows") => {
            gather_libs(&WINDOWS_LIBS);
            if std::env::var_os("CARGO_FEATURE_GPU_WHISPER").is_some() {
                check_libclang();
                gather_cuda();
            }
        }
        Ok("macos") => {
            // Next to the binary while developing, in Contents/Frameworks
            // inside the .app.
            println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path");
            println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
            gather_libs(&MAC_LIBS);
        }
        _ => {}
    }
    // Debug builds on Windows use the C runtime's DLL, and release builds (and
    // the installer) Tauri's static one. Never let two C runtimes into one
    // program: memory or files from one break in the other. sherpa-rs-sys used
    // to add the debug one here; the root Cargo.toml turns that off.
    let debug = std::env::var("PROFILE").as_deref() == Ok("debug");
    let attrs = tauri_build::Attributes::new().windows_attributes(
        tauri_build::WindowsAttributes::new().static_vc_runtime(!debug),
    );
    tauri_build::try_build(attrs).expect("tauri build step failed")
}

/// The name people see, from the one line that says it.
fn app_name() -> String {
    let file = "../src/name.ts";
    println!("cargo:rerun-if-changed={file}");
    fs::read_to_string(file)
        .ok()
        .and_then(|t| Some(t.split_once("APP = \"")?.1.split_once('"')?.0.to_string()))
        .expect("src/name.ts has the app's name")
}

/// libclang 23 makes broken whisper.cpp bindings (whisper_full_params comes
/// out as 1 byte, and whisper-rs-sys's size check fails after half an hour of
/// compiling). This build script finishes long before that, so stop here with
/// a clear message. scripts/check-gpu-build.mjs does the same before cargo.
fn check_libclang() {
    println!("cargo:rerun-if-env-changed=LIBCLANG_PATH");
    println!("cargo:rerun-if-env-changed=AGENT_RS_ALLOW_NEW_LIBCLANG");
    if std::env::var("AGENT_RS_ALLOW_NEW_LIBCLANG").as_deref() == Ok("1") {
        return;
    }
    let dir = std::env::var_os("LIBCLANG_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files\LLVM\bin"));
    let Some(major) = clang_major(&dir) else {
        return;
    };
    if major >= 23 {
        panic!(
            "\n\nlibclang {major} (in {}) makes broken whisper.cpp bindings for the gpu-whisper build.\n\
             Install LLVM 19 (19.1.7 works) next to it and point LIBCLANG_PATH at its bin folder, e.g.\n\
             $env:LIBCLANG_PATH=\"C:\\LLVM19\\bin\"\n\
             To try this libclang anyway, set AGENT_RS_ALLOW_NEW_LIBCLANG=1. See docs/GUIDE.md.\n",
            dir.display()
        );
    }
}

/// LLVM's major version from the lib/clang/<N> folder beside its bin folder.
fn clang_major(bin: &Path) -> Option<u32> {
    let dir = if bin
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("dll"))
    {
        bin.parent()?.to_path_buf()
    } else {
        bin.to_path_buf()
    };
    fs::read_dir(dir.join("..").join("lib").join("clang"))
        .ok()?
        .filter_map(|e| e.ok()?.file_name().to_str()?.parse::<u32>().ok())
        .max()
}

/// The installer bundles sherpa-onnx's libraries from `voice-libs/` (see
/// tauri.windows.conf.json and tauri.macos.conf.json). sherpa-rs-sys's own
/// build puts them next to the binary, or in its download cache; copy them
/// from there. fs::copy follows symlinks, so the real file is copied.
fn gather_libs(names: &[&str]) {
    let out = PathBuf::from("voice-libs");
    let _ = fs::create_dir_all(&out);
    let profile_dir = profile_dir();
    let cache = sherpa_cache();
    for &name in names {
        let dst = out.join(name);
        let from = profile_dir
            .as_ref()
            .map(|d| d.join(name))
            .filter(|p| p.exists())
            .or_else(|| cache.iter().map(|d| d.join(name)).find(|p| p.exists()));
        if let Some(src) = &from {
            println!("cargo:rerun-if-changed={}", src.display());
            if fs::metadata(src).map(|m| m.len()).ok() != fs::metadata(&dst).map(|m| m.len()).ok() {
                let _ = fs::copy(src, &dst);
            }
        } else if let Some(d) = &profile_dir {
            // Not there yet: build again once sherpa-rs-sys has put it in place.
            println!("cargo:rerun-if-changed={}", d.join(name).display());
            println!("cargo:warning={name} isn't built yet; if the build stops, run it again");
        }
    }
}

/// Whisper turbo on the graphics card (the `gpu-whisper` feature) needs
/// CUDA's runtime libraries next to the exe. They come from the CUDA toolkit
/// (CUDA_PATH): copied to `voice-libs/cuda/` for the installer (see
/// tauri.cuda.conf.json) and next to the binary for `tauri dev`.
fn gather_cuda() {
    println!("cargo:rerun-if-env-changed=CUDA_PATH");
    let Some(cuda) = std::env::var_os("CUDA_PATH").map(PathBuf::from) else {
        println!("cargo:warning=CUDA_PATH isn't set: install the CUDA toolkit for the gpu-whisper build (see docs/GUIDE.md)");
        return;
    };
    // CUDA 12 keeps them in bin, CUDA 13 in bin\x64.
    let wanted = ["cudart64_", "cublas64_", "cublasLt64_"];
    let out = PathBuf::from("voice-libs").join("cuda");
    let _ = fs::create_dir_all(&out);
    let profile_dir = profile_dir();
    let mut found = 0;
    for dir in [cuda.join("bin"), cuda.join("bin").join("x64")] {
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.ends_with(".dll") || !wanted.iter().any(|w| name.starts_with(w)) {
                continue;
            }
            found += 1;
            let src = entry.path();
            for dst in
                std::iter::once(out.join(&name)).chain(profile_dir.iter().map(|d| d.join(&name)))
            {
                if fs::metadata(&src).map(|m| m.len()).ok()
                    != fs::metadata(&dst).map(|m| m.len()).ok()
                {
                    let _ = fs::copy(&src, &dst);
                }
            }
        }
    }
    if found < wanted.len() {
        println!(
            "cargo:warning=CUDA's runtime libraries weren't all found in {}",
            cuda.display()
        );
    }
}

/// target/<profile>, worked out from OUT_DIR the way sherpa-rs-sys does it.
fn profile_dir() -> Option<PathBuf> {
    let out = PathBuf::from(std::env::var("OUT_DIR").ok()?);
    let profile = std::env::var("PROFILE").ok()?;
    out.ancestors()
        .find(|p| p.ends_with(&profile))
        .map(Path::to_path_buf)
}

/// Every `lib` folder of the sherpa-onnx downloads cached for this target.
fn sherpa_cache() -> Vec<PathBuf> {
    let mac = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos");
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|_| std::env::var("XDG_CACHE_HOME").map(PathBuf::from))
        .or_else(|_| {
            std::env::var("HOME").map(|h| {
                if mac {
                    Path::new(&h).join("Library/Caches")
                } else {
                    Path::new(&h).join(".cache")
                }
            })
        });
    let (Ok(base), Ok(target)) = (base, std::env::var("TARGET")) else {
        return Vec::new();
    };
    let root = base.join("sherpa-rs").join(target);
    let mut libs = Vec::new();
    for sum in fs::read_dir(root).into_iter().flatten().flatten() {
        for dist in fs::read_dir(sum.path()).into_iter().flatten().flatten() {
            libs.push(dist.path().join("lib"));
        }
    }
    libs
}
