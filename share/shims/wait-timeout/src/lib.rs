//! Spike shim: a browser starts no programs.
pub trait ChildExt {
    fn wait_timeout(&mut self, timeout: std::time::Duration) -> std::io::Result<Option<std::process::ExitStatus>>;
}
impl ChildExt for std::process::Child {
    fn wait_timeout(&mut self, _: std::time::Duration) -> std::io::Result<Option<std::process::ExitStatus>> {
        Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "not available in a browser"))
    }
}
