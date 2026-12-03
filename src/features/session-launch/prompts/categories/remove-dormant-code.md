Category-specific analysis: Remove dormant code

- Resolve the selected epic's repository from its `repos.json`. Before proposing scope, read `clean-code`, `delivery-engineering` and `pragmatic-engineering`, plus the repository's own dead-code, CI and ownership docs where they exist. Do not hard-code another repository's paths, tools or prior tickets.
- Existing gates first: run the repository's established dead-code gates (for example Knip, Vulture or compiler unused warnings) and review their allowlists for reviewed "known dead" debt entries. A clean gate is not the end of the search: look at larger units next.
- Larger units: consider whole features, tools, scripts, doc clusters and CI jobs, not only unused symbols. For each candidate, record:
  - its size and owning CI cost: workflows, steps, local-CI stages and tests that exist only for it;
  - its inbound references that are not from tests, docs or the item itself;
  - real usage evidence, such as task traces or session records that actually used it, separated from maintenance-only commits. Bulk mechanical commits (dependency refreshes, formatting, comment purges) make last-modified dates misleading.
- Prove dormancy from current consumers and real usage history, not from age or a hunch. If evidence is mixed, say so; an unproven candidate is not a removal target.
- Overlap: check prior removal tasks and open tasks that touch the candidates, and link existing owners rather than duplicating them.
- Ask, then create: present a short ranked list of candidates with their evidence, maintenance and CI cost, and what stays unchanged. Separate offline removals (tools, tests, CI, docs) from removals users will notice. Ask the operator for the removal scope, including any adjacent known-dead allowlist items.
- Then create one actionable, revertible removal ticket for the agreed scope. Its packet:
  - lists the exact targets to delete;
  - lists consumers to unwrap and the boundaries that stay;
  - covers de-enrolment from CI, gates, scripts and docs;
  - sets smoke for adjacent behaviour that must keep working;
  - adds a release note when users will see a change.
- If nothing is worth removing, report the bounded findings and create no ticket; never fabricate a quota-driven removal.
- Analysis deletes nothing, and choosing this type grants no Start, deletion, release or deploy authority.
