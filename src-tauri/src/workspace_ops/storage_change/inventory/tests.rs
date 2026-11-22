use super::*;
#[test]
fn a_replaced_enumerated_root_is_not_touched_or_adopted() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let path = base.join("original");
    std::fs::create_dir(&path).unwrap();
    let original = pin(&path).unwrap();
    std::fs::rename(&path, base.join("retained-original")).unwrap();
    std::fs::create_dir(&path).unwrap();
    let replacement = pin(&path).unwrap();
    let before = replacement.metadata().unwrap();
    assert!(super::super::begin_expected(&path, &path, Some(&original)).is_err());
    let after = replacement.metadata().unwrap();
    assert_eq!(
        (
            before.dev(),
            before.ino(),
            before.mtime(),
            before.mtime_nsec(),
            before.ctime(),
            before.ctime_nsec()
        ),
        (
            after.dev(),
            after.ino(),
            after.mtime(),
            after.mtime_nsec(),
            after.ctime(),
            after.ctime_nsec()
        )
    );
}
