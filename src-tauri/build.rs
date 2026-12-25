fn main() {
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build();
    // tauri-build links resource.lib only into binaries. The library test
    // harness needs the same Common Controls v6 manifest for Tauri's mock app.
    if std::env::var("TARGET").unwrap().ends_with("windows-msvc") {
        println!(
            "cargo:rustc-link-search=native={}",
            std::env::var("OUT_DIR").unwrap()
        );
    }
}
