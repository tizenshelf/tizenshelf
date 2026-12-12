// SPDX-License-Identifier: GPL-3.0-only
//! The installer's update of itself. The page asks for the latest release and for the release's
//! SHA256SUMS and its Sigstore bundle, and checks the signature (src/update.ts). Then it gives the
//! hash of this system's package: the host downloads the package, compares the hash, and hands
//! the file to what installs it. Only files of the project's releases are fetched.

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

/// Where the releases are. A test build (scripts/build.mjs, TIZENSHELF_TEST_RELEASES) puts a local
/// fake release here instead.
const RELEASES: &str = match option_env!("TIZENSHELF_TEST_RELEASES") {
    Some(base) => base,
    None => "https://github.com/tizenshelf/tizenshelf/releases/",
};
const LATEST_API: &str = "https://api.github.com/repos/tizenshelf/tizenshelf/releases/latest";
const MAX_TEXT: u64 = 1024 * 1024;
const MAX_PACKAGE: u64 = 256 * 1024 * 1024;

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(30)))
        .timeout_global(Some(Duration::from_secs(600)))
        .user_agent("tizenshelf-installer")
        .build()
        .into()
}

/// A release tag as the releases name them: v1.2.3 or v1.2.3-rc.1.
fn valid_tag(tag: &str) -> bool {
    let Some(rest) = tag.strip_prefix('v') else {
        return false;
    };
    let (version, suffix) = rest.split_once('-').unwrap_or((rest, ""));
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
        && suffix
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'-')
}

fn file_url(tag: &str, file: &str) -> Result<String, String> {
    if !valid_tag(tag) {
        return Err(format!("Not a release tag: {tag}"));
    }
    Ok(format!("{RELEASES}download/{tag}/{file}"))
}

fn get_text(url: &str) -> Result<String, String> {
    agent()
        .get(url)
        .header("accept", "application/vnd.github+json")
        .call()
        .map_err(|error| error.to_string())?
        .body_mut()
        .with_config()
        .limit(MAX_TEXT)
        .read_to_string()
        .map_err(|error| error.to_string())
}

/// GitHub's answer about the latest release (JSON). A test build reads `latest.json` of its fake.
pub fn latest() -> Result<String, String> {
    if option_env!("TIZENSHELF_TEST_RELEASES").is_some() {
        return get_text(&format!("{RELEASES}latest.json"));
    }
    get_text(LATEST_API)
}

/// SHA256SUMS or its Sigstore bundle of release `tag`.
pub fn checks(tag: &str, file: &str) -> Result<String, String> {
    if file != "SHA256SUMS" && file != "SHA256SUMS.sigstore.json" {
        return Err(format!("Not a check file: {file}"));
    }
    get_text(&file_url(tag, file)?)
}

/// The release file of the package this program came from.
pub fn package() -> String {
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };
    let (system, kind) = if cfg!(windows) {
        ("windows", "msi")
    } else if cfg!(target_os = "macos") {
        ("macos", "dmg")
    } else if Path::new("/.flatpak-info").exists() {
        ("linux", "flatpak")
    } else if Path::new("/var/lib/dpkg/status").exists() {
        ("linux", "deb")
    } else {
        ("linux", "rpm")
    };
    format!("tizenshelf-installer-{system}-{arch}.{kind}")
}

/// Downloads this system's package of release `tag`, checks it has `sha256` (from the signed
/// SHA256SUMS), and returns where it is.
pub fn download(tag: &str, sha256: &str) -> Result<PathBuf, String> {
    let name = package();
    let mut answer = agent()
        .get(&file_url(tag, &name)?)
        .call()
        .map_err(|error| error.to_string())?;
    let bytes = answer
        .body_mut()
        .with_config()
        .limit(MAX_PACKAGE)
        .read_to_vec()
        .map_err(|error| error.to_string())?;
    let hash: String = Sha256::digest(&bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if !hash.eq_ignore_ascii_case(sha256) {
        return Err(format!("{name} is not the file of the signed list"));
    }
    let dir = std::env::temp_dir().join("tizenshelf-installer-update");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let file = dir.join(name);
    std::fs::write(&file, bytes).map_err(|error| error.to_string())?;
    Ok(file)
}

/// Hands the package to what installs it. Returns true when this program must end for it.
pub fn install(file: &Path) -> Result<bool, String> {
    if cfg!(windows) {
        // The new package replaces this one; it waits until this program has ended.
        Command::new("msiexec")
            .arg("/i")
            .arg(file)
            .arg("/passive")
            .spawn()
            .map_err(|error| error.to_string())?;
        Ok(true)
    } else if cfg!(target_os = "macos") {
        replace_app(file)?;
        Ok(true)
    } else {
        // The system's software app (from the Flatpak, the one the portal names) installs it.
        let status = Command::new("xdg-open")
            .arg(file)
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() {
            Ok(false)
        } else {
            Err("No program opens the package".into())
        }
    }
}

/// macOS: the app bundle from the disk image replaces this one, and the new one starts.
fn replace_app(dmg: &Path) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let app = exe
        .ancestors()
        .nth(3)
        .filter(|path| path.extension().is_some_and(|extension| extension == "app"))
        .ok_or("This program is not in an app bundle")?
        .to_path_buf();
    let mount = std::env::temp_dir().join("tizenshelf-installer-dmg");
    let run = |command: &mut Command| -> Result<(), String> {
        let status = command.status().map_err(|error| error.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("{command:?} failed"))
        }
    };
    // The disk image shows the licence first; hdiutil reads the agreement from its input.
    let mut attach = Command::new("hdiutil")
        .args(["attach", "-nobrowse", "-readonly", "-mountpoint"])
        .arg(&mount)
        .arg(dmg)
        .env("PAGER", "cat")
        .stdin(std::process::Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    if let Some(mut input) = attach.stdin.take() {
        use std::io::Write;
        let _ = input.write_all(b"Y\n");
    }
    if !attach.wait().map_err(|error| error.to_string())?.success() {
        return Err("The disk image did not open".into());
    }
    let source = mount.join(app.file_name().ok_or("no app name")?);
    let copied = run(Command::new("rm").arg("-rf").arg(&app))
        .and_then(|()| run(Command::new("ditto").arg(&source).arg(&app)));
    let _ = run(Command::new("hdiutil").arg("detach").arg(&mount));
    copied?;
    run(Command::new("open").arg("-n").arg(&app))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_release_tags_and_check_files_are_fetched() {
        assert!(valid_tag("v0.9.0"));
        assert!(valid_tag("v1.2.3-rc.1"));
        for tag in [
            "0.9.0",
            "v0.9",
            "v0.9.0/../x",
            "v0.9.0?x",
            "v0.9.0-a/b",
            "v.1.2",
        ] {
            assert!(file_url(tag, "SHA256SUMS").is_err(), "{tag}");
        }
        assert!(checks("v0.9.0", "../SHA256SUMS").is_err());
        assert_eq!(
            file_url("v0.9.0", "SHA256SUMS").unwrap(),
            format!("{RELEASES}download/v0.9.0/SHA256SUMS")
        );
    }
}
