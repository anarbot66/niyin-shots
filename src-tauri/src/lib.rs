use std::{
    borrow::Cow,
    fs,
    io::Cursor,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use arboard::{Clipboard, ImageData};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::{DynamicImage, ImageFormat};
use screenshots::{
    image::{DynamicImage as ScreenshotDynamicImage, ImageFormat as ScreenshotImageFormat},
    Screen,
};
use serde::{Deserialize, Serialize};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};

static NEXT_ID: AtomicU64 = AtomicU64::new(0);

const MAX_HISTORY_ITEMS: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryItem {
    id: String,
    name: String,
    created_at: u128,
    format: String,
    width: u32,
    height: u32,
    file_name: String,
    thumbnail: String,
}

fn timestamp_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn create_id() -> String {
    let counter = NEXT_ID.fetch_add(1, Ordering::Relaxed);

    format!(
        "{}-{}-{}",
        timestamp_ms(),
        std::process::id(),
        counter
    )
}

fn decode_image(image_base64: &str) -> Result<DynamicImage, String> {
    let bytes = STANDARD
        .decode(image_base64)
        .map_err(|error| format!("Ошибка декодирования изображения: {error}"))?;

    image::load_from_memory(&bytes)
        .map_err(|error| format!("Не удалось прочитать изображение: {error}"))
}

fn history_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Не удалось получить папку приложения: {error}"))?;

    let directory = app_data.join("history");

    fs::create_dir_all(&directory)
        .map_err(|error| format!("Не удалось создать папку истории: {error}"))?;

    Ok(directory)
}

fn history_json_path(app: &AppHandle) -> Result<PathBuf, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Не удалось получить папку приложения: {error}"))?;

    fs::create_dir_all(&app_data)
        .map_err(|error| format!("Не удалось создать папку приложения: {error}"))?;

    Ok(app_data.join("history.json"))
}

fn read_history(path: &Path) -> Result<Vec<HistoryItem>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }

    let content = fs::read_to_string(path)
        .map_err(|error| format!("Не удалось прочитать историю: {error}"))?;

    serde_json::from_str::<Vec<HistoryItem>>(&content)
        .map_err(|error| format!("Не удалось разобрать историю: {error}"))
}

fn write_history(path: &Path, items: &[HistoryItem]) -> Result<(), String> {
    let content = serde_json::to_string_pretty(items)
        .map_err(|error| format!("Не удалось подготовить историю: {error}"))?;

    fs::write(path, content)
        .map_err(|error| format!("Не удалось сохранить историю: {error}"))
}

#[tauri::command]
fn capture_screen() -> Result<String, String> {
    let screen = Screen::from_point(0, 0)
        .map_err(|error| format!("Не удалось найти экран: {error}"))?;

    let image = screen
        .capture()
        .map_err(|error| format!("Не удалось захватить экран: {error}"))?;

    let mut buffer = Cursor::new(Vec::new());

    ScreenshotDynamicImage::ImageRgba8(image)
        .write_to(&mut buffer, ScreenshotImageFormat::Png)
        .map_err(|error| format!("Не удалось создать PNG: {error}"))?;

    Ok(STANDARD.encode(buffer.into_inner()))
}

#[tauri::command]
fn copy_to_clipboard(image_base64: String) -> Result<(), String> {
    let image = decode_image(&image_base64)?;
    let rgba = image.to_rgba8();

    let clipboard_image = ImageData {
        width: rgba.width() as usize,
        height: rgba.height() as usize,
        bytes: Cow::Owned(rgba.into_raw()),
    };

    let mut clipboard = Clipboard::new()
        .map_err(|error| format!("Не удалось открыть буфер обмена: {error}"))?;

    clipboard
        .set_image(clipboard_image)
        .map_err(|error| format!("Не удалось скопировать изображение: {error}"))?;

    Ok(())
}

#[tauri::command]
fn save_screenshot(
    image_base64: String,
    format: String,
    directory: String,
) -> Result<String, String> {
    let image = decode_image(&image_base64)?;

    let output_format = match format.to_uppercase().as_str() {
        "PNG" => ImageFormat::Png,
        "JPG" | "JPEG" => ImageFormat::Jpeg,
        "WEBP" => ImageFormat::WebP,
        _ => return Err("Неподдерживаемый формат изображения".to_string()),
    };

    let extension = match output_format {
        ImageFormat::Png => "png",
        ImageFormat::Jpeg => "jpg",
        ImageFormat::WebP => "webp",
        _ => return Err("Неподдерживаемый формат изображения".to_string()),
    };

    let requested_path = PathBuf::from(directory);

    let target_directory = if requested_path.is_absolute() {
        requested_path
    } else {
        let base_directory = dirs::picture_dir()
            .or_else(dirs::home_dir)
            .ok_or_else(|| "Не удалось определить папку пользователя".to_string())?;

        base_directory.join(requested_path)
    };

    fs::create_dir_all(&target_directory)
        .map_err(|error| format!("Не удалось создать папку: {error}"))?;

    let file_name = format!("snap-{}.{}", timestamp_ms(), extension);
    let file_path = target_directory.join(file_name);

    image
        .save_with_format(&file_path, output_format)
        .map_err(|error| format!("Не удалось сохранить изображение: {error}"))?;

    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
fn add_to_history(
    app: AppHandle,
    image_base64: String,
) -> Result<HistoryItem, String> {
    let image = decode_image(&image_base64)?;

    let width = image.width();
    let height = image.height();

    let id = create_id();
    let file_name = format!("snap-history-{id}.png");

    let directory = history_directory(&app)?;
    let image_path = directory.join(&file_name);

    let image_bytes = STANDARD
        .decode(&image_base64)
        .map_err(|error| format!("Ошибка декодирования изображения: {error}"))?;

    fs::write(&image_path, image_bytes)
        .map_err(|error| format!("Не удалось сохранить снимок в историю: {error}"))?;

    let thumbnail_image = image.thumbnail(480, 270);
    let mut thumbnail_buffer = Cursor::new(Vec::new());

    thumbnail_image
        .write_to(&mut thumbnail_buffer, ImageFormat::Png)
        .map_err(|error| format!("Не удалось создать миниатюру: {error}"))?;

    let thumbnail = STANDARD.encode(thumbnail_buffer.into_inner());

    let created_at = timestamp_ms();

    let item = HistoryItem {
        id,
        name: format!("Снимок {created_at}"),
        created_at,
        format: "PNG".to_string(),
        width,
        height,
        file_name,
        thumbnail,
    };

    let json_path = history_json_path(&app)?;
    let mut items = read_history(&json_path)?;

    items.insert(0, item.clone());

    if items.len() > MAX_HISTORY_ITEMS {
        let removed_items = items.split_off(MAX_HISTORY_ITEMS);

        for removed in removed_items {
            let removed_path = directory.join(removed.file_name);

            if removed_path.exists() {
                let _ = fs::remove_file(removed_path);
            }
        }
    }

    write_history(&json_path, &items)?;

    Ok(item)
}

#[tauri::command]
fn load_history(app: AppHandle) -> Result<Vec<HistoryItem>, String> {
    let json_path = history_json_path(&app)?;
    let mut items = read_history(&json_path)?;

    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));

    Ok(items)
}

#[tauri::command]
fn get_history_image(
    app: AppHandle,
    id: String,
) -> Result<String, String> {
    let json_path = history_json_path(&app)?;
    let items = read_history(&json_path)?;

    let item = items
        .iter()
        .find(|item| item.id == id)
        .ok_or_else(|| "Снимок не найден в истории".to_string())?;

    let image_path = history_directory(&app)?.join(&item.file_name);

    let bytes = fs::read(&image_path)
        .map_err(|error| format!("Не удалось прочитать снимок: {error}"))?;

    Ok(STANDARD.encode(bytes))
}

#[tauri::command]
fn delete_history_item(
    app: AppHandle,
    id: String,
) -> Result<(), String> {
    let json_path = history_json_path(&app)?;
    let directory = history_directory(&app)?;

    let mut items = read_history(&json_path)?;

    let item = items
        .iter()
        .find(|item| item.id == id)
        .cloned()
        .ok_or_else(|| "Снимок не найден в истории".to_string())?;

    items.retain(|item| item.id != id);

    write_history(&json_path, &items)?;

    let image_path = directory.join(item.file_name);

    if image_path.exists() {
        fs::remove_file(image_path)
            .map_err(|error| format!("Не удалось удалить файл снимка: {error}"))?;
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            capture_screen,
            copy_to_clipboard,
            save_screenshot,
            add_to_history,
            load_history,
            get_history_image,
            delete_history_item
        ])
        .setup(|app| {
            let decoded_icon = image::load_from_memory(include_bytes!("../icons/128x128.png"))?
                .into_rgba8();
            let (icon_width, icon_height) = decoded_icon.dimensions();
            let app_icon = Image::new_owned(decoded_icon.into_raw(), icon_width, icon_height);
            if let Some(window) = app.get_webview_window("main") {
                window.set_icon(app_icon.clone())?;
            }

            let show_item =
                MenuItem::with_id(app, "show", "Открыть Niyin Shots", true, None::<&str>)?;
        
            let quit_item =
                MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
        
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;
        
            let mut tray = TrayIconBuilder::new()
                .icon(app_icon)
                .menu(&menu)
                .tooltip("Niyin Shots")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    match event.id.as_ref() {
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
        
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                });
        
            tray.build(app)?;
        
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
