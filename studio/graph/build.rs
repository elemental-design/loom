fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rerun-if-changed=ios/GraphScene.m");
        cc::Build::new()
            .file("ios/GraphScene.m")
            .flag("-fobjc-arc")
            .compile("loom_graph_scene");
    }
}
