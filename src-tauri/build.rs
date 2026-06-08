fn package_json_version() -> Option<String> {
    let package_json = std::fs::read_to_string("../package.json").ok()?;
    let marker = "\"version\"";
    let marker_index = package_json.find(marker)?;
    let after_marker = &package_json[marker_index + marker.len()..];
    let colon_index = after_marker.find(':')?;
    let after_colon = after_marker[colon_index + 1..].trim_start();
    let after_open_quote = after_colon.strip_prefix('"')?;
    let end_quote = after_open_quote.find('"')?;
    Some(after_open_quote[..end_quote].to_string())
}

fn main() {
    println!("cargo:rerun-if-changed=../package.json");
    if let Some(version) = package_json_version() {
        println!("cargo:rustc-env=REPOHUB_APP_VERSION={version}");
    }

    // Compile the ObjC helper for dock icons
    let mut build = cc::Build::new();
    build.file("src/dock_icon.m");
    build.flag("-fobjc-arc");
    build.compile("dock_icon");
    println!("cargo:rerun-if-changed=src/dock_icon.m");

    tauri_build::build()
}
