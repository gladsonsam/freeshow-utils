//! Everything the app starts dies with it.
//!
//! The webviews are not part of this process: WebView2 runs them in its own
//! `msedgewebview2.exe` children, and ending this process from Task Manager can
//! leave one behind with its window still on a screen. A Windows job object set
//! to kill on close closes that gap - the children join the job as they are
//! created, and Windows ends them all when the last handle to it goes, which
//! happens however this process dies.

#[cfg(target_os = "windows")]
pub fn tie_children_to_this_process() {
    if let Err(error) = join_kill_on_close_job() {
        // the app still works without it, so never refuse to start over this
        eprintln!("could not tie child processes to the app: {error}");
    }
}

#[cfg(not(target_os = "windows"))]
pub fn tie_children_to_this_process() {}

#[cfg(target_os = "windows")]
fn join_kill_on_close_job() -> windows::core::Result<()> {
    use windows::core::PCWSTR;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::GetCurrentProcess;

    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

    // The handle is never closed on purpose: Windows closing it for us, at
    // process exit, is the whole mechanism.
    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null())?;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const _,
            std::mem::size_of_val(&limits) as u32,
        )?;
        AssignProcessToJobObject(job, GetCurrentProcess())
    }
}
