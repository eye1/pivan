use super::has_png_signature;

#[test]
fn writes_self_screenshot_data_url() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("self.png");
    let data_url = "data:image/png;base64,iVBORw0KGgo=";
    let result = super::write_self_screenshot(out.to_str().unwrap(), data_url).unwrap();
    assert_eq!(result.capture_method, "self-dom");
    let wire = serde_json::to_value(result).unwrap();
    assert!(wire.get("width").is_none());
    assert!(wire.get("height").is_none());
    assert!(has_png_signature(&out).unwrap());
}

#[test]
fn rejected_payload_preserves_files_but_retains_created_parent() {
    let dir = tempfile::tempdir().unwrap();
    let protected = dir.path().join("keep.txt");
    std::fs::write(&protected, "protected").unwrap();
    let out = dir.path().join("new/self.png");
    for (data, error) in [
        ("not a data URL", "must be a PNG data URL"),
        ("data:image/png;base64,!", "failed to decode"),
        ("data:image/png;base64,bm90IHBuZw==", "not a PNG image"),
    ] {
        assert!(super::write_self_screenshot(out.to_str().unwrap(), data)
            .err()
            .unwrap()
            .contains(error));
        assert!(out.parent().unwrap().is_dir());
        assert!(!out.exists());
    }
    std::fs::write(&out, "existing").unwrap();
    assert!(super::write_self_screenshot(out.to_str().unwrap(), "invalid").is_err());
    assert_eq!(std::fs::read_to_string(out).unwrap(), "existing");
    assert_eq!(std::fs::read_to_string(protected).unwrap(), "protected");
    assert!(super::write_self_screenshot(" ", "invalid")
        .err()
        .unwrap()
        .contains("required"));
}

#[test]
fn native_publication_reports_the_actual_method_and_size_without_leaving_partials() {
    use super::{publish_png, CaptureKind};
    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];
    let dir = tempfile::tempdir().unwrap();
    let outfile = dir.path().join("snapshot.png");
    std::fs::create_dir(&outfile).unwrap();
    let kind = CaptureKind::NativeWebKit {
        width: 20,
        height: 30,
    };
    assert!(publish_png(&outfile, PNG, kind).is_err());
    assert!(outfile.is_dir());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    std::fs::remove_dir(&outfile).unwrap();
    assert!(publish_png(&outfile, b"incomplete", kind).is_err());
    assert!(!outfile.exists());
    let result = publish_png(&outfile, PNG, kind).unwrap();
    let wire = serde_json::to_value(result).unwrap();
    assert_eq!(wire["captureMethod"], "native-webkit");
    assert_eq!(wire["width"], 20);
    assert_eq!(wire["height"], 30);
    assert_eq!(std::fs::read(&outfile).unwrap(), PNG);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn detects_png_signature() {
    let dir = tempfile::tempdir().unwrap();
    let png = dir.path().join("ok.png");
    std::fs::write(&png, [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', 0]).unwrap();
    assert!(has_png_signature(&png).unwrap());

    let txt = dir.path().join("no.txt");
    std::fs::write(&txt, b"not png").unwrap();
    assert!(!has_png_signature(&txt).unwrap());
}
