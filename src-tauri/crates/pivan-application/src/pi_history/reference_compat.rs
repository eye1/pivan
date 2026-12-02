use pivan_domain::pi_history::PiRpcActivityHydrateRef;

pub(super) fn matches(
    reference: &PiRpcActivityHydrateRef,
    original_type: &str,
    line_number: usize,
    message_id: Option<&str>,
) -> Result<bool, String> {
    let id = reference.message_id.as_deref();
    let line_matches = reference.line_number == Some(line_number);
    let id_matches = id.is_some() && id == message_id;
    if !line_matches && !id_matches {
        return Ok(false);
    }
    if matches!(original_type, "user-input" | "initial-prompt")
        && ((reference.line_number.is_some() && !line_matches) || (id.is_some() && !id_matches))
    {
        return Err("Saved operator reference no longer matches the message identity".into());
    }
    Ok(true)
}
