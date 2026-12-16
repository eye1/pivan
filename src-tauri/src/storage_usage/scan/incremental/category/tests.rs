use super::*;

impl<T> From<[T; 6]> for ByCategory<T> {
    fn from(items: [T; 6]) -> Self {
        Self(items)
    }
}
impl<T> AsRef<[T]> for ByCategory<T> {
    fn as_ref(&self) -> &[T] {
        &self.0
    }
}
impl<T> Index<usize> for ByCategory<T> {
    type Output = T;
    fn index(&self, i: usize) -> &T {
        &self.0[i]
    }
}
impl<T> IndexMut<usize> for ByCategory<T> {
    fn index_mut(&mut self, i: usize) -> &mut T {
        &mut self.0[i]
    }
}
impl<T: PartialEq> PartialEq<[T; 6]> for ByCategory<T> {
    fn eq(&self, other: &[T; 6]) -> bool {
        self.0 == *other
    }
}

#[test]
fn every_valid_byte_round_trips_and_others_are_cache_invalid() {
    for byte in 0..=5u8 {
        let category = ScanCategory::try_from(byte).unwrap();
        assert_eq!(u8::from(category), byte);
        assert_eq!(ScanCategory::ALL[usize::from(byte)], category);
    }
    for byte in [6, 7, 100, 255] {
        assert_eq!(ScanCategory::try_from(byte), Err("cache-invalid"));
    }
}

#[test]
fn order_and_scratch_pairing_match_the_numbering() {
    assert!(ScanCategory::ALL.windows(2).all(|w| w[0] < w[1]));
    assert!(ScanCategory::MainRepos <= ScanCategory::Worktrees);
    assert!(ScanCategory::TaskFiles >= ScanCategory::TaskFiles);
    assert_eq!(
        ScanCategory::OtherScratch.disposable_child(),
        Some(ScanCategory::DisposableScratch)
    );
    assert!(ScanCategory::ALL
        .into_iter()
        .filter(|c| *c != ScanCategory::OtherScratch)
        .all(|c| c.disposable_child().is_none()));
    assert_eq!(
        ScanCategory::DisposableScratch.unit_owner(),
        ScanCategory::OtherScratch
    );
    let mut next = ScanCategory::MainRepos;
    let visited: Vec<_> = (0..10)
        .map(|_| {
            let current = next;
            next = next.next_unit();
            current
        })
        .collect();
    let sweep: Vec<_> = ScanCategory::SWEEP.into_iter().cycle().take(10).collect();
    assert_eq!(visited, sweep);
}
