fn diagnostic_name_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '_' | '-')
}

fn diagnostic_horizontal_space(ch: char) -> bool {
    matches!(ch, ' ' | '\t')
}

fn diagnostic_marker_at(chars: &[char], index: usize, marker: &str) -> bool {
    chars.get(index..index + marker.len()).is_some_and(|slice| {
        slice
            .iter()
            .zip(marker.bytes())
            .all(|(ch, byte)| ch.eq_ignore_ascii_case(&(byte as char)))
    })
}

fn mask_diagnostic_value(chars: &[char], start: usize, header: bool) -> (usize, String) {
    if chars
        .get(start..start + 10)
        .is_some_and(|slice| slice.iter().copied().eq("[redacted]".chars()))
        && chars.get(start + 10).is_none_or(|ch| {
            ch.is_whitespace()
                || matches!(
                    ch,
                    ',' | ';' | '{' | '}' | '(' | ')' | '[' | ']' | '"' | '\''
                )
        })
    {
        return (start + 10, "[redacted]".into());
    }
    if chars
        .get(start)
        .is_some_and(|ch| matches!(ch, '[' | '(' | '{'))
    {
        let end = chars
            .iter()
            .skip(start)
            .position(|ch| *ch == '\n')
            .map_or(chars.len(), |offset| start + offset);
        return (end, "[redacted]".into());
    }
    if let Some(&quote @ ('\'' | '"')) = chars.get(start) {
        let mut end = start + 1;
        while let Some(&ch) = chars.get(end).filter(|&&ch| ch != '\n') {
            if ch == quote {
                let masked = if end == start + 1 {
                    format!("{quote}{quote}")
                } else {
                    format!("{quote}[redacted]{quote}")
                };
                return (end + 1, masked);
            }
            if ch == '\\' && chars.get(end + 1).is_some_and(|&next| next != '\n') {
                end += 1;
            }
            end += 1;
        }
        return (end, format!("{quote}[redacted]"));
    }
    let mut end = start;
    while let Some(&ch) = chars.get(end) {
        let terminator = if header {
            matches!(ch, '\n' | ',' | ';' | '{' | '}')
        } else {
            ch.is_whitespace()
                || matches!(
                    ch,
                    ',' | ';' | '{' | '}' | '(' | ')' | '[' | ']' | '"' | '\''
                )
        };
        if terminator {
            break;
        }
        end += 1;
    }
    (
        end,
        if end > start {
            "[redacted]".into()
        } else {
            String::new()
        },
    )
}

fn diagnostic_value_start(chars: &[char], index: usize) -> Option<(usize, bool)> {
    let mut value_start = index;
    let mut header = false;
    let field = [
        "authorization",
        "api_key",
        "api-key",
        "apikey",
        "access_token",
        "refresh_token",
        "token",
        "password",
        "secret",
    ]
    .into_iter()
    .find(|name| {
        diagnostic_marker_at(chars, index, name)
            && !chars
                .get(index + name.len())
                .is_some_and(|ch| diagnostic_name_char(*ch))
    });
    if let Some(field) = field {
        let mut cursor = index + field.len();
        if chars.get(cursor).is_some_and(|ch| matches!(ch, '"' | '\'')) {
            cursor += 1;
        }
        while chars
            .get(cursor)
            .is_some_and(|ch| diagnostic_horizontal_space(*ch))
        {
            cursor += 1;
        }
        if chars.get(cursor).is_some_and(|ch| matches!(ch, ':' | '=')) {
            cursor += 1;
            while chars
                .get(cursor)
                .is_some_and(|ch| diagnostic_horizontal_space(*ch))
            {
                cursor += 1;
            }
            value_start = cursor;
            header = field == "authorization";
            if header
                && diagnostic_marker_at(chars, cursor, "bearer")
                && chars
                    .get(cursor + 6)
                    .is_some_and(|ch| diagnostic_horizontal_space(*ch))
            {
                cursor += 6;
                while chars
                    .get(cursor)
                    .is_some_and(|ch| diagnostic_horizontal_space(*ch))
                {
                    cursor += 1;
                }
                value_start = cursor;
                header = false;
            }
        }
    }
    if value_start == index
        && diagnostic_marker_at(chars, index, "bearer")
        && chars
            .get(index + 6)
            .is_some_and(|ch| diagnostic_horizontal_space(*ch))
    {
        value_start = index + 6;
        while chars
            .get(value_start)
            .is_some_and(|ch| diagnostic_horizontal_space(*ch))
        {
            value_start += 1;
        }
    }
    (value_start != index).then_some((value_start, header))
}

fn redact_diagnostic_values(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut result = String::new();
    let mut index = 0;
    while let Some(&ch) = chars.get(index) {
        if index
            .checked_sub(1)
            .and_then(|i| chars.get(i))
            .is_none_or(|&prev| !diagnostic_name_char(prev))
        {
            if let Some((value_start, header)) = diagnostic_value_start(&chars, index) {
                let (end, masked) = mask_diagnostic_value(&chars, value_start, header);
                if end > value_start {
                    result.extend(chars.get(index..value_start).into_iter().flatten());
                    result.push_str(&masked);
                    index = end;
                    continue;
                }
            } else if ["sk-", "ghp_", "github_pat_"].into_iter().any(|prefix| {
                diagnostic_marker_at(&chars, index, prefix)
                    && chars
                        .get(index + prefix.len())
                        .is_some_and(|ch| diagnostic_name_char(*ch))
            }) {
                let (end, _) = mask_diagnostic_value(&chars, index, false);
                result.push_str("[redacted]");
                index = end;
                continue;
            }
        }
        result.push(ch);
        index += 1;
    }
    result
}

pub fn sanitize_diagnostic(message: &str) -> String {
    let mut clean = String::new();
    let mut escape = false;
    for ch in message.chars().take(8192) {
        if ch == '\u{1b}' {
            escape = true;
            continue;
        }
        if escape {
            if ch.is_ascii_alphabetic() {
                escape = false;
            }
            continue;
        }
        if !ch.is_control() || ch == '\n' || ch == '\t' {
            clean.push(ch);
        }
    }
    let clean = redact_diagnostic_values(&clean);
    let truncated: String = clean.chars().take(600).collect();
    if clean.chars().count() > 600 {
        format!("{truncated}…")
    } else {
        truncated
    }
}

#[cfg(test)]
mod tests;
