//! Spike shim: a browser has no files to lock.
pub trait FileExt {
    fn try_lock_exclusive(&self) -> std::io::Result<()>;
    fn unlock(&self) -> std::io::Result<()>;
}
impl FileExt for std::fs::File {
    fn try_lock_exclusive(&self) -> std::io::Result<()> {
        Ok(())
    }
    fn unlock(&self) -> std::io::Result<()> {
        Ok(())
    }
}
