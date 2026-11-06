//! Transactional root samples. Totals are always derived from memberships, never
//! updated by subtracting a possibly different historical allocation sample.
use super::{Node, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::{Deref, DerefMut};
use std::rc::Rc;
use std::sync::Arc;

pub(super) const MAX_ROOTS: usize = 4096;
pub(super) const MAX_ROOT_PATH_BYTES: usize = 2 * 1024 * 1024;
pub(super) const MAX_MEMBERSHIPS: usize = 131_072;
pub(super) const MAX_IDENTITIES: usize = 65_536;
pub(super) const MAX_DIRECTORY_IDS: usize = 262_144;

#[derive(Default)]
pub(in super::super) struct DirectorySet {
    set: HashSet<(u64, u64)>,
    lease: Option<(Rc<RefCell<DirectoryIndex>>, Arc<str>)>,
}
impl DirectorySet {
    pub(in super::super) fn bound(index: Rc<RefCell<DirectoryIndex>>, key: Arc<str>) -> Self {
        Self {
            set: HashSet::new(),
            lease: Some((index, key)),
        }
    }
    pub(in super::super) fn stage(&self, id: (u64, u64)) -> Result<(), &'static str> {
        if let Some((index, key)) = &self.lease {
            index.borrow_mut().stage(key, id)?;
        }
        Ok(())
    }
    pub(in super::super) fn clear(&mut self) {
        if let Some((index, key)) = &self.lease {
            index.borrow_mut().unstage(key, self.set.iter().copied());
        }
        self.set.clear();
    }
}
impl Drop for DirectorySet {
    fn drop(&mut self) {
        self.clear();
    }
}
impl Deref for DirectorySet {
    type Target = HashSet<(u64, u64)>;
    fn deref(&self) -> &Self::Target {
        &self.set
    }
}
impl DerefMut for DirectorySet {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.set
    }
}

#[derive(Default)]
pub(in super::super) struct DirectoryIndex {
    owners: HashMap<(u64, u64), DirectoryOwner>,
    committed: usize,
    staged: usize,
}
struct DirectoryOwner {
    key: Arc<str>,
    committed: bool,
    staged: bool,
}
impl DirectoryIndex {
    pub(in super::super) fn stage(
        &mut self,
        key: &Arc<str>,
        id: (u64, u64),
    ) -> Result<(), &'static str> {
        if self.staged >= MAX_DIRECTORY_IDS {
            return Err("resource-bound");
        }
        if self
            .owners
            .get(&id)
            .is_some_and(|owner| owner.key.as_ref() != key.as_ref())
        {
            return Err("overlapping-root");
        }
        self.owners.try_reserve(1).map_err(|_| "resource-bound")?;
        let owner = self.owners.entry(id).or_insert_with(|| DirectoryOwner {
            key: key.clone(),
            committed: false,
            staged: false,
        });
        if owner.staged {
            return Err("unsafe-or-unreadable");
        }
        owner.staged = true;
        self.staged += 1;
        Ok(())
    }
    pub(in super::super) fn unstage(
        &mut self,
        key: &str,
        ids: impl IntoIterator<Item = (u64, u64)>,
    ) {
        for id in ids {
            let remove = if let Some(owner) = self.owners.get_mut(&id) {
                if owner.key.as_ref() != key {
                    continue;
                }
                if owner.staged {
                    owner.staged = false;
                    self.staged -= 1;
                }
                !owner.committed
            } else {
                false
            };
            if remove {
                self.owners.remove(&id);
            }
        }
    }
    pub(super) fn prepare(
        &mut self,
        key: &str,
        old: &[(u64, u64)],
        new: &[(u64, u64)],
    ) -> Result<(), &'static str> {
        if self
            .committed
            .saturating_sub(old.len())
            .saturating_add(new.len())
            > MAX_DIRECTORY_IDS
        {
            return Err("resource-bound");
        }
        if new.iter().any(|id| {
            self.owners
                .get(id)
                .is_some_and(|owner| owner.key.as_ref() != key)
        }) {
            return Err("overlapping-root");
        }
        let additional = new
            .iter()
            .filter(|id| !self.owners.contains_key(id))
            .count();
        self.owners
            .try_reserve(additional)
            .map_err(|_| "resource-bound")?;
        Ok(())
    }
    pub(super) fn replace(
        &mut self,
        key: &str,
        old: &[(u64, u64)],
        new: &[(u64, u64)],
    ) -> Result<(), &'static str> {
        self.prepare(key, old, new)?;
        self.apply(key, old, new);
        Ok(())
    }
    pub(super) fn apply(&mut self, key: &str, old: &[(u64, u64)], new: &[(u64, u64)]) {
        self.remove(key, old);
        let key: Arc<str> = Arc::from(key);
        for id in new {
            let owner = self.owners.entry(*id).or_insert_with(|| DirectoryOwner {
                key: key.clone(),
                committed: false,
                staged: false,
            });
            if !owner.committed {
                owner.committed = true;
                self.committed += 1;
            }
        }
    }
    pub(super) fn remove(&mut self, key: &str, ids: &[(u64, u64)]) {
        for id in ids {
            let remove = if let Some(owner) = self.owners.get_mut(id) {
                if owner.key.as_ref() != key {
                    continue;
                }
                if owner.committed {
                    owner.committed = false;
                    self.committed -= 1;
                }
                !owner.staged
            } else {
                false
            };
            if remove {
                self.owners.remove(id);
            }
        }
    }
}

#[derive(Default)]
pub(in super::super) struct SharedRecognition {
    refs: HashMap<(u64, u64), SharedRefs>,
    staged_memberships: usize,
}
#[derive(Default)]
struct SharedRefs {
    committed: usize,
    staged: usize,
}
impl SharedRecognition {
    fn stage(&mut self, id: (u64, u64)) -> Result<(), &'static str> {
        if self.staged_memberships >= MAX_IDENTITIES {
            return Err("resource-bound");
        }
        self.refs.try_reserve(1).map_err(|_| "resource-bound")?;
        self.refs.entry(id).or_default().staged += 1;
        self.staged_memberships += 1;
        Ok(())
    }
    fn unstage(&mut self, ids: impl IntoIterator<Item = (u64, u64)>) {
        for id in ids {
            let remove = if let Some(r) = self.refs.get_mut(&id) {
                if r.staged > 0 {
                    r.staged -= 1;
                    self.staged_memberships -= 1;
                }
                r.staged == 0 && r.committed == 0
            } else {
                false
            };
            if remove {
                self.refs.remove(&id);
            }
        }
    }
    pub(super) fn prepare(&mut self, new: &[Membership]) -> Result<(), &'static str> {
        // Prospective committed identity/membership caps are proved by aggregate
        // before either index changes. Reserve before the transactional apply.
        let additional = new
            .iter()
            .filter(|m| !self.refs.contains_key(&m.node.identity()))
            .count();
        self.refs
            .try_reserve(additional)
            .map_err(|_| "resource-bound")?;
        Ok(())
    }
    pub(super) fn apply(&mut self, old: &[Membership], new: &[Membership]) {
        self.remove(old);
        for m in new {
            self.refs.entry(m.node.identity()).or_default().committed += 1;
        }
    }
    pub(super) fn remove(&mut self, old: &[Membership]) {
        for m in old {
            let id = m.node.identity();
            let remove = if let Some(r) = self.refs.get_mut(&id) {
                if r.committed > 0 {
                    r.committed -= 1;
                }
                r.committed == 0 && r.staged == 0
            } else {
                false
            };
            if remove {
                self.refs.remove(&id);
            }
        }
    }
}
#[derive(Default)]
pub(in super::super) struct SharedMap {
    map: HashMap<(u64, u64), super::super::Shared>,
    recognition: Option<Rc<RefCell<SharedRecognition>>>,
}
impl SharedMap {
    pub(in super::super) fn bound(recognition: Rc<RefCell<SharedRecognition>>) -> Self {
        Self {
            map: HashMap::new(),
            recognition: Some(recognition),
        }
    }
    pub(in super::super) fn known(&self, id: (u64, u64)) -> bool {
        self.map.contains_key(&id)
            || self
                .recognition
                .as_ref()
                .is_some_and(|r| r.borrow().refs.contains_key(&id))
    }
    pub(in super::super) fn stage(&self, id: (u64, u64)) -> Result<(), &'static str> {
        if let Some(r) = &self.recognition {
            r.borrow_mut().stage(id)?;
        }
        Ok(())
    }
    pub(in super::super) fn clear(&mut self) {
        if let Some(r) = &self.recognition {
            r.borrow_mut().unstage(self.map.keys().copied());
        }
        self.map.clear();
    }
}
impl Drop for SharedMap {
    fn drop(&mut self) {
        self.clear();
    }
}
impl Deref for SharedMap {
    type Target = HashMap<(u64, u64), super::super::Shared>;
    fn deref(&self) -> &Self::Target {
        &self.map
    }
}
impl DerefMut for SharedMap {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.map
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Membership {
    pub node: Node,
    pub category: usize,
    #[serde(default)]
    pub uncertain: bool,
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Sample {
    pub identity: Node,
    #[serde(default)]
    pub shallow: Option<[u8; 32]>,
    pub start: i64,
    pub end: i64,
    #[serde(default)]
    pub sequence: u64,
    #[serde(default)]
    pub clock_changed: bool,
    pub non_shared_sample_bytes: [u64; 6],
    #[serde(deserialize_with = "shared_samples")]
    pub shared: Vec<Membership>,
    #[serde(deserialize_with = "directory_samples")]
    pub directories: Vec<(u64, u64)>,
    pub churn: bool,
}
impl Sample {
    pub(super) fn valid(&self) -> bool {
        self.start >= 0
            && self.end >= self.start
            && self.end <= 8_640_000_000_000_000
            && self.sequence <= MAX_BYTES
            && self.identity.directory
            && !self.identity.regular
            && self
                .identity
                .birth
                .is_none_or(|[_, ns]| (0..1_000_000_000).contains(&ns))
            && self.shared.len() <= MAX_IDENTITIES
            && self.directories.len() <= MAX_DIRECTORY_IDS
            && self.non_shared_sample_bytes.iter().all(|n| *n <= MAX_BYTES)
            && self.shared.iter().all(|m| {
                m.category < 6
                    && !m.node.directory
                    && m.node
                        .birth
                        .is_none_or(|[_, ns]| (0..1_000_000_000).contains(&ns))
                    && m.node.blocks.is_some_and(|b| b <= MAX_BYTES)
            })
    }
}
fn limited_vec<'de, D, T, const N: usize>(decoder: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::Deserialize<'de>,
{
    struct Bounded<T, const N: usize>(std::marker::PhantomData<T>);
    impl<'de, T: serde::Deserialize<'de>, const N: usize> serde::de::Visitor<'de> for Bounded<T, N> {
        type Value = Vec<T>;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            write!(f, "at most {N} storage samples")
        }
        fn visit_seq<A: serde::de::SeqAccess<'de>>(
            self,
            mut values: A,
        ) -> Result<Self::Value, A::Error> {
            let mut out = Vec::new();
            while let Some(value) = values.next_element()? {
                if out.len() >= N {
                    return Err(serde::de::Error::custom("storage sample bound"));
                }
                out.try_reserve(1)
                    .map_err(|_| serde::de::Error::custom("storage allocation bound"))?;
                out.push(value);
            }
            Ok(out)
        }
    }
    decoder.deserialize_seq(Bounded::<T, N>(std::marker::PhantomData))
}
fn shared_samples<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Membership>, D::Error> {
    limited_vec::<D, Membership, MAX_IDENTITIES>(d)
}
fn directory_samples<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<(u64, u64)>, D::Error> {
    limited_vec::<D, (u64, u64), MAX_DIRECTORY_IDS>(d)
}

#[derive(Default)]
pub(super) struct Totals {
    pub bytes: [u64; 6],
    pub shared: usize,
    pub shared_bytes: [u64; 6],
    pub shared_counts: [usize; 6],
    pub uncertain: usize,
    pub churn: bool,
}
struct Attribution<'a> {
    owner: (usize, &'a str),
    selected: (u64, &'a str),
    node: Node,
    unresolved: bool,
}
fn add(total: &mut u64, bytes: u64) -> Result<(), &'static str> {
    *total = total
        .checked_add(bytes)
        .filter(|n| *n <= MAX_BYTES)
        .ok_or("numeric-overflow")?;
    Ok(())
}
/// BTree order gives stable same-category root ties. A category transfer uses the
/// selected membership's own bytes. Contradictory types are withheld; ordinary
/// allocation/link/stamp disagreements retain one historical sample, explicitly.
pub(super) fn aggregate<'a>(
    samples: impl Iterator<Item = (&'a str, &'a Sample)>,
) -> Result<Totals, &'static str> {
    let mut totals = Totals::default();
    let mut ledger: BTreeMap<(u64, u64), Attribution<'_>> = BTreeMap::new();
    let mut directories = HashSet::new();
    let mut memberships = 0usize;
    let mut uncertain = HashSet::new();
    for (key, sample) in samples {
        if !sample.valid() {
            return Err("cache-invalid");
        }
        for identity in &sample.directories {
            if directories.len() >= MAX_DIRECTORY_IDS {
                return Err("resource-bound");
            }
            if !directories.insert(*identity) {
                return Err("overlapping-root");
            }
        }
        for (total, bytes) in totals.bytes.iter_mut().zip(sample.non_shared_sample_bytes) {
            add(total, bytes)?;
        }
        for membership in &sample.shared {
            memberships += 1;
            if memberships > MAX_MEMBERSHIPS {
                return Err("resource-bound");
            }
            let node = membership.node;
            if !ledger.contains_key(&node.identity()) && ledger.len() >= MAX_IDENTITIES {
                return Err("resource-bound");
            }
            let entry = ledger.entry(node.identity()).or_insert(Attribution {
                owner: (membership.category, key),
                selected: (sample.sequence, key),
                node,
                unresolved: membership.uncertain,
            });
            let disagrees = entry.node != node;
            totals.churn |= disagrees;
            entry.unresolved |= membership.uncertain
                || entry.node.regular != node.regular
                || entry.node.birth != node.birth;
            entry.owner = entry.owner.min((membership.category, key));
            // Earliest surviving committed observation wins independently of
            // owner rank, refresh order and wall-clock rollback.
            if (sample.sequence, key) < entry.selected {
                entry.selected = (sample.sequence, key);
                entry.node = node;
            }
            if disagrees || membership.uncertain {
                uncertain.insert(node.identity());
            }
        }
    }
    totals.shared = ledger.len();
    totals.uncertain = uncertain.len();
    for entry in ledger.values() {
        if entry.unresolved {
            continue;
        }
        let category = entry.owner.0;
        let bytes = entry.node.blocks.ok_or("numeric-overflow")?;
        add(&mut totals.bytes[category], bytes)?;
        add(&mut totals.shared_bytes[category], bytes)?;
        totals.shared_counts[category] += 1;
    }
    Ok(totals)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(inode: u64, category: usize, bytes: u64) -> Sample {
        let node = Node {
            device: 1,
            inode,
            blocks: Some(bytes),
            directory: false,
            regular: true,
            links: 2,
            stamp: [0; 5],
            birth: None,
        };
        Sample {
            shallow: None,
            identity: Node {
                directory: true,
                regular: false,
                ..node
            },
            start: 1,
            end: 2,
            sequence: 1,
            clock_changed: false,
            non_shared_sample_bytes: [0; 6],
            shared: vec![Membership {
                node,
                category,
                uncertain: false,
            }],
            directories: vec![],
            churn: false,
        }
    }
    #[test]
    fn earliest_surviving_sample_and_ambiguous_identity_are_independent_of_owner_order() {
        let mut newer = sample(1, 0, 8192);
        newer.sequence = 20;
        let mut older = sample(1, 5, 4096);
        older.sequence = 10;
        for entries in [
            [("a", &newer), ("b", &older)],
            [("b", &older), ("a", &newer)],
        ] {
            let result = aggregate(entries.into_iter()).unwrap();
            assert_eq!(result.bytes[0], 4096);
            assert_eq!(result.bytes[5], 0);
            assert_eq!(result.uncertain, 1);
        }
        older.shared[0].uncertain = true;
        assert_eq!(
            aggregate([("b", &older)].into_iter()).unwrap().bytes,
            [0; 6]
        );
        older.shared[0].uncertain = false;
        older.shared[0].node.birth = Some([1, 2]);
        assert_eq!(
            aggregate([("a", &newer), ("b", &older)].into_iter())
                .unwrap()
                .bytes,
            [0; 6]
        );
        let mut decoder = serde_json::Deserializer::from_str("[1,2,3,4]");
        assert!(limited_vec::<_, u8, 3>(&mut decoder).is_err());
    }
    #[test]
    fn independent_replacement_removal_transfer_and_overflow_are_transactional() {
        let a = sample(1, 0, 4096);
        let mut b = sample(1, 5, 8192);
        let both = aggregate([("a", &a), ("b", &b)].into_iter()).unwrap();
        assert_eq!(both.bytes, [4096, 0, 0, 0, 0, 0]);
        assert!(both.churn && both.uncertain > 0);
        let removed = aggregate([("b", &b)].into_iter()).unwrap();
        assert_eq!(removed.bytes[5], 8192); // surviving sample, not old owner's bytes
        b.shared[0].node.regular = false;
        let uncertain = aggregate([("a", &a), ("b", &b)].into_iter()).unwrap();
        assert_eq!(uncertain.bytes, [0; 6]);
        b.non_shared_sample_bytes[0] = MAX_BYTES;
        b.shared[0].node.regular = true;
        assert!(aggregate([("a", &a), ("b", &b)].into_iter()).is_err());
        assert_eq!(a.shared[0].node.blocks, Some(4096));
    }
}
