fn main() {
    // Compile the ObjC helper for dock icons
    let mut build = cc::Build::new();
    build.file("src/dock_icon.m");
    build.flag("-fobjc-arc");
    build.compile("dock_icon");
    println!("cargo:rerun-if-changed=src/dock_icon.m");

    tauri_build::build()
}
