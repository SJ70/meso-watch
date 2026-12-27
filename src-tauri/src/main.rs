// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod legacy;
mod raw_input;
mod window_position;

use tauri::{AppHandle, LogicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub const MAIN_PAGE: &str = "src/index.html";
const MAIN_WINDOW: &str = "main";

// Keeps timers firing on schedule while the overlay is minimized/hidden -
// Chromium would otherwise throttle them to 1s (or 1min after a while). The
// first flag repeats WebView2's defaults that Tauri normally passes, since
// setting additional args replaces them.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --disable-background-timer-throttling \
    --disable-renderer-backgrounding \
    --disable-backgrounding-occluded-windows";

pub fn open_main_window(app: &AppHandle, page: &str) {
    let saved_position = window_position::load(app);

    let mut builder = WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App(page.into()))
        .title("메소워치")
        .inner_size(800.0, 600.0)
        .resizable(false)
        .maximizable(false)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        // Tauri's native file drag-drop handler swallows HTML5 drag events
        // on Windows, which breaks reordering timers by dragging.
        .disable_drag_drop_handler()
        .additional_browser_args(BROWSER_ARGS);
    if saved_position.is_none() {
        builder = builder.center();
    } else {
        // Positioned in physical pixels after creation (the builder only
        // takes logical coordinates, which are ambiguous across mixed-DPI
        // monitors) - stay hidden until then so it never flashes elsewhere.
        builder = builder.visible(false);
    }

    let window = match builder.build() {
        Ok(window) => window,
        Err(error) => {
            eprintln!("failed to create main window: {error}");
            app.exit(1);
            return;
        }
    };
    if let Some(position) = saved_position {
        let _ = window.set_position(position);
        let _ = window.show();
    }

    let handle = app.clone();
    let events_window = window.clone();
    window.on_window_event(move |event| match event {
        // Something else grabbing topmost can push the overlay under it.
        WindowEvent::Focused(false) => {
            let _ = events_window.set_always_on_top(true);
        }
        WindowEvent::Moved(position) => window_position::save(&handle, *position),
        _ => {}
    });
}

#[tauri::command]
fn set_global_shortcuts(shortcuts: Vec<raw_input::ObservedShortcut>) -> bool {
    raw_input::set_shortcuts(shortcuts);
    true
}

// Width and height always arrive together in one call (see
// src/js/windowSize.js), so a width-only or height-only update can never
// clobber the other dimension with a stale value. Values are CSS px (DIPs).
#[tauri::command]
fn resize_window(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let current = window.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(scale);
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .ok_or("no monitor")?;
    let work_area = monitor.work_area().size.to_logical::<f64>(scale);

    let width = width.round().max(200.0).min(work_area.width).round();
    let height = height.round().max(120.0).min(work_area.height - 40.0).round();
    if width == current.width.round() && height == current.height.round() {
        return Ok(());
    }
    // Keeps x/y fixed and grows right/down, even past the bottom/right edge
    // of the screen. The 1px overshoot forces a repaint of the transparent
    // surface at the new size.
    window.set_size(LogicalSize::new(width, height + 1.0)).map_err(|e| e.to_string())?;
    window.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())
}

// Native file picker for uploads (alarm sounds, background images). Release
// builds run elevated, and WebView2 can't show an <input type="file"> picker
// in an elevated app - it silently does nothing - so the desktop build picks
// the file here, in the host process, instead.
//
// Raw response so the bytes skip JSON: empty when cancelled, otherwise
// [file name length: u32 LE][file name: UTF-8][file contents]. Rejects with
// "too-large" (bigger than max_bytes) or "read-failed".
#[tauri::command]
async fn pick_upload_file(window: WebviewWindow, kind: String, max_bytes: u64) -> Result<tauri::ipc::Response, String> {
    use tauri_plugin_dialog::DialogExt;

    let (filter_name, extensions): (&str, &[&str]) = match kind.as_str() {
        "audio" => ("오디오 파일", &["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus", "webm"]),
        "image" => ("이미지 파일", &["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"]),
        _ => return Err(format!("unknown kind: {kind}")),
    };
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(filter_name, extensions)
        .add_filter("모든 파일", &["*"])
        .blocking_pick_file();
    let Some(path) = picked.and_then(|file_path| file_path.into_path().ok()) else {
        return Ok(tauri::ipc::Response::new(Vec::new()));
    };

    let size = std::fs::metadata(&path).map_err(|_| "read-failed")?.len();
    if size > max_bytes {
        return Err("too-large".into());
    }
    let contents = std::fs::read(&path).map_err(|_| "read-failed")?;
    let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();

    let mut body = Vec::with_capacity(4 + name.len() + contents.len());
    body.extend_from_slice(&(name.len() as u32).to_le_bytes());
    body.extend_from_slice(name.as_bytes());
    body.extend_from_slice(&contents);
    Ok(tauri::ipc::Response::new(body))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol(legacy::PROTOCOL, |ctx, request| {
            legacy::handle_protocol(ctx.app_handle(), request)
        })
        .invoke_handler(tauri::generate_handler![
            set_global_shortcuts,
            resize_window,
            pick_upload_file,
            audio::play_sound,
            audio::stop_sound,
            legacy::legacy_take,
            legacy::legacy_finish,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            raw_input::start(handle.clone());
            legacy::start(&handle);
            audio::start();
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running meso-watch");
}
