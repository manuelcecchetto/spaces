//! Where an application's own files are read from: the disk, or in a browser (which has none) the map of files
//! the host filled before loading it (`cap_std::memory` in the web build's stand-in for cap-std).
use std::path::{Path, PathBuf};

#[cfg(not(target_family = "wasm"))]
mod place {
    use super::*;
    pub fn is_file(path: &Path) -> bool {
        path.is_file()
    }
    pub fn exists(path: &Path) -> bool {
        path.exists()
    }
    pub fn canonicalize(path: &Path) -> std::io::Result<PathBuf> {
        path.canonicalize()
    }
    pub fn read(path: &Path) -> std::io::Result<Vec<u8>> {
        std::fs::read(path)
    }
}

#[cfg(target_family = "wasm")]
mod place {
    use super::*;
    use cap_std::memory;
    pub fn is_file(path: &Path) -> bool {
        memory::is_file(path)
    }
    pub fn exists(path: &Path) -> bool {
        memory::is_file(path) || memory::is_dir(path)
    }
    pub fn canonicalize(path: &Path) -> std::io::Result<PathBuf> {
        if exists(path) { Ok(memory::normalize(path)) } else { Err(std::io::ErrorKind::NotFound.into()) }
    }
    pub fn read(path: &Path) -> std::io::Result<Vec<u8>> {
        memory::read(path).ok_or_else(|| std::io::ErrorKind::NotFound.into())
    }
}

pub(crate) use place::*;
