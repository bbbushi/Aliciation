use serde_json::Value;
use std::{
    fs,
    io,
    path::{Path, PathBuf},
};

/// The optional link belongs to the locally built, signed bundle.
pub fn bundled_checkout() -> Result<Option<PathBuf>, String> {
    if !cfg!(target_os = "macos") {
        return Ok(None);
    }
    let executable = std::env::current_exe().map_err(|_| "无法定位 Alice.app")?;
    let Some(contents) = executable.parent().and_then(Path::parent) else {
        return Ok(None);
    };
    let path = contents.join("Resources/local-checkout.json");
    let metadata = match fs::symlink_metadata(&path) {
        Ok(value) => value,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取 Alice.app 的本地仓库配置".into()),
    };
    if !metadata.is_file() || metadata.len() > 4096 {
        return Err("Alice.app 的本地仓库配置无效".into());
    }
    let invalid = || "Alice.app 的本地仓库配置无效".to_string();
    let data: Value = serde_json::from_slice(&fs::read(path).map_err(|_| invalid())?)
        .map_err(|_| invalid())?;
    let path = PathBuf::from(data["path"].as_str().ok_or_else(invalid)?);
    validate(&path).map(Some)
}

pub fn validate(path: &Path) -> Result<PathBuf, String> {
    let invalid = || "找不到绑定的 Alice 仓库或仓库里的 .venv，请核对目录后重新打开 Alice".to_string();
    if !path.is_absolute() {
        return Err(invalid());
    }
    let repo = path.canonicalize().map_err(|_| invalid())?;
    if !(repo.join(".git").exists()
        && repo.join("alice/__main__.py").is_file()
        && repo.join("web/index.html").is_file()
        && python(&repo).is_file())
    {
        return Err(invalid());
    }
    Ok(repo)
}

pub fn python(repo: &Path) -> PathBuf {
    if cfg!(windows) {
        repo.join(".venv/Scripts/python.exe")
    } else {
        repo.join(".venv/bin/python")
    }
}
