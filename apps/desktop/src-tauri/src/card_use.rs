//! Who holds the graphics card's memory? With PyTorch 2.8 or newer ComfyUI
//! keeps its models in a store of its own that PyTorch's figures leave out, so
//! what it reports can't tell its own 8 GB from a language model's. Windows
//! counts per program, as Task Manager shows it, so Windows is asked, and only
//! when the difference is big enough to matter.

use serde_json::Value;

/// Do ComfyUI's own figures hold everything it has on the card?
pub fn counts_all(stats: &Value) -> bool {
    let system = &stats["system"];
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let store = list(&system["comfy_package_versions"])
        .iter()
        .any(|p| p["name"] == "comfy-aimdo" && p["installed"].is_string());
    let args = list(&system["argv"]);
    let off = args
        .iter()
        .any(|a| matches!(a.as_str(), Some("--disable-dynamic-vram" | "--highvram" | "--gpu-only" | "--novram")));
    !store || off || old_torch(system["pytorch_version"].as_str().unwrap_or(""))
}

/// Before 2.8. An unknown one counts as new.
fn old_torch(version: &str) -> bool {
    let mut n = version.split('.').map(|p| p.parse::<u32>().ok());
    matches!((n.next().flatten(), n.next().flatten()), (Some(a), Some(b)) if (a, b) < (2, 8))
}

/// Bytes on the card held by every program but the one that listens on `port`.
/// None when this computer doesn't say.
#[cfg(windows)]
pub fn beside(port: u16) -> Option<u64> {
    use std::os::windows::process::CommandExt;
    let ask = format!(
        "$ErrorActionPreference = 'Stop'; \
         (Get-NetTCPConnection -State Listen -LocalPort {port} | Select-Object -First 1).OwningProcess; \
         Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | \
         ForEach-Object {{ $_.Name + ' ' + $_.DedicatedUsage }}"
    );
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ask])
        .stdin(std::process::Stdio::null())
        .creation_flags(0x0800_0000) // no console window
        .output()
        .ok()
        .filter(|o| o.status.success())?;
    read(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(not(windows))]
pub fn beside(_port: u16) -> Option<u64> {
    None
}

/// ComfyUI's process id, then "pid_1234_luid_0x0_0xF0A1_phys_0 8290000000" for
/// each program.
#[cfg_attr(not(windows), allow(dead_code))]
fn read(text: &str) -> Option<u64> {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let me: u32 = lines.next()?.parse().ok()?;
    let (mut mine, mut rest) = (0u64, 0u64);
    for l in lines {
        let (name, bytes) = l.split_once(' ')?;
        let pid: u32 = name.strip_prefix("pid_")?.split('_').next()?.parse().ok()?;
        let bytes: u64 = bytes.parse().ok()?;
        *(if pid == me { &mut mine } else { &mut rest }) += bytes;
    }
    // ComfyUI in WSL listens through another program, and then its models would
    // count as someone else's.
    (mine > 0).then_some(rest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn stats(torch: &str, installed: Value, args: &[&str]) -> Value {
        json!({ "system": { "pytorch_version": torch, "argv": args,
            "comfy_package_versions": [{ "name": "comfy-aimdo", "installed": installed, "required": "0.6.2" }] } })
    }

    #[test]
    fn a_new_comfyui_keeps_models_its_figures_leave_out() {
        assert!(!counts_all(&stats("2.14.1+cu130", json!("0.6.2"), &["main.py"])));
        assert!(!counts_all(&stats("3.0.0", json!("0.6.2"), &[])));
        assert!(counts_all(&stats("2.7.1+cu118", json!("0.6.2"), &[])), "too old for the store");
        assert!(counts_all(&stats("2.14.1+cu130", Value::Null, &[])), "not installed");
        assert!(counts_all(&stats("2.14.1+cu130", json!("0.6.2"), &["main.py", "--disable-dynamic-vram"])));
        assert!(counts_all(&json!({ "system": { "pytorch_version": "2.14.1" } })), "from before it said so");
    }

    #[test]
    fn everyone_but_comfyui_is_added_up() {
        let list = "4321\r\npid_4321_luid_0x00000000_0x0000F0A1_phys_0 8290000000\r\npid_99_luid_0x00000000_0x0000F0A1_phys_0 5000000000\r\npid_7_luid_0x00000000_0x0000F0A1_phys_0 200000000\r\npid_7_luid_0x00000000_0x0000BBBB_phys_0 0\r\n";
        assert_eq!(read(list), Some(5_200_000_000));
        assert_eq!(read("4321\npid_4321_luid_0x0_0x1_phys_0 8290000000"), Some(0));
    }

    #[test]
    fn it_says_nothing_when_it_cant_tell() {
        assert_eq!(read(""), None);
        assert_eq!(read("4321"), None);
        assert_eq!(read("4321\npid_99_luid_0x0_0x1_phys_0 8290000000"), None, "ComfyUI isn't in the list");
        assert_eq!(read("pid_99_luid_0x0_0x1_phys_0 8290000000"), None);
        assert_eq!(read("4321\nsomething else"), None);
    }

    /// On Windows the question itself has to work: this test listens, and has
    /// nothing on the card, so the answer is that it can't tell.
    #[test]
    fn asking_never_blames_anyone_by_mistake() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        assert_eq!(beside(l.local_addr().unwrap().port()), None);
    }
}
