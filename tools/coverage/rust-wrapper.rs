//! Cargo uses this wrapper only for workspace crates. Dependencies and the
//! build script keep their normal build caches. Never used by the release build.
use std::{env, process::Command};

fn main() {
    let mut args = env::args_os().skip(1);
    let mut compiler = Command::new(args.next().expect("rustc path"));
    let args: Vec<_> = args.collect();
    compiler.args(&args);
    if args.windows(2).any(|pair| {
        pair[0] == "--crate-name" && (pair[1] == "gk_studio" || pair[1] == "gk_studio_lib")
    }) {
        compiler.arg("-Cinstrument-coverage");
    }
    let status = compiler.status().expect("run rustc");
    std::process::exit(status.code().unwrap_or(1));
}
