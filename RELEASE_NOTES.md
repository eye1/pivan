# Release Notes

Pivan keeps this file as the lightweight published release-note index and current-cycle entry point. Feature branches add task-time entries as separate files under `release-notes/unreleased/`; release-cut work validates and promotes those fragments into one file per shipped version under `release-notes/releases/` so agents can open this index without reading all historical bodies.

**Current app version:** 0.8.11
**Version source of truth:** `package.json` `version`, mirrored into `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` and checked by `npm run version:check`.

## Unreleased

Use this section for changes that have already been promoted into the published changelog but have not shipped in a dated version yet. New feature/task branches should add fragments under `release-notes/unreleased/` instead of adding bullets here. When cutting a release, validate/copy pending fragments, write the dated version notes to `release-notes/releases/x.y.z.md`, update the app version metadata, delete consumed fragments, refresh the published release links below, and leave empty category headings under `Unreleased`.

### Added

### Changed

### Fixed

### Removed

### Security

### Internal


## Published releases

- [0.8.11 — 2026-12-31](release-notes/releases/0.8.11.md)
- [0.8.10 — 2026-12-31](release-notes/releases/0.8.10.md)
- [0.8.9 — 2026-12-28](release-notes/releases/0.8.9.md)
- [0.8.8 — 2026-12-28](release-notes/releases/0.8.8.md)
- [0.8.7 — 2026-12-27](release-notes/releases/0.8.7.md)
- [0.8.6 — 2026-12-26](release-notes/releases/0.8.6.md)
- [0.8.5 — 2026-12-26](release-notes/releases/0.8.5.md)
- [0.8.4 — 2026-12-25](release-notes/releases/0.8.4.md)
- [0.8.3 — 2026-12-25](release-notes/releases/0.8.3.md)
- [0.8.2 — 2026-12-25](release-notes/releases/0.8.2.md)
- [0.8.1 — 2026-12-24](release-notes/releases/0.8.1.md)
- [0.8.0 — 2026-12-24](release-notes/releases/0.8.0.md)
- [0.7.3 — 2026-12-23](release-notes/releases/0.7.3.md)
- [0.7.2 — 2026-12-23](release-notes/releases/0.7.2.md)
- [0.7.1 — 2026-12-23](release-notes/releases/0.7.1.md)
- [0.7.0 — 2026-12-22](release-notes/releases/0.7.0.md)
- [0.6.4 — 2026-12-20](release-notes/releases/0.6.4.md)
- [0.6.3 — 2026-12-19](release-notes/releases/0.6.3.md)
- [0.6.2 — 2026-12-18](release-notes/releases/0.6.2.md)
- [0.6.1 — 2026-12-18](release-notes/releases/0.6.1.md)
- [0.6.0 — 2026-12-17](release-notes/releases/0.6.0.md)
- [0.5.20 — 2026-12-15](release-notes/releases/0.5.20.md)
- [0.5.19 — 2026-12-14](release-notes/releases/0.5.19.md)
- [0.5.18 — 2026-12-14](release-notes/releases/0.5.18.md)
- [0.5.17 — 2026-12-14](release-notes/releases/0.5.17.md)
- [0.5.16 — 2026-12-11](release-notes/releases/0.5.16.md)
- [0.5.15 — 2026-12-11](release-notes/releases/0.5.15.md)
- [0.5.14 — 2026-12-10](release-notes/releases/0.5.14.md)
- [0.5.13 — 2026-12-07](release-notes/releases/0.5.13.md)
- [0.5.12 — 2026-12-07](release-notes/releases/0.5.12.md)
- [0.5.11 — 2026-12-06](release-notes/releases/0.5.11.md)
- [0.5.10 — 2026-12-05](release-notes/releases/0.5.10.md)
- [0.5.9 — 2026-12-03](release-notes/releases/0.5.9.md)
- [0.5.8 — 2026-12-03](release-notes/releases/0.5.8.md)
- [0.5.7 — 2026-12-02](release-notes/releases/0.5.7.md)
- [0.5.6 — 2026-11-30](release-notes/releases/0.5.6.md)
- [0.5.5 — 2026-11-26](release-notes/releases/0.5.5.md)
- [0.5.4 — 2026-11-25](release-notes/releases/0.5.4.md)
- [0.5.3 — 2026-11-24](release-notes/releases/0.5.3.md)
- [0.5.2 — 2026-11-23](release-notes/releases/0.5.2.md)
- [0.5.1 — 2026-11-23](release-notes/releases/0.5.1.md)
- [0.5.0 — 2026-11-22](release-notes/releases/0.5.0.md)
- [0.4.13 — 2026-11-22](release-notes/releases/0.4.13.md)
- [0.4.12 — 2026-11-20](release-notes/releases/0.4.12.md)
- [0.4.11 — 2026-11-20](release-notes/releases/0.4.11.md)
- [0.4.10 — 2026-11-20](release-notes/releases/0.4.10.md)
- [0.4.9 — 2026-11-19](release-notes/releases/0.4.9.md)
- [0.4.8 — 2026-11-19](release-notes/releases/0.4.8.md)
- [0.4.7 — 2026-11-18](release-notes/releases/0.4.7.md)
- [0.4.6 — 2026-11-17](release-notes/releases/0.4.6.md)
- [0.4.5 — 2026-11-16](release-notes/releases/0.4.5.md)
- [0.4.4 — 2026-11-16](release-notes/releases/0.4.4.md)
- [0.4.3 — 2026-11-15](release-notes/releases/0.4.3.md)
- [0.4.2 — 2026-11-13](release-notes/releases/0.4.2.md)
- [0.4.1 — 2026-11-13](release-notes/releases/0.4.1.md)
- [0.4.0 — 2026-11-12](release-notes/releases/0.4.0.md)
- [0.3.17 — 2026-11-12](release-notes/releases/0.3.17.md)
- [0.3.16 — 2026-11-11](release-notes/releases/0.3.16.md)
- [0.3.15 — 2026-11-11](release-notes/releases/0.3.15.md)
- [0.3.14 — 2026-11-10](release-notes/releases/0.3.14.md)
- [0.3.13 — 2026-11-10](release-notes/releases/0.3.13.md)
- [0.3.12 — 2026-11-09](release-notes/releases/0.3.12.md)
- [0.3.11 — 2026-11-08](release-notes/releases/0.3.11.md)
- [0.3.10 — 2026-11-08](release-notes/releases/0.3.10.md)
- [0.3.9 — 2026-11-07](release-notes/releases/0.3.9.md)
- [0.3.8 — 2026-11-06](release-notes/releases/0.3.8.md)
- [0.3.7 — 2026-11-06](release-notes/releases/0.3.7.md)
- [0.3.6 — 2026-11-06](release-notes/releases/0.3.6.md)
- [0.3.5 — 2026-11-05](release-notes/releases/0.3.5.md)
- [0.3.4 — 2026-11-05](release-notes/releases/0.3.4.md)
- [0.3.3 — 2026-11-05](release-notes/releases/0.3.3.md)
- [0.3.2 — 2026-11-04](release-notes/releases/0.3.2.md)
- [0.3.1 — 2026-11-04](release-notes/releases/0.3.1.md)
- [0.3.0 — 2026-11-04](release-notes/releases/0.3.0.md)
- [0.2.44 — 2026-11-04](release-notes/releases/0.2.44.md)
- [0.2.43 — 2026-11-03](release-notes/releases/0.2.43.md)
- [0.2.42 — 2026-11-03](release-notes/releases/0.2.42.md)
- [0.2.41 — 2026-11-03](release-notes/releases/0.2.41.md)
- [0.2.40 — 2026-11-02](release-notes/releases/0.2.40.md)
- [0.2.39 — 2026-11-02](release-notes/releases/0.2.39.md)
- [0.2.38 — 2026-11-01](release-notes/releases/0.2.38.md)
- [0.2.37 — 2026-10-31](release-notes/releases/0.2.37.md)
- [0.2.36 — 2026-10-30](release-notes/releases/0.2.36.md)
- [0.2.35 — 2026-10-30](release-notes/releases/0.2.35.md)
- [0.2.34 — 2026-10-29](release-notes/releases/0.2.34.md)
- [0.2.33 — 2026-10-28](release-notes/releases/0.2.33.md)
- [0.2.32 — 2026-10-28](release-notes/releases/0.2.32.md)
- [0.2.31 — 2026-10-27](release-notes/releases/0.2.31.md)
- [0.2.30 — 2026-10-26](release-notes/releases/0.2.30.md)
- [0.2.29 — 2026-10-25](release-notes/releases/0.2.29.md)
- [0.2.28 — 2026-10-23](release-notes/releases/0.2.28.md)
- [0.2.27 — 2026-10-22](release-notes/releases/0.2.27.md)
- [0.2.26 — 2026-10-21](release-notes/releases/0.2.26.md)
- [0.2.25 — 2026-10-20](release-notes/releases/0.2.25.md)
- [0.2.24 — 2026-10-19](release-notes/releases/0.2.24.md)
- [0.2.23 — 2026-10-16](release-notes/releases/0.2.23.md)
- [0.2.22 — 2026-10-15](release-notes/releases/0.2.22.md)
- [0.2.21 — 2026-10-15](release-notes/releases/0.2.21.md)
- [0.2.20 — 2026-10-14](release-notes/releases/0.2.20.md)
- [0.2.19 — 2026-10-13](release-notes/releases/0.2.19.md)
- [0.2.18 — 2026-10-12](release-notes/releases/0.2.18.md)
- [0.2.17 — 2026-10-12](release-notes/releases/0.2.17.md)
- [0.2.16 — 2026-10-11](release-notes/releases/0.2.16.md)
- [0.2.15 — 2026-10-11](release-notes/releases/0.2.15.md)
- [0.2.14 — 2026-10-10](release-notes/releases/0.2.14.md)
- [0.2.13 — 2026-10-09](release-notes/releases/0.2.13.md)
- [0.2.12 — 2026-10-09](release-notes/releases/0.2.12.md)
- [0.2.11 — 2026-10-08](release-notes/releases/0.2.11.md)
- [0.2.10 — 2026-10-08](release-notes/releases/0.2.10.md)
- [0.2.9 — 2026-10-08](release-notes/releases/0.2.9.md)
- [0.2.8 — 2026-10-08](release-notes/releases/0.2.8.md)
- [0.2.7 — 2026-10-07](release-notes/releases/0.2.7.md)
- [0.2.6 — 2026-10-07](release-notes/releases/0.2.6.md)
- [0.2.5 — 2026-10-07](release-notes/releases/0.2.5.md)
- [0.2.4 — 2026-10-07](release-notes/releases/0.2.4.md)
- [0.2.3 — 2026-10-06](release-notes/releases/0.2.3.md)
- [0.2.2 — 2026-10-06](release-notes/releases/0.2.2.md)
- [0.2.1 — 2026-10-06](release-notes/releases/0.2.1.md)
- [0.2.0 — 2026-10-06](release-notes/releases/0.2.0.md)
- [0.1.60 — 2026-10-06](release-notes/releases/0.1.60.md)
- [0.1.59 — 2026-10-05](release-notes/releases/0.1.59.md)
- [0.1.58 — 2026-10-05](release-notes/releases/0.1.58.md)
- [0.1.57 — 2026-10-05](release-notes/releases/0.1.57.md)
- [0.1.56 — 2026-10-05](release-notes/releases/0.1.56.md)
- [0.1.55 — 2026-10-04](release-notes/releases/0.1.55.md)
- [0.1.54 — 2026-10-02](release-notes/releases/0.1.54.md)
- [0.1.53 — 2026-10-02](release-notes/releases/0.1.53.md)
- [0.1.52 — 2026-09-30](release-notes/releases/0.1.52.md)
- [0.1.51 — 2026-09-30](release-notes/releases/0.1.51.md)
- [0.1.50 — 2026-09-29](release-notes/releases/0.1.50.md)
- [0.1.49 — 2026-09-29](release-notes/releases/0.1.49.md)
- [0.1.48 — 2026-09-27](release-notes/releases/0.1.48.md)
- [0.1.47 — 2026-09-26](release-notes/releases/0.1.47.md)
- [0.1.46 — 2026-09-24](release-notes/releases/0.1.46.md)
- [0.1.45 — 2026-09-23](release-notes/releases/0.1.45.md)
- [0.1.44 — 2026-09-22](release-notes/releases/0.1.44.md)
- [0.1.43 — 2026-09-21](release-notes/releases/0.1.43.md)
- [0.1.42 — 2026-09-20](release-notes/releases/0.1.42.md)
- [0.1.41 — 2026-09-19](release-notes/releases/0.1.41.md)
- [0.1.40 — 2026-09-18](release-notes/releases/0.1.40.md)
- [0.1.39 — 2026-09-15](release-notes/releases/0.1.39.md)
- [0.1.38 — 2026-09-14](release-notes/releases/0.1.38.md)
- [0.1.37 — 2026-09-11](release-notes/releases/0.1.37.md)
- [0.1.36 — 2026-09-10](release-notes/releases/0.1.36.md)
- [0.1.35 — 2026-09-09](release-notes/releases/0.1.35.md)
- [0.1.34 — 2026-09-08](release-notes/releases/0.1.34.md)
- [0.1.33 — 2026-09-08](release-notes/releases/0.1.33.md)
- [0.1.32 — 2026-09-07](release-notes/releases/0.1.32.md)
- [0.1.31 — 2026-08-31](release-notes/releases/0.1.31.md)
- [0.1.30 — 2026-08-24](release-notes/releases/0.1.30.md)
- [0.1.29 — 2026-08-19](release-notes/releases/0.1.29.md)
- [0.1.28 — 2026-08-18](release-notes/releases/0.1.28.md)
- [0.1.27 — 2026-08-14](release-notes/releases/0.1.27.md)
- [0.1.26 — 2026-08-14](release-notes/releases/0.1.26.md)
- [0.1.25 — 2026-08-12](release-notes/releases/0.1.25.md)
- [0.1.24 — 2026-08-11](release-notes/releases/0.1.24.md)
- [0.1.23 — 2026-07-21](release-notes/releases/0.1.23.md)
- [0.1.22 — 2026-07-17](release-notes/releases/0.1.22.md)
- [0.1.21 — 2026-07-16](release-notes/releases/0.1.21.md)
- [0.1.20 — 2026-07-14](release-notes/releases/0.1.20.md)
- [0.1.19 — 2026-07-14](release-notes/releases/0.1.19.md)
- [0.1.18 — 2026-07-14](release-notes/releases/0.1.18.md)
- [0.1.17 — 2026-07-14](release-notes/releases/0.1.17.md)
- [0.1.16 — 2026-07-14](release-notes/releases/0.1.16.md)
- [0.1.15 — 2026-07-08](release-notes/releases/0.1.15.md)
- [0.1.14 — 2026-07-06](release-notes/releases/0.1.14.md)
- [0.1.13 — 2026-07-06](release-notes/releases/0.1.13.md)
- [0.1.12 — 2026-07-03](release-notes/releases/0.1.12.md)
- [0.1.11 — 2026-07-02](release-notes/releases/0.1.11.md)
- [0.1.10 — 2026-07-01](release-notes/releases/0.1.10.md)
- [0.1.9 — 2026-06-30](release-notes/releases/0.1.9.md)
- [0.1.8 — 2026-06-29](release-notes/releases/0.1.8.md)
- [0.1.7 — 2026-06-24](release-notes/releases/0.1.7.md)
- [0.1.6 — 2026-06-22](release-notes/releases/0.1.6.md)
- [0.1.5 — 2026-06-19](release-notes/releases/0.1.5.md)
- [0.1.4 — 2026-06-18](release-notes/releases/0.1.4.md)
- [0.1.3 — 2026-06-17](release-notes/releases/0.1.3.md)
- [0.1.2 — 2026-06-16](release-notes/releases/0.1.2.md)
- [0.1.1 — 2026-06-15](release-notes/releases/0.1.1.md)

## Entry format

Use the most specific heading that applies (`Added`, `Changed`, `Fixed`, `Removed`, `Security`, or `Internal`). Keep each bullet concise and operator-facing first:

```markdown
- T0123 / PR #45 — Operator-facing summary.
  - Technical: implementation detail useful to maintainers, if relevant.
  - Risk/Migration: required operator action, compatibility concern, or rollback note, if relevant.
```

## When a task needs an entry

Add a release-note fragment for changes that affect operators, users, install/build behavior, app workflow, task lifecycle behavior, persistence, integration contracts, public docs, or repo operation. Use `release-notes/unreleased/TNNN-short-slug.md`; release-cut work promotes reviewed fragments into the appropriate per-version file and refreshes this index.

A task can record “no release note needed” in its checklist/trace instead of editing this file when the change is only tests, refactoring with no behavior change, chores with no repo-operation impact, or an abandoned/experimental change that does not ship.

Multi-repo tasks update each affected repo’s release notes independently. If only one repo has a shippable/operator-facing change, only that repo needs an entry.
