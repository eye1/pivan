pub fn visible_lines(content: &str) -> Vec<&str> {
    let mut fence: Option<(char, usize)> = None;
    content
        .lines()
        .map(|line| {
            let trimmed = line.trim_start();
            let marker = trimmed.chars().next().filter(|ch| matches!(ch, '`' | '~'));
            let count = marker.map_or(0, |ch| trimmed.chars().take_while(|c| *c == ch).count());
            if let Some((ch, length)) = fence {
                if marker == Some(ch)
                    && count >= length
                    && trimmed
                        .get(count..)
                        .is_some_and(|rest| rest.trim().is_empty())
                {
                    fence = None;
                }
                ""
            } else if count >= 3 {
                fence = marker.map(|ch| (ch, count));
                ""
            } else {
                line
            }
        })
        .collect()
}

fn heading(line: &str) -> Option<(usize, &str)> {
    let count = line.chars().take_while(|ch| *ch == '#').count();
    let rest = line.get(count..)?;
    let valid_level = (1..=6).contains(&count);
    if !valid_level || !rest.starts_with(char::is_whitespace) {
        return None;
    }
    Some((count, rest.trim()))
}

fn bullet(line: &str) -> Option<(usize, Option<char>)> {
    let trimmed = line.trim_start();
    let indent = line
        .strip_suffix(trimmed)?
        .chars()
        .map(|ch| if ch == '\t' { 4 } else { 1 })
        .sum();
    let (marker, text) = trimmed.split_once(char::is_whitespace)?;
    let unordered = matches!(marker, "-" | "*" | "+");
    let ordered = marker
        .strip_suffix(['.', ')'])
        .is_some_and(|n| !n.is_empty() && n.chars().all(|ch| ch.is_ascii_digit()));
    if !unordered && !ordered {
        return None;
    }
    let text = text.trim_start();
    let state = if unordered
        && text.starts_with('[')
        && text.as_bytes().get(2) == Some(&b']')
        && text
            .get(3..)
            .is_some_and(|rest| rest.starts_with(char::is_whitespace))
    {
        text.chars()
            .nth(1)
            .filter(|ch| matches!(ch, ' ' | 'x' | 'X' | '-'))
    } else {
        None
    };
    Some((indent, state))
}

pub fn summarize_phase_leaves(content: &str) -> (usize, usize) {
    let mut active = false;
    let mut pending: Option<(usize, Option<char>)> = None;
    let (mut checked, mut total) = (0, 0);
    for line in visible_lines(content).into_iter().chain(["# end"]) {
        let h = heading(line);
        let item = bullet(line);
        if active && (h.is_some() || item.is_some()) {
            if let Some((indent, Some(state @ (' ' | 'x' | 'X')))) = pending {
                if h.is_some() || item.is_some_and(|next| next.0 <= indent) {
                    total += 1;
                    checked += usize::from(state != ' ');
                }
            }
            pending = item;
        }
        if let Some((level, title)) = h {
            if level <= 2 {
                if active {
                    break;
                }
                active = level == 2 && title == "Phases";
            }
        }
    }
    (checked, total)
}

pub fn derived_progress_percent(content: &str, status: Option<&str>) -> u8 {
    let status = status.map(|value| {
        [" — ", " – ", " - "]
            .iter()
            .fold(value, |value, separator| {
                value
                    .split_once(separator)
                    .map_or(value, |(prefix, _)| prefix)
            })
    });
    match status {
        Some("✅ Done") => 100,
        Some("❌ Cancelled") => 0,
        _ => {
            let (checked, total) = summarize_phase_leaves(content);
            if total == 0 {
                0
            } else {
                u8::try_from((200 * checked + total) / (2 * total)).unwrap_or(100)
            }
        }
    }
}
