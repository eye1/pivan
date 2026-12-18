use super::*;

#[test]
fn model_context_roundtrips_human_history_without_treating_prose_as_metadata() {
    let image = PiRpcTempImageAttachment {
        id: "generated-id".into(),
        name: Some("ignored clipboard name".into()),
        mime_type: "image/png".into(),
        byte_size: 68,
        temp_path: "/exact/source with spaces/quoted-\"image.png".into(),
    };
    let human = "Keep my instructions and\nnewlines exactly.";
    let model = prompt_with_image_sources(human, std::slice::from_ref(&image)).unwrap();
    assert_eq!(
        attachment_prompt_display_text(&model).as_deref(),
        Some(human)
    );
    assert!(model.contains("sourcePath"));
    assert!(!model.contains("ignored clipboard name"));
    assert!(attachment_prompt_display_text(human).is_none());
    assert!(
        attachment_prompt_display_text(&format!("{human}{SOURCE_CONTEXT_HEADER}not JSON"))
            .is_none()
    );
    assert!(attachment_prompt_display_text(&format!("{model}additional authored text")).is_none());
    assert_eq!(prompt_with_image_sources(human, &[]).unwrap(), human);
    let nine_images = prompt_with_image_sources("", &vec![image.clone(); 9]).unwrap();
    assert_eq!(
        attachment_prompt_display_text(&nine_images).as_deref(),
        Some("9 images attached")
    );
    let image_only = prompt_with_image_sources("", &[image.clone(), image]).unwrap();
    assert_eq!(
        attachment_prompt_display_text(&image_only).as_deref(),
        Some("2 images attached")
    );
}
