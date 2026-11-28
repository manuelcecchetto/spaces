extern crate webview2_com_sys;
pub use webview2_com_sys::Microsoft;

#[macro_use]
extern crate webview2_com_macros;

mod callback;
mod options;
mod pwstr;

use std::{fmt, sync::mpsc};

use windows::{
    core::HRESULT,
    Win32::UI::WindowsAndMessaging::{self, MSG},
};

pub use callback::*;
pub use options::*;
pub use pwstr::*;

#[derive(Debug)]
pub enum Error {
    WindowsError(windows::core::Error),
    CallbackError(String),
    TaskCanceled,
    SendError,
}

impl std::error::Error for Error {}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

impl From<windows::core::Error> for Error {
    fn from(err: windows::core::Error) -> Self {
        Self::WindowsError(err)
    }
}

impl From<HRESULT> for Error {
    fn from(err: HRESULT) -> Self {
        Self::WindowsError(windows::core::Error::from(err))
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// The WebView2 threading model runs everything on the UI thread, including callbacks which it triggers
/// with `PostMessage`, and we're using this here because it's waiting for some async operations in WebView2
/// to finish before starting the main message loop. As long as there are no pending results in `rx`, it
/// will pump Window messages and check for a result after each message is dispatched.
///
/// `GetMessage` is a blocking call, so if we want to send results from another thread, senders from other
/// threads should "kick" the message loop after sending the result by calling `PostThreadMessage` with an
/// ignorable/unhandled message such as `WM_APP`.
///
/// Patched for Spaces (vendor/webview2-com/PATCH.md): messages an application posted to itself (`WM_USER` and above,
/// such as GPUI's "a task is ready" and "close a window") are held back while it waits, and posted again once the
/// result is in. Dispatching them here ran the application's work inside the call that is creating the webview,
/// while the application was busy with it, and GPUI panicked on the second borrow of its state.
/// A message GPUI posted to one of its own windows (class `GpuiFast::…`): its work, which must not run inside the wait.
/// WebView2's own messages, in the same numeric ranges, go to its windows and are dispatched as before.
fn gpui_message(msg: &MSG) -> bool {
    if msg.message < WindowsAndMessaging::WM_USER || msg.message >= 0xC000 || msg.hwnd.is_invalid() {
        return false;
    }
    let mut name = [0u16; 64];
    let length = unsafe { WindowsAndMessaging::GetClassNameW(msg.hwnd, &mut name) };
    length > 0 && String::from_utf16_lossy(&name[..length as usize]).starts_with("GpuiFast::")
}

pub fn wait_with_pump<T>(rx: mpsc::Receiver<T>) -> Result<T> {
    let mut msg = MSG::default();
    let mut held: Vec<MSG> = Vec::new();
    let repost = |held: &mut Vec<MSG>| {
        for message in held.drain(..) {
            unsafe {
                let _ = WindowsAndMessaging::PostMessageW(Some(message.hwnd), message.message, message.wParam, message.lParam);
            }
        }
    };

    loop {
        if let Ok(result) = rx.try_recv() {
            repost(&mut held);
            return Ok(result);
        }

        unsafe {
            match WindowsAndMessaging::GetMessageW(&mut msg, None, 0, 0).0 {
                -1 => {
                    repost(&mut held);
                    return Err(windows::core::Error::from_win32().into());
                }
                0 => {
                    repost(&mut held);
                    return Err(Error::TaskCanceled);
                }
                _ if gpui_message(&msg) => held.push(msg),
                _ => {
                    let _ = WindowsAndMessaging::TranslateMessage(&msg);
                    WindowsAndMessaging::DispatchMessageW(&msg);
                }
            }
        }
    }
}
