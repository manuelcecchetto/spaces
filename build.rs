//! On Windows: the program's icon in Explorer and the taskbar, and its name and version. Its manifest (per-monitor
//! DPI, the modern common controls) is gpui-fast-platform's own; a second one fails the link (CVT1100). Nothing on
//! a Mac or a phone.

fn main() {
    println!("cargo:rerun-if-changed=assets/windows");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    #[cfg(windows)]
    {
        let mut resource = winresource::WindowsResource::new();
        resource
            .set_icon("assets/windows/spaces.ico")
            .set("ProductName", "Spaces")
            .set("FileDescription", "Spaces")
            .set("CompanyName", "Spaces");
        resource.compile().expect("the Windows resources compile");
    }
}
