//! The Spaces icon in Windows' notification area (the icons at the bottom right), which keeps Spaces running behind
//! a closed window.
//!
//! On Windows an app ends when its last window closes, and its brain with it: updaters stop, a paired phone loses its
//! computer, work under way is cut. So the window's close button puts it away instead (`kernel::run`), as the red
//! button does on a Mac, and this icon is what is left: a click brings the window back, a right click offers Open and
//! Quit. Quit is the one way to end Spaces. Without the icon (it could not be added) the window closes as before, so
//! Spaces is never running with no way to reach it.
//!
//! The icon belongs to a hidden window of its own, named after the home: a second start of Spaces on the same home
//! finds it by that name and asks it to bring the window back (`raise`), instead of ending because the home is taken.

use std::{
    cell::{Cell, RefCell},
    ffi::c_void,
    path::{Path, PathBuf},
};

use gpui_kit::Window;
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Shell::{NIF_ICON, NIF_INFO, NIF_MESSAGE, NIF_TIP, NIIF_INFO, NIM_ADD, NIM_DELETE, NIM_MODIFY, NIN_BALLOONUSERCLICK, NOTIFYICONDATAW, Shell_NotifyIconW},
            WindowsAndMessaging::{
                AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, FindWindowW, GetCursorPos, GetSystemMetrics, HICON, IDI_APPLICATION, IMAGE_ICON,
                LR_DEFAULTCOLOR, LoadIconW, LoadImageW, MF_SEPARATOR, MF_STRING, PostMessageW, RegisterClassW, RegisterWindowMessageW, SM_CXSMICON, SM_CYSMICON, SW_HIDE,
                SW_SHOW, SetForegroundWindow, ShowWindow, TPM_NONOTIFY, TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenu, WINDOW_STYLE, WM_APP, WM_CONTEXTMENU, WM_LBUTTONUP,
                WM_NULL, WM_RBUTTONUP, WNDCLASSW, WS_EX_TOOLWINDOW,
            },
        },
    },
    core::{HSTRING, PCWSTR, w},
};

/// What the kernel is asked to do: bring the window back, or end Spaces.
pub enum Ask {
    Open,
    Quit,
}

/// The asks, from the icon's window procedure, which runs outside GPUI's own turn: the kernel reads them in one.
pub static ASKS: std::sync::LazyLock<(async_channel::Sender<Ask>, async_channel::Receiver<Ask>)> = std::sync::LazyLock::new(async_channel::unbounded);

const CLASS: PCWSTR = w!("SpacesTray");
/// The icon's mouse messages arrive as this one, the mouse message in its `lparam`.
const NOTIFY: u32 = WM_APP + 1;
/// A second start of Spaces on this home asks for the window (`raise`).
const RAISE: u32 = WM_APP + 2;
const OPEN: usize = 1;
const QUIT: usize = 2;
/// The one icon of the icon's window.
const ICON: u32 = 1;
/// Kept in the home once the person was told where Spaces went, so it is said once and not at every close.
const TOLD: &str = "tray.told";

thread_local! {
    /// The icon's window, while the icon is in the notification area; 0 otherwise.
    static OWNER: Cell<isize> = const { Cell::new(0) };
    /// The message Explorer sends every top-level window when its taskbar starts again, after which icons are gone.
    static TASKBAR: Cell<u32> = const { Cell::new(0) };
    static HOME: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
}

fn ask(ask: Ask) {
    drop(ASKS.0.try_send(ask));
}

/// The name of the icon's window: the home, so each home's Spaces is found by itself.
fn name(home: &Path) -> HSTRING {
    HSTRING::from(home.as_os_str())
}

fn copy(text: &str, into: &mut [u16]) {
    let last = into.len() - 1;
    for (slot, unit) in into[..last].iter_mut().zip(text.encode_utf16()) {
        *slot = unit;
    }
}

/// The record the notification area knows the icon by.
fn record(owner: HWND) -> NOTIFYICONDATAW {
    NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: owner, uID: ICON, ..Default::default() }
}

/// The program's own icon (`build.rs` gives it id 1) at the notification area's size, else the system's plain one.
fn icon() -> HICON {
    // SAFETY: loading a resource of this module; the handle lives as long as the program.
    unsafe {
        let own = GetModuleHandleW(None)
            .ok()
            .and_then(|module| LoadImageW(Some(module.into()), PCWSTR(1 as _), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR).ok());
        match own {
            Some(handle) => HICON(handle.0),
            None => LoadIconW(None, IDI_APPLICATION).unwrap_or_default(),
        }
    }
}

fn add(owner: HWND) -> bool {
    let mut data = record(owner);
    data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    data.uCallbackMessage = NOTIFY;
    data.hIcon = icon();
    copy("Spaces", &mut data.szTip);
    // SAFETY: the record is whole and names a window of this thread.
    unsafe { Shell_NotifyIconW(NIM_ADD, &data).as_bool() }
}

/// Puts the icon in the notification area; false when Windows would not take it. Call it once, on the main thread,
/// once the window is open.
pub fn install(home: &Path) -> bool {
    // SAFETY: a window class and a hidden window of this thread, which live as long as the program.
    let owner = unsafe {
        let Ok(module) = GetModuleHandleW(None) else { return false };
        let class = WNDCLASSW { lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: CLASS, ..Default::default() };
        RegisterClassW(&class);
        TASKBAR.set(RegisterWindowMessageW(w!("TaskbarCreated")));
        // Top-level, not message-only: only those hear `TaskbarCreated` and are found by `FindWindowW`.
        let Ok(owner) = CreateWindowExW(WS_EX_TOOLWINDOW, CLASS, &name(home), WINDOW_STYLE(0), 0, 0, 0, 0, None, None, Some(module.into()), None) else { return false };
        owner
    };
    if !add(owner) {
        return false;
    }
    OWNER.set(owner.0 as isize);
    HOME.with_borrow_mut(|slot| *slot = Some(home.to_owned()));
    true
}

/// Whether the icon is there: only then may the window be put away instead of closed.
pub fn installed() -> bool {
    OWNER.get() != 0
}

/// Takes the icon away, as Spaces ends: Windows leaves a dead program's icon standing until the pointer crosses it.
pub fn remove() {
    let owner = OWNER.replace(0);
    if owner != 0 {
        // SAFETY: the record names the icon this thread added.
        unsafe {
            let _ = Shell_NotifyIconW(NIM_DELETE, &record(HWND(owner as *mut c_void)));
        }
    }
}

/// Asks the Spaces already running on this home for its window; false when none answers.
pub fn raise(home: &Path) -> bool {
    // SAFETY: finding a window by its name and posting it a message without pointers.
    unsafe { FindWindowW(CLASS, &name(home)).is_ok_and(|owner| PostMessageW(Some(owner), RAISE, WPARAM(0), LPARAM(0)).is_ok()) }
}

fn native(window: &Window) -> Option<HWND> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let handle = HasWindowHandle::window_handle(window).ok()?;
    let RawWindowHandle::Win32(handle) = handle.as_raw() else { return None };
    Some(HWND(handle.hwnd.get() as *mut c_void))
}

/// Takes the main window off the screen and the taskbar without closing it, and says once where Spaces went.
pub fn put_away(window: &Window) {
    let Some(native) = native(window) else { return };
    // SAFETY: the window's own handle, on its thread.
    unsafe {
        let _ = ShowWindow(native, SW_HIDE);
    }
    let Some(told) = HOME.with_borrow(|home| home.as_ref().map(|home| home.join(TOLD))) else { return };
    if told.exists() {
        return;
    }
    let mut data = record(HWND(OWNER.get() as *mut c_void));
    data.uFlags = NIF_INFO;
    data.dwInfoFlags = NIIF_INFO;
    copy("Spaces is still running", &mut data.szInfoTitle);
    copy("It keeps working from this icon. Click it to open Spaces, right-click it to quit.", &mut data.szInfo);
    // SAFETY: the record names the icon this thread added.
    if unsafe { Shell_NotifyIconW(NIM_MODIFY, &data).as_bool() } {
        drop(std::fs::write(told, ""));
    }
}

/// Shows the main window again; the kernel then brings it to the front.
pub fn bring_back(window: &Window) {
    if let Some(native) = native(window) {
        // SAFETY: the window's own handle, on its thread.
        unsafe {
            let _ = ShowWindow(native, SW_SHOW);
        }
    }
}

/// The icon's menu, at the pointer.
fn menu(owner: HWND) {
    // SAFETY: a menu made, shown and destroyed here, on the thread of the window it belongs to.
    unsafe {
        let Ok(menu) = CreatePopupMenu() else { return };
        drop(AppendMenuW(menu, MF_STRING, OPEN, w!("Open Spaces")));
        drop(AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null()));
        drop(AppendMenuW(menu, MF_STRING, QUIT, w!("Quit Spaces")));
        let mut at = POINT::default();
        drop(GetCursorPos(&mut at));
        // A menu whose window is not in front does not close on a click elsewhere.
        let _ = SetForegroundWindow(owner);
        let picked = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, at.x, at.y, None, owner, None).0 as usize;
        drop(PostMessageW(Some(owner), WM_NULL, WPARAM(0), LPARAM(0)));
        drop(DestroyMenu(menu));
        match picked {
            OPEN => ask(Ask::Open),
            QUIT => ask(Ask::Quit),
            _ => {}
        }
    }
}

unsafe extern "system" fn procedure(owner: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        NOTIFY => match lparam.0 as u32 {
            WM_LBUTTONUP | NIN_BALLOONUSERCLICK => ask(Ask::Open),
            WM_RBUTTONUP | WM_CONTEXTMENU => menu(owner),
            _ => {}
        },
        RAISE => ask(Ask::Open),
        _ if message != 0 && message == TASKBAR.get() => {
            if installed() {
                add(owner);
            }
        }
        // SAFETY: every other message is the system's to answer.
        _ => return unsafe { DefWindowProcW(owner, message, wparam, lparam) },
    }
    LRESULT(0)
}
