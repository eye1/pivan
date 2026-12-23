#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if pivan_lib::run_lid_helper_if_requested() {
        return;
    }
    let _admission = match pivan_lib::single_instance::acquire_if_enabled() {
        Ok(guard) => guard,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    };
    pivan_lib::run()
}
