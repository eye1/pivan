use super::*;

impl PromptImages {
    pub(crate) fn source_paths(&self) -> Vec<String> {
        self.0
            .iter()
            .flat_map(|batch| batch.manifest().iter().map(|image| image.temp_path.clone()))
            .collect()
    }
}
