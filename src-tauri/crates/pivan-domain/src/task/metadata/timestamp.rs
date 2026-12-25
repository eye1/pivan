use chrono::DateTime;

pub(super) fn is_kanban_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    let structural = matches!(bytes.len(), 20 | 25)
        && matches!(bytes.get(4), Some(b'-'))
        && matches!(bytes.get(7), Some(b'-'))
        && matches!(bytes.get(10), Some(b'T'))
        && matches!(bytes.get(13), Some(b':'))
        && matches!(bytes.get(16), Some(b':'))
        && (matches!(bytes.get(19), Some(b'Z'))
            || (matches!(bytes.get(19), Some(b'+' | b'-')) && matches!(bytes.get(22), Some(b':'))));
    structural && DateTime::parse_from_rfc3339(value).is_ok()
}
