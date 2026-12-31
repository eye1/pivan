use super::require_app_support_dir;
use std::{fs, path::PathBuf};

pub(super) const BOUNDARY_ASSETS: &[(&str, &str)] = &[
    (
        "toolBoundaryRoots.ts",
        include_str!("../../../src/piExtensions/toolBoundaryRoots.ts"),
    ),
    (
        "toolBoundaryWords.ts",
        include_str!("../../../src/piExtensions/toolBoundaryWords.ts"),
    ),
    (
        "toolBoundaryProtected.ts",
        include_str!("../../../src/piExtensions/toolBoundaryProtected.ts"),
    ),
    (
        "toolBoundaryBaseline.ts",
        include_str!("../../../src/piExtensions/toolBoundaryBaseline.ts"),
    ),
    (
        "toolBoundaryPrimaryGit.ts",
        include_str!("../../../src/piExtensions/toolBoundaryPrimaryGit.ts"),
    ),
    (
        "pivanBoundaryRuntime.mjs",
        include_str!("../../../src/piExtensions/pivanBoundaryRuntime.mjs"),
    ),
    (
        "toolBoundaryContext.ts",
        include_str!("../../../src/piExtensions/toolBoundaryContext.ts"),
    ),
    (
        "toolBoundaryParser.ts",
        include_str!("../../../src/piExtensions/toolBoundaryParser.ts"),
    ),
    (
        "toolBoundaryPaths.ts",
        include_str!("../../../src/piExtensions/toolBoundaryPaths.ts"),
    ),
    (
        "toolBoundaryPiPaths.ts",
        include_str!("../../../src/piExtensions/toolBoundaryPiPaths.ts"),
    ),
    (
        "toolBoundaryPolicy.ts",
        include_str!("../../../src/piExtensions/toolBoundaryPolicy.ts"),
    ),
    (
        "bashReadInference.ts",
        include_str!("../../../src/piExtensions/bashReadInference.ts"),
    ),
    (
        "bashReadWords.ts",
        include_str!("../../../src/piExtensions/bashReadWords.ts"),
    ),
    (
        "bashReadCommands.ts",
        include_str!("../../../src/piExtensions/bashReadCommands.ts"),
    ),
    (
        "bashReadSteps.ts",
        include_str!("../../../src/piExtensions/bashReadSteps.ts"),
    ),
    (
        "bashReadSources.ts",
        include_str!("../../../src/piExtensions/bashReadSources.ts"),
    ),
    (
        "bashReadEstimate.ts",
        include_str!("../../../src/piExtensions/bashReadEstimate.ts"),
    ),
    (
        "pivanLogOrigin.mjs",
        include_str!("../../../src/piExtensions/pivanLogOrigin.mjs"),
    ),
    (
        "pivanToolBoundaryGuard.ts",
        include_str!("../../../src/piExtensions/pivanToolBoundaryGuard.ts"),
    ),
];

pub(super) fn materialize_pivan_tool_boundary_guard() -> Result<PathBuf, String> {
    let guard_dir = require_app_support_dir()?.join("pi-extensions");
    fs::create_dir_all(&guard_dir).map_err(|error| {
        format!(
            "Failed to create Pivan Pi extension directory {}: {error}",
            guard_dir.display()
        )
    })?;
    for (name, source) in BOUNDARY_ASSETS {
        let path = guard_dir.join(name);
        if fs::read_to_string(&path).ok().as_deref() != Some(source) {
            crate::atomic_file::replace_preserving_mode(&path, source.as_bytes())
                .map_err(|e| format!("Failed to materialize Pivan boundary asset {name}: {e}"))?;
        }
    }
    Ok(guard_dir.join("pivanBoundaryRuntime.mjs"))
}
