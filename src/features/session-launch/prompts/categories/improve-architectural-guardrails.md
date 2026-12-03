Category-specific analysis: Improve architectural guardrails

Goal: find rules that exist only as prose and make the build fail when they are broken, so an agent that ignores a rule gets a red check and fixes it itself. Analysis changes nothing; a justified no-ticket outcome is valid, and selecting this type grants no Start.

- Resolve the selected epic's repository from its `repos.json`. Read `clean-code` and `pragmatic-engineering` before proposing scope, and `ci-design` if a CI job would be added.
- Collect candidate rules from `AGENTS.md`, repository docs, skills, epic policy, review findings and recorded friction.
- A good candidate can be decided mechanically and its violation currently fails nothing. Examples: an SDK imported only inside its metered wrapper; raw SQL only in one allowed module; a dependency direction between layers.
- Rules that need judgment stay prose. Do not build a new framework where an existing tool can express the rule.
- Rank candidates by cost of a violation, how often it happens and the cost of the check. Choose one rule, or a few that share one mechanism.
- Use the repository's existing mechanism first: lint rule, import rule, type, test or CI script.
- The ticket either fixes current violations or lists them in a reviewed allowlist that can only shrink. The failure message names the rule and the fix. The prose rule shrinks to a pointer to the check.
- Check duplicate or overlapping tasks, and keep the candidate bounded and independently verifiable.
