// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Production overlap is ordinary admission. Conflicting effects coordinate
    // at their workspace owners; no app/PID lock drains existing Pi sessions.
    pivan_lib::run()
}
