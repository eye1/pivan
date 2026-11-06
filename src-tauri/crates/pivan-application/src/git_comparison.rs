//! Pure comparison parsing and provider binding. Native effects remain in the adapter.
use pivan_domain::git_comparison::{ComparisonEntry, PullLookup};

pub const FILE_LIMIT: usize = 500;

pub fn name_status(bytes: &[u8], scope: &str) -> Result<(Vec<ComparisonEntry>, bool), String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "Non-UTF8 comparison paths unavailable")?;
    let mut fields = text.split('\0').filter(|s| !s.is_empty());
    let mut entries = Vec::new();
    while let Some(status) = fields.next() {
        let first = fields.next().ok_or("Incomplete Git path metadata")?;
        let (old_path, path) = if status.starts_with('R') || status.starts_with('C') {
            (
                Some(first.to_string()),
                fields.next().ok_or("Missing rename endpoint")?,
            )
        } else {
            (None, first)
        };
        if entries.len() == FILE_LIMIT {
            return Ok((entries, true));
        }
        entries.push(ComparisonEntry {
            path: path.into(),
            old_path,
            status: status.into(),
            scope: scope.into(),
        });
    }
    Ok((entries, false))
}

#[derive(Clone, Debug)]
pub enum ProviderTarget {
    Unpublished,
    Published(Option<(String, String, String)>),
}

/// Parse the successful GraphQL envelope before interpreting absence. Missing
/// repositories/fields, partial errors and non-Commit targets are not absence.
pub fn bind_provider(
    json: &[u8],
    repository: &str,
    branch: &str,
    head: &str,
) -> Result<ProviderTarget, String> {
    let value: serde_json::Value =
        serde_json::from_slice(json).map_err(|e| format!("Invalid provider facts: {e}"))?;
    if value
        .get("errors")
        .is_some_and(|errors| errors.as_array().is_none_or(|a| !a.is_empty()))
    {
        return Err("Provider returned incomplete or failed facts".into());
    }
    let repo = value
        .pointer("/data/repository")
        .filter(|repo| repo.is_object())
        .ok_or("Provider repository unavailable")?;
    let reference = repo.get("ref").ok_or("Provider feature ref missing")?;
    if reference.is_null() {
        return Ok(ProviderTarget::Unpublished);
    }
    let target = reference
        .get("target")
        .ok_or("Provider feature target missing")?;
    let pulls = target
        .pointer("/associatedPullRequests/nodes")
        .and_then(|nodes| nodes.as_array())
        .ok_or("Provider PR lookup unavailable")?;
    let mut open = Vec::new();
    for pull in pulls {
        let state = pull
            .get("state")
            .and_then(|state| state.as_str())
            .ok_or("Invalid PR state")?;
        if !matches!(state, "OPEN" | "CLOSED" | "MERGED") {
            return Err("Invalid PR state".into());
        }
        if state == "OPEN" {
            let endpoint = |prefix: &str| {
                serde_json::json!({
                    "ref": pull.get(format!("{prefix}RefName")),
                    "sha": pull.get(format!("{prefix}RefOid")),
                    "repo": pull.get(format!("{prefix}Repository")).filter(|r| !r.is_null()).map(|r| serde_json::json!({"full_name": r.get("nameWithOwner")})),
                })
            };
            open.push(serde_json::json!({"number": pull.get("number"), "head": endpoint("head"), "base": endpoint("base")}));
        }
    }
    let lookup = serde_json::json!({
        "oid": target.get("oid"),
        "hasNextPage": target.pointer("/associatedPullRequests/pageInfo/hasNextPage"),
        "pulls": open,
    });
    bind_pull(
        &serde_json::to_vec(&lookup).map_err(|e| e.to_string())?,
        repository,
        branch,
        head,
    )
    .map(ProviderTarget::Published)
}

/// Empty is the only confirmed no-PR result. Old heads and contradictory records
/// must not silently become the task's recorded-base fallback.
pub fn bind_pull(
    json: &[u8],
    repository: &str,
    branch: &str,
    head: &str,
) -> Result<Option<(String, String, String)>, String> {
    let lookup: PullLookup =
        serde_json::from_slice(json).map_err(|e| format!("Invalid PR facts: {e}"))?;
    if lookup.oid != head || lookup.has_next_page {
        return Err("Published feature head differs or PR lookup is incomplete".into());
    }
    if lookup.pulls.iter().any(|pr| pr.head.repo.is_none()) {
        return Err("PR feature repository unavailable".into());
    }
    let pulls: Vec<_> = lookup
        .pulls
        .iter()
        .filter(|pr| {
            pr.head.reference == branch
                && pr
                    .head
                    .repo
                    .as_ref()
                    .is_some_and(|r| r.full_name.eq_ignore_ascii_case(repository))
        })
        .collect();
    if pulls.is_empty() {
        return Ok(None);
    }
    if pulls.len() != 1 {
        return Err("Ambiguous PR targets".into());
    }
    let pr = &pulls[0];
    if pr.head.reference != branch
        || pr.head.sha != head
        || pr
            .head
            .repo
            .as_ref()
            .is_none_or(|r| !r.full_name.eq_ignore_ascii_case(repository))
    {
        return Err("PR feature head is stale or does not match this repository".into());
    }
    let base = pr
        .base
        .repo
        .as_ref()
        .ok_or("PR base repository unavailable")?;
    Ok(Some((
        base.full_name.clone(),
        pr.base.reference.clone(),
        format!("PR #{}", pr.number),
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn provider_absence_is_distinct_from_no_pr_and_partial_or_failed_facts() {
        let parse = |json: &[u8]| bind_provider(json, "o/r", "feature", "abc");
        assert!(matches!(
            parse(br#"{"data":{"repository":{"ref":null}}}"#).unwrap(),
            ProviderTarget::Unpublished
        ));
        for json in [
            br#"{"data":{"repository":null}}"#.as_slice(),
            br#"{"data":{"repository":{}}}"#,
            br#"{"errors":[{"message":"denied"}],"data":{"repository":{"ref":null}}}"#,
            br#"{"data":{"repository":{"ref":{"target":{"oid":"abc"}}}}}"#,
            b"not json",
        ] {
            assert!(parse(json).is_err());
        }
        let mut facts = serde_json::json!({"data":{"repository":{"ref":{"target":{"oid":"abc","associatedPullRequests":{"pageInfo":{"hasNextPage":false},"nodes":[]}}}}}});
        assert!(matches!(
            parse(&serde_json::to_vec(&facts).unwrap()).unwrap(),
            ProviderTarget::Published(None)
        ));
        facts["data"]["repository"]["ref"]["target"]["associatedPullRequests"]["pageInfo"]
            ["hasNextPage"] = serde_json::json!(true);
        assert!(parse(&serde_json::to_vec(&facts).unwrap()).is_err());
        facts["data"]["repository"]["ref"]["target"]["associatedPullRequests"]["pageInfo"]
            ["hasNextPage"] = serde_json::json!(false);
        facts["data"]["repository"]["ref"]["target"]["oid"] = serde_json::json!("stale");
        assert!(parse(&serde_json::to_vec(&facts).unwrap()).is_err());
    }
    #[test]
    fn parses_nul_paths_and_rename_endpoints_without_quoting_loss() {
        let (entries, limited) = name_status(b"M\0space name\0R100\0old\0new\0", "branch").unwrap();
        assert!(!limited);
        assert_eq!(entries[0].path, "space name");
        assert_eq!(entries[1].old_path.as_deref(), Some("old"));
        assert_eq!(entries[1].path, "new");
        assert!(name_status(b"R100\0old\0", "branch").is_err());
    }
    #[test]
    fn bounds_metadata_and_does_not_treat_provider_failure_as_no_pr() {
        let input = "M\0a\0".repeat(FILE_LIMIT + 1);
        let (entries, limited) = name_status(input.as_bytes(), "staged").unwrap();
        assert_eq!(entries.len(), FILE_LIMIT);
        assert!(limited);
        assert!(bind_pull(b"not json", "o/r", "feature", "abc").is_err());
        assert_eq!(
            bind_pull(
                br#"{"oid":"abc","hasNextPage":false,"pulls":[]}"#,
                "o/r",
                "feature",
                "abc"
            )
            .unwrap(),
            None
        );
        assert!(bind_pull(
            br#"{"oid":"abc","hasNextPage":true,"pulls":[]}"#,
            "o/r",
            "feature",
            "abc"
        )
        .is_err());
        let json = br#"{"oid":"abc","hasNextPage":false,"pulls":[{"number":7,"head":{"ref":"feature","sha":"abc","repo":{"full_name":"o/r"}},"base":{"ref":"release","sha":"base","repo":{"full_name":"o/base"}}}]}"#;
        assert_eq!(
            bind_pull(json, "o/r", "feature", "abc").unwrap(),
            Some(("o/base".into(), "release".into(), "PR #7".into()))
        );
        assert!(bind_pull(json, "o/r", "feature", "new").is_err());
        let mut facts: serde_json::Value = serde_json::from_slice(json).unwrap();
        let duplicate = facts["pulls"][0].clone();
        facts["pulls"].as_array_mut().unwrap().push(duplicate);
        assert!(bind_pull(
            &serde_json::to_vec(&facts).unwrap(),
            "o/r",
            "feature",
            "abc"
        )
        .unwrap_err()
        .contains("Ambiguous"));
        facts["pulls"].as_array_mut().unwrap().pop();
        facts["oid"] = serde_json::json!("new");
        assert!(bind_pull(
            &serde_json::to_vec(&facts).unwrap(),
            "o/r",
            "feature",
            "new"
        )
        .unwrap_err()
        .contains("stale"));
        assert_eq!(bind_pull(json, "other/r", "feature", "abc").unwrap(), None);
    }
}
