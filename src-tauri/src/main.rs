// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Single-instance guard — exits immediately if another instance is running.
    let _guard = repohub_gui_lib::single_instance::acquire_single_instance_lock();
    repohub_gui_lib::run()
}
