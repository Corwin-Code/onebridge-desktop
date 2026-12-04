fn main() {
    println!("cargo:rerun-if-env-changed=ONEBRIDGE_UPDATER_PUBLIC_KEY");
    println!("cargo:rerun-if-env-changed=ONEBRIDGE_GATEWAY_ORIGIN");
    println!("cargo:rerun-if-env-changed=ONEBRIDGE_TRIAL_CAMPAIGN_ID");
    let source = include_str!("../contracts/onebridge/lock.json");
    let lock: serde_json::Value = serde_json::from_str(source).expect("OneBridge contract lock");
    println!(
        "cargo:rustc-env=ONEBRIDGE_CONTRACT_VERSION={}",
        lock["version"].as_str().expect("contract version")
    );
    println!(
        "cargo:rustc-env=ONEBRIDGE_AUTH_CONTRACT_VERSION={}",
        lock["desktop_auth"]["version"]
            .as_str()
            .expect("desktop login contract version")
    );
    tauri_build::build();

    // Windows: Embed Common Controls v6 manifest for test binaries
    //
    // When running `cargo test`, the generated test executables don't include
    // the standard Tauri application manifest. Without Common Controls v6,
    // `tauri::test` calls fail with STATUS_ENTRYPOINT_NOT_FOUND.
    //
    // This workaround:
    // 1. Embeds the manifest into test binaries via /MANIFEST:EMBED
    // 2. Uses /MANIFEST:NO for the main binary to avoid duplicate resources
    //    (Tauri already handles manifest embedding for the app binary)
    #[cfg(target_os = "windows")]
    {
        let manifest_path = std::path::PathBuf::from(
            std::env::var("CARGO_MANIFEST_DIR").expect("missing CARGO_MANIFEST_DIR"),
        )
        .join("common-controls.manifest");
        let manifest_arg = format!("/MANIFESTINPUT:{}", manifest_path.display());

        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg={}", manifest_arg);
        // Avoid duplicate manifest resources in binary builds.
        println!("cargo:rustc-link-arg-bins=/MANIFEST:NO");
        println!("cargo:rerun-if-changed={}", manifest_path.display());
    }
}
