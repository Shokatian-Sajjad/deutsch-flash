use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

fn ensure_app_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data dir: {}", e))?;
    }
    Ok(dir)
}

fn secrets_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(ensure_app_dir(app)?.join("device_secrets.json"))
}

fn read_secrets_map(app: &AppHandle) -> Result<HashMap<String, String>, String> {
    let path = secrets_file_path(app)?;
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed to read secrets: {}", e))?;
    let parsed: HashMap<String, String> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(parsed)
}

fn write_secrets_map(app: &AppHandle, map: &HashMap<String, String>) -> Result<(), String> {
    let path = secrets_file_path(app)?;
    let tmp_path = path.with_extension("json.tmp");
    let serialized =
        serde_json::to_string_pretty(map).map_err(|e| format!("Serialize error: {}", e))?;
    fs::write(&tmp_path, serialized).map_err(|e| format!("Failed to write secrets: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
    }

    fs::rename(&tmp_path, &path).map_err(|e| format!("Failed to commit secrets file: {}", e))?;
    Ok(())
}

#[tauri::command]
fn get_device_secret(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let map = read_secrets_map(&app)?;
    Ok(map.get(&key).cloned())
}

#[tauri::command]
fn set_device_secret(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let mut map = read_secrets_map(&app)?;
    if value.trim().is_empty() {
        map.remove(&key);
    } else {
        map.insert(key, value);
    }
    write_secrets_map(&app, &map)
}

#[tauri::command]
fn delete_device_secret(app: AppHandle, key: String) -> Result<(), String> {
    let mut map = read_secrets_map(&app)?;
    map.remove(&key);
    write_secrets_map(&app, &map)
}

#[tauri::command]
fn save_recovery_backup(app: AppHandle, json_content: String) -> Result<(), String> {
    let path = ensure_app_dir(&app)?.join("local_recovery_v1.json");
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, json_content)
        .map_err(|e| format!("Failed to write recovery backup: {}", e))?;
    fs::rename(&tmp_path, &path)
        .map_err(|e| format!("Failed to commit recovery backup: {}", e))?;
    Ok(())
}

#[tauri::command]
fn load_recovery_backup(app: AppHandle) -> Result<Option<String>, String> {
    let path = ensure_app_dir(&app)?.join("local_recovery_v1.json");
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read recovery backup: {}", e))?;
    Ok(Some(content))
}

#[derive(Serialize)]
pub struct ExportSaveResult {
    pub saved: bool,
    pub path: Option<String>,
}

#[tauri::command]
fn save_exported_file(app: AppHandle, default_name: String, content: String) -> Result<ExportSaveResult, String> {
    let safe_name: String = default_name
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-' || *c == '.')
        .collect();
    let fallback_name = if safe_name.is_empty() {
        "deutsch_flash_export.json".to_string()
    } else {
        safe_name
    };

    #[cfg(target_os = "macos")]
    {
        let script = r#"on run argv
            set defaultFileName to item 1 of argv
            set chosenFile to choose file name with prompt "Save Deutsch Flash Export" default name defaultFileName
            return POSIX path of chosenFile
        end run"#;
        let output = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .arg(&fallback_name)
            .output();

        if let Ok(out) = output {
            if out.status.success() {
                let target = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !target.is_empty() {
                    fs::write(&target, content)
                        .map_err(|e| format!("Failed to save file to {}: {}", target, e))?;
                    return Ok(ExportSaveResult {
                        saved: true,
                        path: Some(target),
                    });
                }
            } else {
                let stderr = String::from_utf8_lossy(&out.stderr);
                if stderr.contains("-128") || stderr.to_lowercase().contains("canceled") {
                    return Ok(ExportSaveResult {
                        saved: false,
                        path: None,
                    });
                }
            }
        }
    }

    let downloads = app
        .path()
        .download_dir()
        .or_else(|_| ensure_app_dir(&app))
        .map_err(|e| format!("Could not resolve Downloads folder: {}", e))?;
    let target_path = downloads.join(&fallback_name);
    fs::write(&target_path, content)
        .map_err(|e| format!("Failed to write export file: {}", e))?;
    Ok(ExportSaveResult {
        saved: true,
        path: Some(target_path.to_string_lossy().to_string()),
    })
}

fn open_system_browser(url: &str) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://127.0.0.1")) {
        return Err("Blocked non-HTTPS external URL".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Failed to launch macOS browser: {}", e))?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map_err(|e| format!("Failed to launch Windows browser: {}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Failed to launch browser: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    open_system_browser(&url)
}

fn url_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

fn url_decode(input: &str) -> String {
    let mut bytes = Vec::with_capacity(input.len());
    let raw = input.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'+' {
            bytes.push(b' ');
            i += 1;
        } else if raw[i] == b'%' && i + 2 < raw.len() {
            if let Ok(hex_str) = std::str::from_utf8(&raw[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    bytes.push(val);
                    i += 3;
                    continue;
                }
            }
            bytes.push(raw[i]);
            i += 1;
        } else {
            bytes.push(raw[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&bytes).to_string()
}

fn parse_query_params(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let mut parts = pair.splitn(2, '=');
        let k = url_decode(parts.next().unwrap_or(""));
        let v = url_decode(parts.next().unwrap_or(""));
        map.insert(k, v);
    }
    map
}

#[derive(Serialize, Deserialize)]
pub struct OAuthLoopbackResult {
    pub code: String,
    pub redirect_uri: String,
    pub state: String,
}

#[tauri::command]
async fn start_google_oauth_loopback(
    client_id: String,
    code_challenge: String,
    state: String,
    scope: String,
) -> Result<OAuthLoopbackResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("Failed to bind local loopback port: {}", e))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect loopback port: {}", e))?
            .port();
        listener
            .set_nonblocking(true)
            .map_err(|e| format!("Failed to configure loopback listener: {}", e))?;

        let redirect_uri = format!("http://127.0.0.1:{}/callback", port);
        let auth_url = format!(
            "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=consent&state={}",
            url_encode(&client_id),
            url_encode(&redirect_uri),
            url_encode(&scope),
            url_encode(&code_challenge),
            url_encode(&state)
        );

        open_system_browser(&auth_url)?;

        let deadline = Instant::now() + Duration::from_secs(180);
        while Instant::now() < deadline {
            match listener.accept() {
                Ok((mut stream, _addr)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let mut buf = [0u8; 8192];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    if n == 0 {
                        continue;
                    }
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or("");
                    let path_part = first_line.split_whitespace().nth(1).unwrap_or("");

                    if path_part.starts_with("/favicon") {
                        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                        continue;
                    }

                    let query = path_part.splitn(2, '?').nth(1).unwrap_or("");
                    let params = parse_query_params(query);

                    if let Some(err) = params.get("error") {
                        let html = format!(
                            "<html><body style='background:#0F172A;color:#F8FAFC;font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='background:#1E293B;padding:32px;border-radius:16px;text-align:center;max-width:420px'><h2 style='color:#EF4444;margin-top:0'>Google Sign-In Cancelled</h2><p style='color:#94A3B8'>Error: {}</p><p>You can close this browser tab and return to Deutsch Flash.</p></div></body></html>",
                            err
                        );
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            html.len(),
                            html
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        return Err(format!("Google OAuth returned error: {}", err));
                    }

                    if let Some(code) = params.get("code") {
                        let returned_state = params.get("state").cloned().unwrap_or_default();
                        let html = "<html><body style='background:#0F172A;color:#F8FAFC;font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='background:#1E293B;padding:36px;border-radius:18px;text-align:center;max-width:440px;border:1px solid #334155'><div style='font-size:40px;margin-bottom:12px'>⚡</div><h2 style='color:#10B981;margin:0 0 10px'>Connected to Google Drive!</h2><p style='color:#CBD5E1;line-height:1.5'>Deutsch Flash is now linked to your personal Google Drive appDataFolder.</p><p style='color:#64748B;font-size:13px;margin-top:16px'>You may close this tab and return to the Deutsch Flash app.</p></div></body></html>";
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            html.len(),
                            html
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        return Ok(OAuthLoopbackResult {
                            code: code.clone(),
                            redirect_uri,
                            state: returned_state,
                        });
                    }
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(100));
                }
                Err(e) => {
                    return Err(format!("OAuth loopback socket error: {}", e));
                }
            }
        }
        Err("Google sign-in timed out after 3 minutes. Please try again.".to_string())
    })
    .await
    .map_err(|e| format!("OAuth task join error: {}", e))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_device_secret,
            set_device_secret,
            delete_device_secret,
            save_recovery_backup,
            load_recovery_backup,
            save_exported_file,
            open_external_url,
            start_google_oauth_loopback
        ])
        .run(tauri::generate_context!())
        .expect("error while running Deutsch Flash application");
}
