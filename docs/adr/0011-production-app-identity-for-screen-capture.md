# 0011. Production smoke needs a stable signed app identity

Related guide: [gotchas](../gotchas.md) (Screen Recording).

## Context

macOS ties Screen Recording permission (TCC) to app and process identity. Pivan spawns Pi RPC as a child, so Pi-driven screenshot smoke tests only work when the production app lives at a stable path and is ideally signed by a stable local codesign identity.

## Decision

- `install-prod.sh` installs the production build to a stable macOS app path.
- `launch-prod.sh` runs the binary inside that `.app` directly instead of using `open`. The direct child inherits `PIVAN_WORKSPACE_ROOT` and the production capture endpoint environment, and app-owned `screencapture` keeps the stable bundle path and signing identity that TCC granted.
- [Production bridge](../dev-bridge/production.md) owns the release-build capture and workspace selection rules. UI-driving smoke runs in development builds.
- `prod_app_identity.sh` reports the identity that matters (app path, bundle identifier, signing team, active process paths) and deliberately does not read the TCC database, which recent macOS versions usually deny. Agents use the report to decide whether a Screen Recording prompt is a real blocker or stale guidance.
- `scripts/package-release-dmg.sh` builds a verified DMG from the installed, signed app for local beta artifacts and operator-approved release handoff. It creates no tags, GitHub releases, notarization tickets or uploads.

## Consequences

- Moving the install path or changing the signing identity invalidates granted permissions.

## Code location

- `install-prod.sh`
- `launch-prod.sh`
- `scripts/package-release-dmg.sh`
- `scripts/prod_app_identity.sh`
