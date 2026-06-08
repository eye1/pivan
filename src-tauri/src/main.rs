// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Release builds keep singleton behavior; dev builds allow isolated worktree instances.
    let _guard = repohub_gui_lib::single_instance::acquire_single_instance_lock_if_enabled();
    repohub_gui_lib::run()
}
