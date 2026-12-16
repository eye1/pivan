use super::*;

#[test]
fn literal_metadata_and_body_are_not_interpreted() {
    assert_eq!(parse_template("---\r\nname: Full release\r\ndescription: A: release\r\n---\r\nUse {{idea}} literally.\r\n").unwrap(), ("Full release".into(), "A: release".into(), "Use {{idea}} literally.".into()));
    for stem in ["general", "friction-scan", "Full_release"] {
        assert!(valid_template_stem(stem));
    }
    for stem in ["", "..", "../escape", "a b", "a:b", "é"] {
        assert!(!valid_template_stem(stem));
    }
}

#[test]
fn malformed_metadata_and_limits_fail_closed() {
    for input in [
        "body",
        "---\nname: x",
        "---\nname: x\n---\nbody",
        "---\nname: x\nname: y\ndescription: z\n---\nbody",
        "---\nname: \ndescription: z\n---\nbody",
        "---\nname: x\ndescription: z\nextra: no\n---\nbody",
        "---\nname: x\ndescription: z\n---\n  ",
        "---\nname: x\ndescription: z\n---\n\0",
    ] {
        assert!(parse_template(input).is_err(), "{input:?}");
    }
    assert!(parse_template(&format!(
        "---\nname: {}\ndescription: z\n---\nbody",
        "x".repeat(121)
    ))
    .is_err());
    assert!(parse_template(&"x".repeat(usize::try_from(MAX_TEMPLATE_BYTES).unwrap() + 1)).is_err());
}
