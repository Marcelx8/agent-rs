//! Make child processes die with the app.
//!
//! On Windows every session process is put in one job object that kills its
//! members when the app exits, crashes or is closed from Task Manager, so no
//! stray `claude` or `node` keeps running and holds files open.
//!
//! On macOS and Linux each session starts in its own process group. Ending
//! the session, or quitting the app ([`end_all`]), kills the whole group, so
//! the tools and MCP servers a CLI started go with it. (A crash or a forced
//! quit skips that; the group then ends when its own work does.)

#[cfg(windows)]
mod imp {
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };

    // The handle is never closed: the OS closes it when the app exits, which
    // is what kills the members.
    static JOB: OnceLock<usize> = OnceLock::new();

    fn job() -> usize {
        *JOB.get_or_init(|| unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return 0;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const core::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            job as usize
        })
    }

    pub fn adopt(pid: u32) {
        let job = job();
        if job == 0 {
            return;
        }
        unsafe {
            let h = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
            if !h.is_null() {
                AssignProcessToJobObject(job as _, h);
                CloseHandle(h);
            }
        }
    }
}

#[cfg(unix)]
mod imp {
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};

    fn groups() -> &'static Mutex<HashSet<i32>> {
        static G: OnceLock<Mutex<HashSet<i32>>> = OnceLock::new();
        G.get_or_init(Default::default)
    }

    pub fn prepare(cmd: &mut tokio::process::Command) {
        cmd.process_group(0);
    }

    pub fn adopt(pid: u32) {
        if let Ok(pid) = i32::try_from(pid) {
            groups().lock().unwrap().insert(pid);
        }
    }

    pub fn end(pid: u32) {
        let Ok(pid) = i32::try_from(pid) else { return };
        if pid <= 1 || !groups().lock().unwrap().remove(&pid) {
            return;
        }
        // The group's id is the session's pid, which isn't handed out again
        // while any member of the group is alive.
        unsafe {
            libc::killpg(pid, libc::SIGKILL);
        }
    }

    pub fn end_all() {
        let all: Vec<i32> = groups().lock().unwrap().drain().collect();
        for pid in all.into_iter().filter(|p| *p > 1) {
            unsafe {
                libc::killpg(pid, libc::SIGKILL);
            }
        }
    }
}

#[cfg(windows)]
mod noop {
    pub fn prepare(_cmd: &mut tokio::process::Command) {}
    pub fn end(_pid: u32) {}
    pub fn end_all() {}
}
#[cfg(unix)]
use imp::{end as end_imp, end_all as end_all_imp, prepare as prepare_imp};
#[cfg(windows)]
use noop::{end as end_imp, end_all as end_all_imp, prepare as prepare_imp};

/// Set a command up before it starts so [`adopt`] can tie it to the app.
pub fn prepare(cmd: &mut tokio::process::Command) {
    prepare_imp(cmd)
}

/// Tie a child process (and the processes it starts) to this app's lifetime.
pub fn adopt(pid: u32) {
    imp::adopt(pid)
}

/// The session ended or was stopped: end whatever it started too.
pub fn end(pid: u32) {
    end_imp(pid)
}

/// The app is quitting: end every session's processes.
pub fn end_all() {
    end_all_imp()
}
