//! A browser has no disk. This keeps one map of path to bytes for the page, filled by the host before the
//! application loads (`memory::insert`), and gives gpui-shell the handful of `cap_std` calls it makes over it.
use std::{
    collections::BTreeMap,
    io,
    path::{Component, Path, PathBuf},
    sync::{Mutex, OnceLock},
};

pub struct AmbientAuthority(());
pub fn ambient_authority() -> AmbientAuthority {
    AmbientAuthority(())
}

pub mod memory {
    use super::*;

    fn files() -> &'static Mutex<BTreeMap<PathBuf, Vec<u8>>> {
        static FILES: OnceLock<Mutex<BTreeMap<PathBuf, Vec<u8>>>> = OnceLock::new();
        FILES.get_or_init(Default::default)
    }

    pub fn normalize(path: &Path) -> PathBuf {
        let mut out = PathBuf::from("/");
        for part in path.components() {
            match part {
                Component::ParentDir => {
                    out.pop();
                }
                Component::Normal(name) => out.push(name),
                _ => {}
            }
        }
        out
    }

    pub fn insert(path: impl AsRef<Path>, bytes: Vec<u8>) {
        files().lock().unwrap().insert(normalize(path.as_ref()), bytes);
    }
    pub fn remove(path: &Path) -> bool {
        files().lock().unwrap().remove(&normalize(path)).is_some()
    }
    pub fn read(path: &Path) -> Option<Vec<u8>> {
        files().lock().unwrap().get(&normalize(path)).cloned()
    }
    pub fn is_file(path: &Path) -> bool {
        files().lock().unwrap().contains_key(&normalize(path))
    }
    pub fn is_dir(path: &Path) -> bool {
        let path = normalize(path);
        path == Path::new("/") || files().lock().unwrap().keys().any(|key| key != &path && key.starts_with(&path))
    }
    /// The names directly inside a directory, each with whether it is a directory itself.
    pub fn list(path: &Path) -> Vec<(String, bool)> {
        let path = normalize(path);
        let mut names: BTreeMap<String, bool> = BTreeMap::new();
        for key in files().lock().unwrap().keys() {
            if let Ok(rest) = key.strip_prefix(&path) {
                let mut parts = rest.components();
                if let Some(Component::Normal(first)) = parts.next() {
                    let deeper = parts.next().is_some();
                    let entry = names.entry(first.to_string_lossy().into_owned()).or_insert(false);
                    *entry = *entry || deeper;
                }
            }
        }
        names.into_iter().collect()
    }
}

fn missing() -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, "no such file")
}
fn refused() -> io::Error {
    io::Error::new(io::ErrorKind::Unsupported, "not available in a browser")
}

pub mod time {
    #[derive(Clone, Copy)]
    pub struct SystemTime(pub(crate) std::time::SystemTime);
    impl SystemTime {
        pub fn into_std(self) -> std::time::SystemTime {
            self.0
        }
    }
}

pub mod fs {
    use super::*;

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct FileType {
        dir: bool,
    }
    impl FileType {
        pub fn is_file(&self) -> bool {
            !self.dir
        }
        pub fn is_dir(&self) -> bool {
            self.dir
        }
        pub fn is_symlink(&self) -> bool {
            false
        }
    }

    pub struct Permissions;
    impl Permissions {
        pub fn readonly(&self) -> bool {
            false
        }
    }

    pub struct Metadata {
        dir: bool,
        len: u64,
    }
    impl Metadata {
        pub fn file_type(&self) -> FileType {
            FileType { dir: self.dir }
        }
        pub fn len(&self) -> u64 {
            self.len
        }
        pub fn is_dir(&self) -> bool {
            self.dir
        }
        pub fn is_file(&self) -> bool {
            !self.dir
        }
        pub fn permissions(&self) -> Permissions {
            Permissions
        }
        pub fn modified(&self) -> io::Result<time::SystemTime> {
            Ok(time::SystemTime(std::time::UNIX_EPOCH))
        }
        pub fn accessed(&self) -> io::Result<time::SystemTime> {
            self.modified()
        }
        pub fn created(&self) -> io::Result<time::SystemTime> {
            self.modified()
        }
    }

    pub struct File(io::Cursor<Vec<u8>>);
    impl File {
        pub fn metadata(&self) -> io::Result<Metadata> {
            Ok(Metadata { dir: false, len: self.0.get_ref().len() as u64 })
        }
    }
    impl io::Read for File {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            self.0.read(buffer)
        }
    }

    pub struct DirEntry {
        name: String,
        dir: bool,
    }
    impl DirEntry {
        pub fn file_name(&self) -> std::ffi::OsString {
            self.name.clone().into()
        }
        pub fn file_type(&self) -> io::Result<FileType> {
            Ok(FileType { dir: self.dir })
        }
    }

    #[derive(Debug)]
    pub struct Dir {
        root: PathBuf,
    }
    impl Dir {
        pub fn open_ambient_dir(path: impl AsRef<Path>, _: AmbientAuthority) -> io::Result<Self> {
            let root = memory::normalize(path.as_ref());
            if memory::is_dir(&root) { Ok(Self { root }) } else { Err(missing()) }
        }
        fn at(&self, path: impl AsRef<Path>) -> PathBuf {
            memory::normalize(&self.root.join(path.as_ref()))
        }
        pub fn open(&self, path: impl AsRef<Path>) -> io::Result<File> {
            memory::read(&self.at(path)).map(|bytes| File(io::Cursor::new(bytes))).ok_or_else(missing)
        }
        pub fn read_dir(&self, path: impl AsRef<Path>) -> io::Result<std::vec::IntoIter<io::Result<DirEntry>>> {
            let at = self.at(path);
            if !memory::is_dir(&at) {
                return Err(missing());
            }
            let entries: Vec<io::Result<DirEntry>> =
                memory::list(&at).into_iter().map(|(name, dir)| Ok(DirEntry { name, dir })).collect();
            Ok(entries.into_iter())
        }
        pub fn write(&self, path: impl AsRef<Path>, contents: impl AsRef<[u8]>) -> io::Result<()> {
            memory::insert(self.at(path), contents.as_ref().to_vec());
            Ok(())
        }
        pub fn try_exists(&self, path: impl AsRef<Path>) -> io::Result<bool> {
            let at = self.at(path);
            Ok(memory::is_file(&at) || memory::is_dir(&at))
        }
        pub fn remove_file(&self, path: impl AsRef<Path>) -> io::Result<()> {
            if memory::remove(&self.at(path)) { Ok(()) } else { Err(missing()) }
        }
        pub fn remove_dir(&self, _: impl AsRef<Path>) -> io::Result<()> {
            Err(refused())
        }
        pub fn create_dir(&self, _: impl AsRef<Path>) -> io::Result<()> {
            Ok(())
        }
        pub fn create_dir_all(&self, _: impl AsRef<Path>) -> io::Result<()> {
            Ok(())
        }
        pub fn metadata(&self, path: impl AsRef<Path>) -> io::Result<Metadata> {
            let at = self.at(path);
            if let Some(bytes) = memory::read(&at) {
                Ok(Metadata { dir: false, len: bytes.len() as u64 })
            } else if memory::is_dir(&at) {
                Ok(Metadata { dir: true, len: 0 })
            } else {
                Err(missing())
            }
        }
        pub fn symlink_metadata(&self, path: impl AsRef<Path>) -> io::Result<Metadata> {
            self.metadata(path)
        }
        pub fn read_link_contents(&self, _: impl AsRef<Path>) -> io::Result<PathBuf> {
            Err(refused())
        }
        pub fn rename(&self, from: impl AsRef<Path>, to_dir: &Dir, to: impl AsRef<Path>) -> io::Result<()> {
            let bytes = memory::read(&self.at(&from)).ok_or_else(missing)?;
            memory::remove(&self.at(from));
            memory::insert(to_dir.at(to), bytes);
            Ok(())
        }
    }
}
