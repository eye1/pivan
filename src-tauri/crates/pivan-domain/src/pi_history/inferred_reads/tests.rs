use super::*;

fn details(reads: Value) -> Value {
    serde_json::json!({"pivanInferredReads": {"schemaVersion": 1, "reads": reads}})
}

#[test]
fn accepts_valid_reads_and_drops_unknown_fields() {
    let projected = validated_inferred_reads(&details(serde_json::json!([
        {"path":"/w/a.ts","command":"sed","startLine":1,"endLine":60,"bytes":1200,"lines":60,"extra":"x"},
        {"path":"/w/b.ts","command":"cat","startLine":null,"endLine":null,"bytes":null,"lines":null}
    ])))
    .unwrap();
    assert_eq!(
        projected,
        serde_json::json!([
            {"path":"/w/a.ts","command":"sed","startLine":1,"endLine":60,"bytes":1200,"lines":60},
            {"path":"/w/b.ts","command":"cat","startLine":null,"endLine":null,"bytes":null,"lines":null}
        ])
    );
}

#[test]
fn accepts_every_command_the_recogniser_names() {
    for command in ["cat", "nl", "head", "tail", "sed", "awk", "cut", "git show"] {
        let read = serde_json::json!([{"path":"/w/a","command":command,"startLine":null,"endLine":null,"bytes":1,"lines":1}]);
        assert!(
            validated_inferred_reads(&details(read)).is_some(),
            "{command}"
        );
    }
}

#[test]
fn rejects_malformed_values() {
    let valid = serde_json::json!({"path":"/w/a","command":"cat","startLine":null,"endLine":null,"bytes":1,"lines":1});
    assert!(validated_inferred_reads(&serde_json::json!({})).is_none());
    assert!(validated_inferred_reads(&details(serde_json::json!([]))).is_none());
    assert!(validated_inferred_reads(
        &serde_json::json!({"pivanInferredReads":{"schemaVersion":2,"reads":[valid.clone()]}})
    )
    .is_none());
    for bad in [
        serde_json::json!({"path":"relative","command":"cat","startLine":null,"endLine":null,"bytes":1,"lines":1}),
        serde_json::json!({"path":"/w/../x","command":"cat","startLine":null,"endLine":null,"bytes":1,"lines":1}),
        serde_json::json!({"path":"/w/a\nb","command":"cat","startLine":null,"endLine":null,"bytes":1,"lines":1}),
        serde_json::json!({"path":"/w/a","command":"python","startLine":null,"endLine":null,"bytes":1,"lines":1}),
        serde_json::json!({"path":"/w/a","command":"cat","startLine":0,"endLine":null,"bytes":1,"lines":1}),
        serde_json::json!({"path":"/w/a","command":"cat","startLine":null,"endLine":null,"bytes":-1,"lines":1}),
        serde_json::json!({"path":"/w/a","command":"cat","startLine":null,"endLine":null,"bytes":"1","lines":1}),
    ] {
        assert!(
            validated_inferred_reads(&details(serde_json::json!([valid.clone(), bad.clone()])))
                .is_none(),
            "{bad}"
        );
    }
    let many = (0..257).map(|_| valid.clone()).collect::<Vec<_>>();
    assert!(validated_inferred_reads(&details(serde_json::json!(many))).is_none());
}
