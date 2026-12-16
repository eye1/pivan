use super::category::{ByCategory, ScanCategory};
use std::path::PathBuf;

pub(super) struct Unit<F> {
    pub(super) root: Option<PathBuf>,
    pub(super) started: bool,
    pub(super) done: bool,
    pub(super) frames: Vec<F>,
}
impl<F> Unit<F> {
    pub(super) fn finished() -> Self {
        Self {
            root: None,
            started: true,
            done: true,
            frames: vec![],
        }
    }
}
pub(super) struct Units<F> {
    slots: ByCategory<Unit<F>>,
    populated: bool,
}
impl<F> Default for Units<F> {
    fn default() -> Self {
        Self::cleared()
    }
}
impl<F> Units<F> {
    pub(super) fn cleared() -> Self {
        Self {
            slots: ByCategory::from_fn(|_| Unit::finished()),
            populated: false,
        }
    }
    pub(super) fn armed(f: impl FnMut(ScanCategory) -> Unit<F>) -> Self {
        Self {
            slots: ByCategory::from_fn(f),
            populated: true,
        }
    }
    pub(super) fn finished() -> Self {
        Self {
            populated: true,
            ..Self::cleared()
        }
    }
    pub(super) fn is_empty(&self) -> bool {
        !self.populated
    }
    pub(super) fn clear(&mut self) {
        *self = Self::cleared();
    }
    pub(super) fn categories(&self) -> impl Iterator<Item = ScanCategory> {
        let populated = self.populated;
        ScanCategory::SWEEP.into_iter().filter(move |_| populated)
    }
    pub(super) fn unit(&self, category: ScanCategory) -> Option<&Unit<F>> {
        self.populated.then(|| &self.slots[category])
    }
    pub(super) fn entries(&self) -> impl Iterator<Item = (ScanCategory, &Unit<F>)> {
        self.categories().map(|c| (c, &self.slots[c]))
    }
    pub(super) fn iter(&self) -> impl Iterator<Item = &Unit<F>> {
        self.entries().map(|(_, unit)| unit)
    }
}
impl<F> std::ops::Index<ScanCategory> for Units<F> {
    type Output = Unit<F>;
    fn index(&self, category: ScanCategory) -> &Unit<F> {
        &self.slots[category.unit_owner()]
    }
}
impl<F> std::ops::IndexMut<ScanCategory> for Units<F> {
    fn index_mut(&mut self, category: ScanCategory) -> &mut Unit<F> {
        &mut self.slots[category.unit_owner()]
    }
}
