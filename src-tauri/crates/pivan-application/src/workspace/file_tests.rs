use super::files::{read_prompt, search, PromptRead, SearchCatalog, SearchEntry};
use std::cell::RefCell;
use std::path::{Path, PathBuf};

struct Prompts {
    size: u64,
    content: Result<String, String>,
}
impl PromptRead for Prompts {
    fn selected_root(&self) -> Result<PathBuf, String> {
        Ok("/workspace".into())
    }
    fn resolve_inside_workspace(&self, path: &Path, _: &Path) -> Result<PathBuf, String> {
        Ok(path.into())
    }
    fn resolve_prompt_folder(&self, path: &Path) -> Result<PathBuf, String> {
        Ok(path.into())
    }
    fn prompt_is_file(&self, _: &Path) -> bool {
        true
    }
    fn prompt_size(&self, _: &Path, _: &str, _: &str) -> Result<u64, String> {
        Ok(self.size)
    }
    fn read_prompt(&self, _: &Path, _: &str, _: &str) -> Result<String, String> {
        self.content.clone()
    }
}

#[test]
fn fixed_prompt_identity_limit_and_read_failure_are_application_outcomes() {
    let mut io = Prompts {
        size: 256 * 1024,
        content: Ok("exact bytes".into()),
    };
    let result = read_prompt(&io, "guided-create-task".into()).unwrap();
    assert_eq!(result.content, "exact bytes");
    assert_eq!(
        result.relative_path,
        ".agents/prompts/guided-create-task.md"
    );
    assert!(read_prompt(&io, "../escape".into())
        .err()
        .unwrap()
        .starts_with("Unknown Pivan"));
    io.size += 1;
    assert!(read_prompt(&io, "guided-create-task".into())
        .err()
        .unwrap()
        .contains("too large"));
    io.size = 0;
    io.content = Err("missing prompt read".into());
    assert_eq!(
        read_prompt(&io, "guided-create-task".into()).err().unwrap(),
        "missing prompt read"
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
