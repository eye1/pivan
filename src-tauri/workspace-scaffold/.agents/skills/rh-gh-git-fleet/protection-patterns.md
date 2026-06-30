# rh-gh-git-fleet — branch-protection patterns

Read this helper when a fleet task involves protected-branch exceptions, branch-protection mutation, or post-mutation verification.

## Pattern 10 — `enforce_admins` toggle (PATCH returns 404)

Use this only when an approved fleet task explicitly requires protected-branch bypass.

```bash
# Disable enforce_admins
gh api -X DELETE repos/spletnik/{repo}/branches/{branch}/protection/enforce_admins

# ... push / merge ...

# Re-enable immediately
gh api -X POST repos/spletnik/{repo}/branches/{branch}/protection/enforce_admins
```

Rule: re-enable immediately after each push. Never leave `enforce_admins` disabled between steps.

## Pattern 11 — Branch-protection APIs: REST for mutation, GraphQL for final rule verification

Decision rule:
- use **REST** to read the current protection object, inspect required checks, and perform writes
- use **GraphQL** as the final verification source of truth for rule-state fields if REST appears stale

### Save the current protection object first

```bash
BRANCH=production
REPO=km-payment

gh api repos/spletnik/$REPO/branches/$BRANCH/protection > /tmp/$REPO-$BRANCH-protection.json
```

### Safe PUT pattern — rebuild the full body defensively

```bash
jq '{
  required_status_checks: (
    if .required_status_checks == null then null else {
      strict: .required_status_checks.strict,
      checks: (.required_status_checks.checks // [])
    } end
  ),
  enforce_admins: .enforce_admins.enabled,
  required_pull_request_reviews: (
    if .required_pull_request_reviews == null then null else {
      dismissal_restrictions: {
        users: (.required_pull_request_reviews.dismissal_restrictions.users // [] | map(.login)),
        teams: (.required_pull_request_reviews.dismissal_restrictions.teams // [] | map(.slug))
      },
      dismiss_stale_reviews: .required_pull_request_reviews.dismiss_stale_reviews,
      require_code_owner_reviews: .required_pull_request_reviews.require_code_owner_reviews,
      required_approving_review_count: .required_pull_request_reviews.required_approving_review_count,
      require_last_push_approval: (.required_pull_request_reviews.require_last_push_approval // false)
    } end
  ),
  restrictions: (
    if .restrictions == null then null else {
      users: (.restrictions.users // [] | map(.login)),
      teams: (.restrictions.teams // [] | map(.slug)),
      apps: (.restrictions.apps // [] | map(.slug))
    } end
  ),
  required_linear_history: .required_linear_history.enabled,
  allow_force_pushes: .allow_force_pushes.enabled,
  allow_deletions: .allow_deletions.enabled,
  block_creations: (.block_creations.enabled // false),
  required_conversation_resolution: .required_conversation_resolution.enabled,
  lock_branch: .lock_branch.enabled,
  allow_fork_syncing: (.allow_fork_syncing.enabled // false)
}' /tmp/$REPO-$BRANCH-protection.json > /tmp/$REPO-$BRANCH-put-body.json

gh api --method PUT \
  repos/spletnik/$REPO/branches/$BRANCH/protection \
  --input /tmp/$REPO-$BRANCH-put-body.json
```

Rule: never handcraft a minimal body from memory when existing protections matter.

### Required-check verification — pin `context` and `app_id`

```bash
gh api repos/spletnik/$REPO/branches/$BRANCH/protection \
  | jq '.required_status_checks.checks'
```

Expected shape:

```json
[
  {"context":"build","app_id":15368}
]
```

Treat `context` match with the wrong or null `app_id` as not pinned correctly.

### GraphQL final verification — rule-state fields

```bash
gh api graphql -f query='query($owner:String!, $repo:String!) {
  repository(owner:$owner, name:$repo) {
    branchProtectionRules(first:20) {
      nodes {
        pattern
        allowsForcePushes
        isAdminEnforced
        requiredApprovingReviewCount
        requiresCodeOwnerReviews
        dismissesStaleReviews
        requiresStatusChecks
        requiresStrictStatusChecks
      }
    }
  }
}' -F owner=spletnik -F repo=$REPO
```

If REST and GraphQL disagree after mutation, prefer GraphQL for final rule-state verification and REST for payload/check inspection.

### Null-safe parsing warning

Use null-safe jq access for optional blocks:

```bash
gh api repos/spletnik/$REPO/branches/$BRANCH/protection \
  | jq '.required_pull_request_reviews?.required_approving_review_count // 0'
```
