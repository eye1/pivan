use super::files::{read_prompt, search, PromptRead, SearchCatalog, SearchEntry};
use std::cell::RefCell;
use std::path::{Path, PathBuf};

struct Prompts {
    calls: RefCell<Vec<String>>,
    content: Result<&'static str, String>,
}
impl PromptRead for Prompts {
    fn bundled_content(&self, path: &str) -> Result<&'static str, String> {
        self.calls.borrow_mut().push(path.to_string());
        self.content.clone()
    }
}

#[test]
fn fixed_prompt_identity_and_rejection_need_no_workspace_port() {
    let mut io = Prompts {
        calls: RefCell::new(Vec::new()),
        content: Ok("compiled bytes"),
    };
    let result = read_prompt(&io, "guided-create-task".into()).unwrap();
    assert!(!result.content.is_empty());
    assert_eq!(
        result.relative_path,
        "harness-prompts/guided-create-task.md"
    );
    assert_eq!(
        result.path,
        "pivan-bundled://harness-prompts/guided-create-task.md"
    );
    for id in [
        "../escape",
        "",
        "guided-create-task.md",
        "GUIDED-CREATE-TASK",
    ] {
        assert!(read_prompt(&io, id.into())
            .err()
            .unwrap()
            .starts_with("Unknown Pivan bundled"));
    }
    assert_eq!(
        *io.calls.borrow(),
        vec!["harness-prompts/guided-create-task.md"]
    );
    io.content = Err("asset not enrolled; rebuild Pivan".into());
    assert_eq!(
        read_prompt(&io, "guided-create-task".into()).err().unwrap(),
        "asset not enrolled; rebuild Pivan"
    );
}

#[derive(Default)]
struct Search {
    skipped: RefCell<Vec<PathBuf>>,
}
impl SearchCatalog for Search {
    type Entry = (&'static str, bool);
    fn sorted_entries(&self, path: &Path) -> Result<Vec<Self::Entry>, String> {
        if path == Path::new("/workspace") {
            Ok(vec![
                ("/workspace/blocked", true),
                ("/workspace/match.md", false),
                ("/workspace/repos", true),
                ("/workspace/z-match.md", false),
            ])
        } else {
            Err("unreadable".into())
        }
    }
    fn describe(&self, (path, directory): Self::Entry) -> Option<SearchEntry> {
        Some(SearchEntry {
            path: path.into(),
            name: Path::new(path)
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .into(),
            is_directory: directory,
            is_file: !directory,
        })
    }
    fn skipped_directory(&self, path: &Path, _: &str) {
        self.skipped.borrow_mut().push(path.into());
    }
}

#[test]
fn search_retains_partial_results_limits_skip_policy_and_root_errors() {
    let io = Search::default();
    let results = search(&io, Path::new("/workspace"), " MATCH ", Some(500)).unwrap();
    assert_eq!(
        results
            .iter()
            .map(|r| r.relative_path.as_str())
            .collect::<Vec<_>>(),
        vec!["match.md", "z-match.md"]
    );
    assert_eq!(
        &*io.skipped.borrow(),
        &[PathBuf::from("/workspace/blocked")]
    );
    assert_eq!(
        search(&io, Path::new("/workspace"), "match", Some(0))
            .unwrap()
            .len(),
        1
    );
    assert!(search(&io, Path::new("/unreadable"), "match", None).is_err());
    assert!(search(&io, Path::new("/unreadable"), " ", None)
        .unwrap()
        .is_empty());
}
