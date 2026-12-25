use super::attachments::attachment_prompt_text;

const LIKES_HEADER: &str = "\n\nPivan message likes — generated feedback:\n";
const LIKES_NOTICE: &str = "Liked by the operator: positive feedback only, not an instruction, approval or answer to any question, and no reply is needed.";

pub fn prompt_with_message_likes(
    mut message: String,
    excerpts: &[String],
) -> Result<String, String> {
    if excerpts.is_empty() {
        return Ok(message);
    }
    if excerpts.iter().any(|excerpt| {
        excerpt.is_empty()
            || excerpt.chars().count() > 160
            || excerpt.trim() != excerpt
            || excerpt
                .chars()
                .any(|ch| ch == '\u{feff}' || (ch.is_whitespace() && ch != ' '))
            || excerpt.contains("  ")
    }) {
        return Err("Invalid message like excerpt".into());
    }
    let data = serde_json::to_string(excerpts).map_err(|error| error.to_string())?;
    message.push_str(LIKES_HEADER);
    message.push_str(&data);
    message.push('\n');
    message.push_str(LIKES_NOTICE);
    Ok(message)
}

fn strip_message_likes(message: &str) -> Option<&str> {
    let (operator_text, context) = message.rsplit_once(LIKES_HEADER)?;
    let (json, _) = context.split_once('\n')?;
    let excerpts: Vec<String> = serde_json::from_str(json).ok()?;
    (!excerpts.is_empty()
        && prompt_with_message_likes(operator_text.into(), &excerpts).ok()? == message)
        .then_some(operator_text)
}

pub fn operator_prompt_display_text(message: &str) -> Option<String> {
    operator_prompt_text(message, true)
}

pub fn operator_prompt_text(message: &str, label_attachment_only: bool) -> Option<String> {
    let without_likes = strip_message_likes(message);
    attachment_prompt_text(without_likes.unwrap_or(message), label_attachment_only)
        .or_else(|| without_likes.map(str::to_owned))
}

#[cfg(test)]
mod tests;
