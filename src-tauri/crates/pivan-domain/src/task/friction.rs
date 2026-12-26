pub fn count_unprocessed_entries(content: &str) -> u32 {
    count_entries(content).unprocessed
}

#[derive(Default)]
pub(super) struct Counts {
    pub(super) total: u32,
    pub(super) unprocessed: u32,
}

pub(super) fn count_entries(content: &str) -> Counts {
    let mut fence = None;
    let mut counts = Counts::default();
    let mut unprocessed = false;
    for line in content.lines() {
        let delimiter = fence_delimiter(line);
        if let Some((marker, length)) = fence {
            if delimiter.is_some_and(|(m, n, rest)| {
                m == marker && n >= length && rest.chars().all(markdown_whitespace)
            }) {
                fence = None;
            }
        } else if let Some((marker, length, _)) =
            delimiter.filter(|(marker, _, rest)| *marker == b'~' || !rest.contains('`'))
        {
            fence = Some((marker, length));
        } else if is_entry_heading(line) {
            counts.total += 1;
            counts.unprocessed += u32::from(unprocessed);
            unprocessed = true;
        } else if line
            .strip_prefix("- Processed: ")
            .is_some_and(|outcome| !outcome.chars().all(markdown_whitespace))
        {
            unprocessed = false;
        }
    }
    counts.unprocessed += u32::from(unprocessed);
    counts
}

fn fence_delimiter(line: &str) -> Option<(u8, usize, &str)> {
    let trimmed = line.trim_start_matches(' ');
    if line.len() - trimmed.len() > 3 {
        return None;
    }
    let marker = *trimmed.as_bytes().first()?;
    if !matches!(marker, b'`' | b'~') {
        return None;
    }
    let length = trimmed.bytes().take_while(|byte| *byte == marker).count();
    let rest = trimmed.get(length..)?;
    (length >= 3 && !rest.contains(['\r', '\u{2028}', '\u{2029}']))
        .then_some((marker, length, rest))
}

fn is_entry_heading(line: &str) -> bool {
    let Some(rest) = line.strip_prefix("### ") else {
        return false;
    };
    let Some((stamp, rest)) = rest.split_at_checked(16) else {
        return false;
    };
    stamp
        .bytes()
        .zip(b"dddd-dd-dd dd:dd")
        .all(|(byte, expected)| {
            if *expected == b'd' {
                byte.is_ascii_digit()
            } else {
                byte == *expected
            }
        })
        && rest.strip_prefix(" — ").is_some_and(|title| {
            title
                .chars()
                .next()
                .is_some_and(|ch| !markdown_whitespace(ch))
                && !title.contains(['\r', '\u{2028}', '\u{2029}'])
        })
}

fn markdown_whitespace(ch: char) -> bool {
    (ch.is_whitespace() && ch != '\u{0085}') || ch == '\u{feff}'
}
