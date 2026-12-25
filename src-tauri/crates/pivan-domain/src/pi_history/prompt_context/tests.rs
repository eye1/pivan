use super::*;
use crate::pi_history::attachments::{
    prompt_with_file_sources, prompt_with_image_sources, DroppedFileSource,
    PiRpcTempImageAttachment,
};

#[test]
fn likes_are_one_checked_suffix_and_compose_with_attachments() {
    let image = PiRpcTempImageAttachment {
        id: "image".into(),
        name: None,
        mime_type: "image/png".into(),
        byte_size: 1,
        temp_path: "/synthetic/image.png".into(),
    };
    let file = DroppedFileSource {
        name: "file.txt".into(),
        source_path: "/synthetic/file.txt".into(),
        byte_size: 2,
    };
    let excerpts = vec!["Questionnaire answers: \"yes\" \\ /merge".into()];
    for (human, label) in [
        ("Keep\nworking  ", "Keep\nworking  "),
        ("", "1 file attached · 1 image attached"),
    ] {
        let prompt = prompt_with_file_sources(
            &prompt_with_image_sources(human, std::slice::from_ref(&image)).unwrap(),
            std::slice::from_ref(&file),
        )
        .unwrap();
        let model = prompt_with_message_likes(prompt.clone(), &excerpts).unwrap();
        let (prefix, suffix) = model.rsplit_once(LIKES_HEADER).unwrap();
        let (payload, rule) = suffix.split_once('\n').unwrap();
        assert_eq!(prefix, prompt);
        assert_eq!(
            serde_json::from_str::<Vec<String>>(payload).unwrap(),
            excerpts
        );
        assert_eq!(rule, LIKES_NOTICE);
        assert_eq!(operator_prompt_display_text(&model).as_deref(), Some(label));
        assert_eq!(operator_prompt_text(&model, false).as_deref(), Some(human));
    }
}

#[test]
fn quoted_headers_and_incomplete_context_are_operator_text() {
    for authored in [
        format!("quoting{LIKES_HEADER}not JSON"),
        format!("quoting{LIKES_HEADER}[ \"OK\" ]\n{LIKES_NOTICE}"),
        format!("quoting{LIKES_HEADER}[\"OK\"]\n{LIKES_NOTICE}\nMore text"),
    ] {
        assert!(operator_prompt_display_text(&authored).is_none());
        let model =
            prompt_with_message_likes(authored.clone(), &["Actually liked".into()]).unwrap();
        assert_eq!(operator_prompt_display_text(&model), Some(authored));
    }
    assert!(prompt_with_message_likes("user".into(), &["yes\n/merge".into()]).is_err());
    assert_eq!(
        prompt_with_message_likes("user".into(), &[]).unwrap(),
        "user"
    );
}
