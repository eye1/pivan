use super::*;
use std::cell::RefCell;
use std::collections::BTreeMap;

struct MemorySource {
    files: RefCell<BTreeMap<PathBuf, String>>,
    aliases: BTreeMap<PathBuf, PathBuf>,
    identity: bool,
}
impl MemorySource {
    fn new() -> Self {
        Self {
            files: RefCell::new([(PathBuf::from("/repos/repo/a.txt"), "before".into())].into()),
            aliases: BTreeMap::new(),
            identity: true,
        }
    }
    fn run(&self, request: SourceRequest) -> Result<serde_json::Value, String> {
        execute(self, request, Path::new("/repos"), Path::new("/trees"))
    }
}
impl SourceAccess for MemorySource {
    fn directory_missing(&self, _: &Path, path: &Path) -> Result<bool, String> {
        if self.aliases.contains_key(path) {
            return Err("alias".into());
        }
        Ok(!self.path_exists(path))
    }
    fn canonical_path(&self, path: &Path) -> Result<PathBuf, String> {
        if let Some(target) = self.aliases.get(path) {
            return Ok(target.clone());
        }
        if self.path_exists(path) {
            Ok(path.into())
        } else {
            Err("missing".into())
        }
    }
    fn path_exists(&self, path: &Path) -> bool {
        self.path_is_directory(path)
            || self.path_is_file(path)
            || (self.identity && path == Path::new("/repos/repo/.git"))
    }
    fn path_is_directory(&self, path: &Path) -> bool {
        ["/repos", "/trees", "/repos/repo"]
            .iter()
            .any(|p| Path::new(p) == path)
    }
    fn path_is_file(&self, path: &Path) -> bool {
        self.files.borrow().contains_key(path)
    }
    fn file_size(&self, path: &Path) -> Result<u64, String> {
        self.read(path, false).map(|s| s.len() as u64)
    }
    fn directories(&self, path: &Path) -> Result<Vec<PathBuf>, String> {
        Ok(if path == Path::new("/repos") {
            vec!["/repos/repo".into()]
        } else {
            vec![]
        })
    }
    fn entries(&self, _: &Path) -> Result<Vec<FileTreeEntry>, String> {
        Ok(self
            .files
            .borrow()
            .keys()
            .map(|p| FileTreeEntry {
                name: p.file_name().unwrap().to_string_lossy().into(),
                path: p.display().to_string(),
                is_file: true,
                is_directory: false,
            })
            .collect())
    }
    fn read(&self, path: &Path, _: bool) -> Result<String, String> {
        self.files
            .borrow()
            .get(path)
            .cloned()
            .ok_or("missing".into())
    }
    fn write(&self, path: &Path, content: &str) -> Result<(), String> {
        self.files.borrow_mut().insert(path.into(), content.into());
        Ok(())
    }
    fn create(&self, path: &Path, _: bool) -> Result<(), String> {
        if self.path_exists(path) {
            return Err("already exists".into());
        }
        self.write(path, "")
    }
    fn delete(&self, _: &Path, path: &Path, _: bool) -> Result<(), String> {
        self.files.borrow_mut().remove(path);
        Ok(())
    }
    fn open(&self, _: &Path) -> Result<(), String> {
        Err("Default app open failed".into())
    }
}

#[test]
fn absence_request_checks_topology_without_granting_checkout_admission() {
    let mut io = MemorySource::new();
    let observe = |checkout: &str| SourceRequest::DirectoryMissing {
        checkout: checkout.into(),
    };
    assert_eq!(io.run(observe("/repos/repo")).unwrap(), false);
    assert_eq!(io.run(observe("/repos/missing")).unwrap(), true);
    assert_eq!(io.run(observe("/trees/missing/task")).unwrap(), true);
    for path in [
        "relative",
        "/foreign/repo",
        "/repos/../missing",
        "/repos/repo/nested",
    ] {
        assert!(io.run(observe(path)).is_err());
    }
    io.identity = false;
    assert_eq!(io.run(observe("/repos/repo")).unwrap(), false);
    assert!(io
        .run(SourceRequest::List {
            checkout: "/repos/repo".into(),
            path: "/repos/repo".into()
        })
        .is_err());
    io.aliases
        .insert("/repos/alias".into(), "/repos/missing".into());
    assert!(io.run(observe("/repos/alias")).is_err());
}

#[test]
fn connected_source_story_has_identical_wire_results_and_fresh_admission() {
    let mut io = MemorySource::new();
    assert_eq!(
        io.run(SourceRequest::Catalog).unwrap(),
        serde_json::from_str::<serde_json::Value>(
            r#"[{"path":"/repos/repo","repository":"repo","name":"repo","kind":"primary"}]"#
        )
        .unwrap()
    );
    let request: SourceRequest = serde_json::from_str(r#"{"operation":"write","checkout":"/repos/repo","path":"/repos/repo/a.txt","content":"saved"}"#).unwrap();
    assert_eq!(io.run(request).unwrap(), serde_json::Value::Null);
    assert_eq!(
        io.run(SourceRequest::Read {
            checkout: "/repos/repo".into(),
            path: "/repos/repo/a.txt".into(),
            image: false
        })
        .unwrap(),
        "saved"
    );
    io.identity = false;
    assert_eq!(
        io.run(SourceRequest::Delete {
            checkout: "/repos/repo".into(),
            path: "/repos/repo/a.txt".into()
        })
        .unwrap_err(),
        "Source checkout is missing, aliased, or not a Git checkout"
    );
    assert_eq!(io.files.borrow()[Path::new("/repos/repo/a.txt")], "saved");
}

#[test]
fn refusals_preserve_content_and_error_precedence() {
    let mut io = MemorySource::new();
    io.aliases
        .insert("/repos/alias".into(), "/repos/repo".into());
    io.aliases
        .insert("/repos/repo/alias.txt".into(), "/repos/repo/a.txt".into());
    for (checkout, path, error) in [
        (
            "relative",
            "/repos/repo/a.txt",
            "Invalid source checkout path",
        ),
        (
            "/repos/repo/nested",
            "/repos/repo/a.txt",
            "Path is not a configured source checkout",
        ),
        (
            "/repos/alias",
            "/repos/repo/a.txt",
            "Source checkout is missing, aliased, or not a Git checkout",
        ),
        (
            "/repos/repo",
            "/outside/a.txt",
            "Path is outside source checkout",
        ),
        (
            "/repos/repo",
            "/repos/repo/../repo/a.txt",
            "Path is outside source checkout",
        ),
        (
            "/repos/repo",
            "/repos/repo",
            "Protected source root or path outside checkout",
        ),
        (
            "/repos/repo",
            "/repos/repo/alias.txt",
            "Source aliases are not supported",
        ),
        (
            "/repos/repo",
            "/repos/repo/missing",
            "Source path unavailable: missing",
        ),
    ] {
        assert_eq!(
            io.run(SourceRequest::Write {
                checkout: checkout.into(),
                path: path.into(),
                content: "bad".into()
            })
            .unwrap_err(),
            error
        );
        assert_eq!(io.files.borrow()[Path::new("/repos/repo/a.txt")], "before");
    }
    assert_eq!(
        io.run(SourceRequest::Open {
            checkout: "/repos/repo".into(),
            path: "/repos/repo/a.txt".into()
        })
        .unwrap_err(),
        "Default app open failed"
    );
    assert_eq!(
        io.run(SourceRequest::Create {
            checkout: "/repos/repo".into(),
            path: "/repos/repo".into(),
            name: "a.txt".into(),
            directory: false
        })
        .unwrap_err(),
        "already exists"
    );
}
