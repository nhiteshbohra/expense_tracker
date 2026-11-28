#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::{Manager, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const NODE_VERSION: &str = "v24.13.1";

struct ServerState(Mutex<Option<Child>>);

fn is_node_22_plus(node_path: &str) -> bool {
    let mut cmd = Command::new(node_path);
    cmd.args(["-e", "process.exit(parseInt(process.versions.node.split('.')[0],10)>=22?0:1)"]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

fn ensure_node_runtime(data_dir: &Path) -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    let local_node = data_dir.join("runtime").join("node.exe");
    #[cfg(not(target_os = "windows"))]
    let local_node = data_dir.join("runtime").join("bin").join("node");

    if local_node.exists() && is_node_22_plus(&local_node.to_string_lossy()) {
        return Ok(local_node);
    }
    if is_node_22_plus("node") {
        return Ok(PathBuf::from("node"));
    }

    fs::create_dir_all(local_node.parent().unwrap()).map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    {
        let zip_name = format!("node-{}-win-x64.zip", NODE_VERSION);
        let url = format!("https://nodejs.org/dist/{}/{}", NODE_VERSION, zip_name);
        let zip_path = data_dir.join(&zip_name);
        let tmp_dir = data_dir.join("runtime_tmp");
        let ps_script = format!(
            "Invoke-WebRequest -Uri '{}' -OutFile '{}'; Expand-Archive -Path '{}' -DestinationPath '{}' -Force",
            url,
            zip_path.display(),
            zip_path.display(),
            tmp_dir.display()
        );
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-Command", &ps_script]).creation_flags(0x08000000);
        let status = cmd.status().map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Failed to download Node.js runtime".into());
        }
        let extracted = tmp_dir.join(format!("node-{}-win-x64", NODE_VERSION)).join("node.exe");
        fs::copy(&extracted, &local_node).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(&zip_path);
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let arch = if cfg!(target_arch = "aarch64") { "linux-arm64" } else { "linux-x64" };
        let url = format!("https://nodejs.org/dist/{}/node-{}-{}.tar.xz", NODE_VERSION, NODE_VERSION, arch);
        let tar_path = data_dir.join("node.tar.xz");
        let runtime_dir = data_dir.join("runtime");
        let sh = format!(
            "curl -fsSL '{}' -o '{}' && tar -xJf '{}' -C '{}' --strip-components=1 'node-{}-{}/bin/node' && rm -f '{}'",
            url, tar_path.display(), tar_path.display(), runtime_dir.display(), NODE_VERSION, arch, tar_path.display()
        );
        let status = Command::new("sh").args(["-c", &sh]).status().map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Failed to download Node.js runtime".into());
        }
    }

    Ok(local_node)
}

fn wait_for_port(port: u16) {
    for _ in 0..50 {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
}

fn main() {
    let app = tauri::Builder::default()
        .manage(ServerState(Mutex::new(None)))
        .setup(|app| {
            let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(18473);
            let data_dir = app.path().app_local_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("expenses.db");

            let res_dir = app.path().resource_dir()?;
            let server_cjs = res_dir.join("resources").join("server.cjs");
            let node_bin = ensure_node_runtime(&data_dir).map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

            let mut cmd = Command::new(node_bin);
            cmd.arg(&server_cjs)
                .env("PORT", port.to_string())
                .env("DB_PATH", db_path.to_string_lossy().to_string())
                .env("RUPEETRACK_PARENT_PID", std::process::id().to_string());

            if let Ok(exe_path) = std::env::current_exe() {
                cmd.env("RUPEETRACK_EXEC_PATH", exe_path.to_string_lossy().to_string());
            }

            #[cfg(target_os = "windows")]
            cmd.creation_flags(0x08000000);

            let child = cmd.spawn()?;
            *app.state::<ServerState>().0.lock().unwrap() = Some(child);

            wait_for_port(port);
            if let Some(win) = app.get_webview_window("main") {
                let url = format!("http://127.0.0.1:{}", port);
                let _ = win.navigate(url.parse().unwrap());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building RupeeTrack");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(mut child) = app_handle.state::<ServerState>().0.lock().unwrap().take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    });
}
