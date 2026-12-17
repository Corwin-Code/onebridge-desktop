//! Native desktop controls. Only the main window can bind shortcuts and publish
//! an allowlisted model list. The menu-bar webview never receives session data.
use super::managed::Tool;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tokio::sync::Mutex;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Binding {
    Search,
    Palette,
    Space,
    #[default]
    Off,
}

impl Binding {
    fn accelerator(self) -> Option<Shortcut> {
        #[cfg(target_os = "macos")]
        let primary = Modifiers::SUPER;
        #[cfg(not(target_os = "macos"))]
        let primary = Modifiers::CONTROL;
        let (modifier, code) = match self {
            Self::Search => (primary, Code::KeyK),
            Self::Palette => (primary | Modifiers::SHIFT, Code::KeyP),
            Self::Space => (Modifiers::ALT, Code::Space),
            Self::Off => return None,
        };
        Some(Shortcut::new(Some(modifier), code))
    }
}

async fn register(app: &AppHandle, binding: Binding) -> Result<(), String> {
    static ACTIVE: Mutex<Binding> = Mutex::const_new(Binding::Off);
    let mut previous = ACTIVE.lock().await;
    if *previous == binding {
        return Ok(());
    }
    let shortcuts = app.global_shortcut();
    if let Some(key) = binding.accelerator() {
        shortcuts
            .on_shortcut(key, |a, _, event| {
                if event.state == ShortcutState::Pressed {
                    crate::tray_panel::hide_panel(a);
                    crate::tray::show_main_window(a);
                    let _ = a.emit_to("main", "onebridge-palette", ());
                }
            })
            .map_err(|_| "快捷键已被占用，请更换快捷键".to_string())?;
    }
    if let Some(old) = previous.accelerator() {
        if shortcuts.unregister(old).is_err() {
            if let Some(new) = binding.accelerator() {
                let _ = shortcuts.unregister(new);
            }
            return Err("快捷键未能切换".into());
        }
    }
    *previous = binding;
    Ok(())
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct OptionModel {
    id: String,
    name: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    tool: Tool,
    selected: String,
    options: Vec<OptionModel>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Widget {
    balance: Option<String>,
    rows: Vec<Row>,
    language: String,
    theme: String,
    busy: bool,
}
impl Widget {
    fn allows(&self, tool: Tool, model: &str) -> bool {
        !self.busy
            && self
                .rows
                .iter()
                .any(|row| row.tool == tool && row.options.iter().any(|m| m.id == model))
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Request {
    Shortcut { binding: Binding },
    Visibility { visible: bool },
    Autostart,
    Publish { widget: Widget },
    ReadWidget,
    PreviewWidget,
    Pick { tool: Tool, model: String },
    OpenMain,
    Quit,
}

#[tauri::command]
pub(crate) async fn onebridge_shell(
    window: tauri::Window,
    request: Request,
) -> Result<Value, String> {
    static VIEW: Mutex<Option<Widget>> = Mutex::const_new(None);
    let app = window.app_handle();
    let main = window.label() == "main";
    let panel = window.label() == crate::tray_panel::PANEL_LABEL;
    match request {
        Request::Shortcut { binding } if main => register(app, binding).await?,
        Request::Visibility { visible } if main => {
            let tray = app
                .tray_by_id(crate::tray::TRAY_ID)
                .ok_or("无法访问菜单栏")?;
            tray.set_visible(visible).map_err(|_| "无法更新菜单栏")?;
            if !visible {
                crate::tray_panel::hide_panel(app);
            }
        }
        Request::Autostart if main => {
            let enabled = tauri::async_runtime::spawn_blocking(crate::auto_launch::status)
                .await
                .map_err(|_| "无法读取启动设置")??;
            return Ok(json!(enabled));
        }
        Request::Publish { widget } if main => {
            *VIEW.lock().await = Some(widget);
            let _ = app.emit_to(crate::tray_panel::PANEL_LABEL, "onebridge-widget", ());
        }
        Request::PreviewWidget if main => {
            let Some(rect) = app
                .tray_by_id(crate::tray::TRAY_ID)
                .and_then(|t| t.rect().ok().flatten())
            else {
                return Ok(json!(false));
            };
            let owner = app.clone();
            app.run_on_main_thread(move || crate::tray_panel::toggle(&owner, &rect))
                .map_err(|_| "无法预览菜单栏")?;
            return Ok(json!(true));
        }
        Request::ReadWidget if panel => return Ok(json!(&*VIEW.lock().await)),
        Request::Pick { tool, model } if panel => {
            if !VIEW
                .lock()
                .await
                .as_ref()
                .is_some_and(|state| state.allows(tool, &model))
            {
                return Err("所选模型暂不可用".into());
            }
            app.emit_to("main", "onebridge-pick", json!({"tool":tool,"model":model}))
                .map_err(|_| "请先打开主窗口")?;
        }
        Request::OpenMain if panel => {
            crate::tray_panel::hide_panel(app);
            crate::tray::show_main_window(app);
        }
        Request::Quit if panel => app.exit(0),
        _ => return Err("此窗口不支持该操作".into()),
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn four_shortcut_policies_are_distinct() {
        assert!(Binding::Off.accelerator().is_none());
        let keys = [Binding::Search, Binding::Palette, Binding::Space]
            .map(|b| b.accelerator().unwrap().id());
        assert_eq!(
            keys.into_iter()
                .collect::<std::collections::HashSet<_>>()
                .len(),
            3
        );
    }
    #[test]
    fn menu_accepts_only_current_matching_choices() {
        let mut w:Widget=serde_json::from_value(json!({"language":"zh","theme":"light","busy":false,"rows":[{"tool":"codex_cli","selected":"m","options":[{"id":"m","name":"M"}]}]})).unwrap();
        assert!(w.allows(Tool::CodexCli, "m"));
        assert!(!w.allows(Tool::WorkBuddy, "m"));
        assert!(!w.allows(Tool::CodexCli, "retired"));
        w.busy = true;
        assert!(!w.allows(Tool::CodexCli, "m"));
        let mut object = json!(w);
        object["secret"] = json!("disallowed");
        assert!(serde_json::from_value::<Widget>(object).is_err());
    }
}
