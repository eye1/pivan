fn main() {
    // Compile the ObjC helper for dev dock icon
    let mut build = cc::Build::new();
    build.file("src/dev_dock_icon.m");
    build.flag("-fobjc-arc");
    build.compile("dev_dock_icon");
    println!("cargo:rerun-if-changed=src/dev_dock_icon.m");

    tauri_build::build()
}
