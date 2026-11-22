//! Epic-local guidance presets: literal metadata, never executable templates.
pub const MAX_TEMPLATE_BYTES: u64 = 64 * 1024;
pub const MAX_TEMPLATE_ENTRIES: usize = 64;

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EpicTaskTemplate {
    pub id: String,
    pub workspace_root: String,
    pub epic_id: String,
    pub name: String,
    pub description: String,
    pub relative_path: String,
    pub guidance: String,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateDiagnostic {
    pub relative_path: String,
    pub message: String,
}

#[derive(Default, Debug, serde::Serialize)]
pub struct EpicTaskTemplateCatalog {
    pub templates: Vec<EpicTaskTemplate>,
    pub diagnostics: Vec<TemplateDiagnostic>,
}

pub fn valid_template_stem(stem: &str) -> bool {
    !stem.is_empty()
        && stem.len() <= 80
        && stem
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// Deliberately not YAML: exactly two literal, single-line metadata fields.
pub fn parse_template(content: &str) -> Result<(String, String, String), String> {
    if content.len() as u64 > MAX_TEMPLATE_BYTES {
        return Err("Template exceeds 64 KiB".into());
    }
    let mut lines = content.lines();
    if lines.next() != Some("---") {
        return Err("Start with --- followed by name: and description: metadata".into());
    }
    let mut name = None;
    let mut description = None;
    let mut closed = false;
    for line in lines.by_ref() {
        if line == "---" {
            closed = true;
            break;
        }
        let (key, value) = line
            .split_once(':')
            .ok_or("Expected name: or description: metadata")?;
        let (slot, limit) = match key {
            "name" => (&mut name, 120),
            "description" => (&mut description, 300),
            _ => {
                return Err(format!(
                    "Unsupported metadata field {key:?}; use name and description only"
                ))
            }
        };
        let value = value.trim();
        if slot.is_some()
            || value.is_empty()
            || value.chars().count() > limit
            || value.chars().any(char::is_control)
        {
            return Err(format!(
                "{key} must occur once with 1–{limit} printable characters"
            ));
        }
        *slot = Some(value.to_owned());
    }
    if !closed {
        return Err("Missing closing --- metadata delimiter".into());
    }
    let guidance = lines.collect::<Vec<_>>().join("\n").trim().to_owned();
    if guidance.is_empty() || guidance.contains('\0') {
        return Err("Add a nonblank Markdown guidance body without NUL characters".into());
    }
    Ok((
        name.ok_or("Missing name metadata")?,
        description.ok_or("Missing description metadata")?,
        guidance,
    ))
}

#[cfg(test)]
mod tests;
