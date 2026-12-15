//! Point d'entrée VAROTRA (la logique est dans varotra_app_lib).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    varotra_app_lib::run()
}
