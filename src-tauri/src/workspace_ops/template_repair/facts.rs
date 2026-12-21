use super::git::Revision;
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RevisionFact {
    commit: String,
    content: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FileFacts {
    pub(super) app_content: usize,
    pub(super) workspace_content: Option<usize>,
    pub(super) source_content: Option<usize>,
    pub(super) workspace_history: Option<Vec<RevisionFact>>,
    pub(super) source_history: Option<Vec<RevisionFact>>,
}

#[derive(Default)]
struct ContentIds<'a>(Vec<&'a [u8]>);

impl<'a> ContentIds<'a> {
    fn id(&mut self, bytes: &'a [u8]) -> usize {
        if let Some(position) = self.0.iter().position(|known| *known == bytes) {
            position + 1
        } else {
            self.0.push(bytes);
            self.0.len()
        }
    }

    fn history(&mut self, revisions: &'a [Revision]) -> Vec<RevisionFact> {
        revisions
            .iter()
            .map(|revision| RevisionFact {
                commit: revision.commit.clone(),
                content: self.id(&revision.bytes),
            })
            .collect()
    }
}

impl FileFacts {
    pub(super) fn observe(
        app: &[u8],
        workspace: Option<&[u8]>,
        source: Option<&[u8]>,
        workspace_history: Option<&[Revision]>,
        source_history: Option<&[Revision]>,
    ) -> Self {
        let mut contents = ContentIds::default();
        Self {
            app_content: contents.id(app),
            workspace_content: workspace.map(|bytes| contents.id(bytes)),
            source_content: source.map(|bytes| contents.id(bytes)),
            workspace_history: workspace_history.map(|history| contents.history(history)),
            source_history: source_history.map(|history| contents.history(history)),
        }
    }
}
