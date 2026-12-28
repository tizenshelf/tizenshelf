// SPDX-License-Identifier: GPL-3.0-only
//! The installer's update of itself. The page asks for the latest release and for the release's
//! SHA256SUMS and its Sigstore bundle, and checks the signature (src/update.ts). Then it gives the
//! hash of this system's package: the host downloads the package, compares the hash, and hands
//! the file to what installs it. Only files of the project's releases are fetched.

use sha2::{Digest, Sha256};
use std::collections::hash_map::RandomState;
use std::ffi::OsStr;
use std::hash::{BuildHasher, Hasher};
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
    let base = std::env::temp_dir();
    clean(&base, "");
    save(&base, tag, &name, &bytes)
}

/// Every folder of a downloaded package starts with this; the release's tag follows.
const FOLDER: &str = "tizenshelf-installer-update-";

/// Deletes the packages of release `tag` ("" for all) below `base`. Windows and the software app on
/// Linux read the package after this program handed it over, so the version it installs deletes it.
pub fn clean(base: &Path, tag: &str) {
    let prefix = match tag {
        "" => FOLDER.to_string(),
        tag => format!("{FOLDER}{tag}_"),
    };
    for entry in std::fs::read_dir(base).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(&prefix) {
            // (another user's folder stays: it cannot be deleted from here)
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Writes the package into a new folder that only this user can change. In a shared /tmp another
/// user could make a folder of a known name first, and change the file after its hash was checked.
fn save(base: &Path, tag: &str, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let number = RandomState::new().build_hasher().finish();
    let dir = base.join(format!("{FOLDER}{tag}_{number:016x}"));
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    // (fails when the name is taken: nobody else's folder is ever used)
    builder.create(&dir).map_err(|error| error.to_string())?;
    let file = dir.join(name);
    std::fs::write(&file, bytes).map_err(|error| error.to_string())?;
    Ok(file)
}

/// Hands the package to what installs it. Returns true when this program must end for it.
pub fn install(file: &Path) -> Result<bool, String> {
    if cfg!(windows) {
        // The new package replaces this one; it waits until this program has ended.
        Command::new("msiexec")
            .args(msi_args(file))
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

/// The package (Tauri's main.wxs) starts the new app after a passive install with AUTOLAUNCHAPP only.
fn msi_args(file: &Path) -> [&OsStr; 4] {
    [
        "/i".as_ref(),
        file.as_os_str(),
        "/passive".as_ref(),
        "AUTOLAUNCHAPP=True".as_ref(),
    ]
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
    let copied = swap_app(&app, |to| run(Command::new("ditto").arg(&source).arg(to)));
    let _ = run(Command::new("hdiutil").arg("detach").arg(&mount));
    copied?;
    clean(&std::env::temp_dir(), "");
    run(Command::new("open").arg("-n").arg(&app))
}

/// Puts the app that `copy` writes in the place of `app`. A failure leaves an app that opens: the
/// new one is written beside the old one, which goes only after the new one has its name.
fn swap_app(app: &Path, copy: impl FnOnce(&Path) -> Result<(), String>) -> Result<(), String> {
    // (names that end in .app open too, should the computer stop between the two renames)
    let (new, old) = (app.with_extension("new.app"), app.with_extension("old.app"));
    // (left over by an update that was cut off)
    let _ = std::fs::remove_dir_all(&new);
    let _ = std::fs::remove_dir_all(&old);
    let swapped = copy(&new).and_then(|()| {
        std::fs::rename(app, &old).map_err(|error| error.to_string())?;
        std::fs::rename(&new, app).map_err(|error| {
            let _ = std::fs::rename(&old, app);
            error.to_string()
        })
    });
    let _ = std::fs::remove_dir_all(if swapped.is_ok() { &old } else { &new });
    swapped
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

    /// An empty folder of this test's own.
    fn folder(test: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tizenshelf-test-{}-{test}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        dir
    }

    #[test]
    fn a_failed_update_of_the_app_leaves_the_old_one() {
        let dir = folder("swap");
        let app = dir.join("Installer.app");
        std::fs::create_dir(&app).unwrap();
        std::fs::write(app.join("binary"), "old").unwrap();
        // A full disk: the copy stops in the middle.
        let failed = swap_app(&app, |to| {
            std::fs::create_dir_all(to).unwrap();
            std::fs::write(to.join("half"), "").unwrap();
            Err("no space".into())
        });
        assert_eq!(failed, Err("no space".into()));
        assert_eq!(std::fs::read_to_string(app.join("binary")).unwrap(), "old");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        swap_app(&app, |to| {
            std::fs::create_dir(to).unwrap();
            std::fs::write(to.join("binary"), "new").map_err(|error| error.to_string())
        })
        .unwrap();
        assert_eq!(std::fs::read_to_string(app.join("binary")).unwrap(), "new");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_package_is_kept_where_only_its_owner_can_change_it() {
        use std::os::unix::fs::PermissionsExt;
        let dir = folder("save");
        // Another user of the computer made this folder first.
        let taken = dir.join("tizenshelf-installer-update");
        std::fs::create_dir(&taken).unwrap();
        let first = save(&dir, "v1.2.3", "package.deb", b"one").unwrap();
        let second = save(&dir, "v1.2.3", "package.deb", b"two").unwrap();
        for file in [&first, &second] {
            let own = file.parent().unwrap();
            assert_ne!(own, taken);
            let mode = std::fs::metadata(own).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o700);
        }
        assert_ne!(first, second);
        assert_eq!(std::fs::read(&first).unwrap(), b"one");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_new_version_deletes_the_package_that_installed_it() {
        let dir = folder("clean");
        std::fs::create_dir(dir.join("of-another-program")).unwrap();
        let used = save(&dir, "v1.2.3", "package.deb", b"one").unwrap();
        let waits = save(&dir, "v1.2.3-rc.1", "package.deb", b"two").unwrap();
        clean(&dir, "v1.2.3");
        assert!(!used.exists());
        assert!(!used.parent().unwrap().exists());
        // One that the software app may still be asked to install stays until the next download.
        assert!(waits.exists());
        clean(&dir, "");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_windows_installer_starts_the_new_app() {
        let args = msi_args(Path::new("package.msi"));
        assert!(args.contains(&OsStr::new("AUTOLAUNCHAPP=True")));
    }
}
