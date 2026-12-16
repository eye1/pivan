use super::CONTINUE_INPUT;

#[test]
fn uses_the_manual_resume_input_literally() {
    let source = include_str!("../../../src/shared/piResumeContinue.ts");
    assert!(source.contains(&format!(
        "export const RESUME_CONTINUE_INPUT = {CONTINUE_INPUT:?};"
    )));
}
