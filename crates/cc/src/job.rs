//! Make child processes die with the app.
//!
//! On Windows every session process is put in one job object that kills its
//! members when the app exits, crashes or is closed from Task Manager, so no
//! stray `claude` or `node` keeps running and holds files open. Elsewhere this
//! is a no-op: sessions are killed on drop and on exit.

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

#[cfg(not(windows))]
mod imp {
    pub fn adopt(_pid: u32) {}
}

/// Tie a child process (and the processes it starts) to this app's lifetime.
pub fn adopt(pid: u32) {
    imp::adopt(pid)
}
