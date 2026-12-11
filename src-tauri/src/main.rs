// Desktop entry (handy for testing the shell on a PC); Android uses lib.rs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    electronix_dnc_android_lib::run()
}
