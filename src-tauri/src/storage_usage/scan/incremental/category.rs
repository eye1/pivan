use serde::{Deserialize, Serialize};
use std::ops::{Index, IndexMut};

#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(try_from = "u8", into = "u8")]
#[repr(u8)]
pub(in super::super::super) enum ScanCategory {
    #[default]
    MainRepos,
    Worktrees,
    TaskFiles,
    Artifacts,
    DisposableScratch,
    OtherScratch,
}
impl ScanCategory {
    pub(in super::super::super) const ALL: [Self; 6] = [
        Self::MainRepos,
        Self::Worktrees,
        Self::TaskFiles,
        Self::Artifacts,
        Self::DisposableScratch,
        Self::OtherScratch,
    ];
    pub(in super::super::super) const SWEEP: [Self; 5] = [
        Self::MainRepos,
        Self::Worktrees,
        Self::TaskFiles,
        Self::Artifacts,
        Self::OtherScratch,
    ];
    pub(in super::super::super) fn unit_owner(self) -> Self {
        self.disposable_parent().unwrap_or(self)
    }
    fn disposable_parent(self) -> Option<Self> {
        (self == Self::DisposableScratch).then_some(Self::OtherScratch)
    }
    pub(in super::super::super) fn checkout_levels(self) -> usize {
        match self {
            Self::MainRepos => 1,
            Self::Worktrees => 2,
            Self::TaskFiles | Self::Artifacts | Self::DisposableScratch | Self::OtherScratch => 0,
        }
    }
    pub(in super::super::super) fn is_shallow(self) -> bool {
        self < Self::DisposableScratch
    }
    pub(in super::super::super) fn disposable_child(self) -> Option<Self> {
        (self == Self::OtherScratch).then_some(Self::DisposableScratch)
    }
    pub(in super::super::super) fn next_unit(self) -> Self {
        Self::SWEEP
            .into_iter()
            .find(|unit| *unit > self)
            .unwrap_or(Self::MainRepos)
    }
}
impl TryFrom<u8> for ScanCategory {
    type Error = &'static str;
    fn try_from(byte: u8) -> Result<Self, Self::Error> {
        Self::ALL
            .get(usize::from(byte))
            .copied()
            .ok_or("cache-invalid")
    }
}
impl From<ScanCategory> for u8 {
    fn from(category: ScanCategory) -> Self {
        category as u8
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub(in super::super::super) struct ByCategory<T>([T; 6]);
impl<T> ByCategory<T> {
    pub(in super::super::super) fn from_fn(f: impl FnMut(ScanCategory) -> T) -> Self {
        Self(ScanCategory::ALL.map(f))
    }
    pub(in super::super::super) fn iter(&self) -> std::slice::Iter<'_, T> {
        self.0.iter()
    }
    pub(in super::super::super) fn iter_mut(&mut self) -> std::slice::IterMut<'_, T> {
        self.0.iter_mut()
    }
    pub(in super::super::super) fn entries(&self) -> impl Iterator<Item = (ScanCategory, &T)> {
        ScanCategory::ALL.into_iter().zip(self.0.iter())
    }
    pub(in super::super::super) fn entries_mut(
        &mut self,
    ) -> impl Iterator<Item = (ScanCategory, &mut T)> {
        ScanCategory::ALL.into_iter().zip(self.0.iter_mut())
    }
}
impl<T> IntoIterator for ByCategory<T> {
    type Item = T;
    type IntoIter = std::array::IntoIter<T, 6>;
    fn into_iter(self) -> Self::IntoIter {
        self.0.into_iter()
    }
}
impl<T> Index<ScanCategory> for ByCategory<T> {
    type Output = T;
    fn index(&self, category: ScanCategory) -> &T {
        let [repos, worktrees, tasks, artifacts, disposable, other] = &self.0;
        match category {
            ScanCategory::MainRepos => repos,
            ScanCategory::Worktrees => worktrees,
            ScanCategory::TaskFiles => tasks,
            ScanCategory::Artifacts => artifacts,
            ScanCategory::DisposableScratch => disposable,
            ScanCategory::OtherScratch => other,
        }
    }
}
impl<T> IndexMut<ScanCategory> for ByCategory<T> {
    fn index_mut(&mut self, category: ScanCategory) -> &mut T {
        let [repos, worktrees, tasks, artifacts, disposable, other] = &mut self.0;
        match category {
            ScanCategory::MainRepos => repos,
            ScanCategory::Worktrees => worktrees,
            ScanCategory::TaskFiles => tasks,
            ScanCategory::Artifacts => artifacts,
            ScanCategory::DisposableScratch => disposable,
            ScanCategory::OtherScratch => other,
        }
    }
}
#[cfg(test)]
mod tests;
