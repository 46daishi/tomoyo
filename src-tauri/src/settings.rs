use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::Mutex;
use tauri::Manager;

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct AppSettings {
    // ── General ──
    pub font_family: String,
    pub font_size: u32,
    pub discord_rpc_enabled: bool,
    pub estimate_coverage: bool,
    /// Show Jiten.moe difficulty stats (length, unique words, difficulty).
    pub jiten_enabled: bool,

    // ── Profile ──
    pub username: String,
    pub profile_picture: String,
    pub profile_banner: String,

    // ── Lookup ──
    pub lookup_mode: String, // "click" | "hover" | "hotkey"
    pub lookup_hotkey: String,
    pub cycle_key: String,
    pub lookup_limit_enabled: bool,
    pub lookup_limit_per_hour: u32,
    pub word_highlight_enabled: bool,
    pub show_related_entries: bool,
    pub underline_mined_words: bool,
    pub track_unknown_words: bool,
    pub unknown_words_count: u32,
    pub unknown_words_min_lookups: u32,

    pub highlight_mode: String, // "none" | "known" | "unknown"
    pub treat_new_as_unknown: bool,
    pub underline_names: bool,
    /// Word status underline width in px (sentence chars + tooltip readings).
    pub status_underline_width: u32,
    /// Paint the sentence window in the opposite theme family.
    pub sentence_window_inverted: bool,

    // ── Input & History ──
    pub input_mode: String, // "clipboard" | "websocket"
    pub websocket_address: String,
    pub history_enabled: bool,
    pub history_span: u32,

    // ── Mini Mode ──
    pub mini_mode_enabled: bool,
    pub mini_mode_enter_height: u32,
    pub mini_mode_exit_height: u32,
    pub mini_mode_transparency: f32,
    /// Mini-mode window colour override (empty = theme surface behaviour).
    pub mini_mode_color: String,
    /// Mini-mode window text colour override (empty = theme text).
    pub mini_mode_text_color: String,

    // ── Review  ──
    pub default_review_mode: String, // "normal" | "flashcard"
    pub word_review_count: u32,
    pub sentence_review_count: u32,
    pub sentence_review_text: String, // "interactive" | "plain"
    pub only_review_translated: bool,
    pub review_statuses: Vec<u8>, // 0-4
    /// Per word-level custom colours, index-aligned with the five levels
    /// (New/Recognized/Familiar/Learned/Known). Empty/missing entries fall
    /// back to the built-in level colours on the frontend.
    pub word_level_colors: Vec<String>,

    // ── Dictionary ──
    pub default_dictionary_sort: String, // "date" | "status" | "lookup"
    pub word_sentence_count: u32,

    // ── VNDB ──
    pub vndb_title_pref: String, // "romaji" | "japanese"
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            font_family: "Noto Sans JP".into(),
            font_size: 32,
            discord_rpc_enabled: false,
            estimate_coverage: true,
            jiten_enabled: true,

            username: "Reader".into(),
            profile_picture: String::new(),
            profile_banner: String::new(),

            lookup_mode: "click".into(),
            lookup_hotkey: "AltLeft".into(),
            cycle_key: "ShiftLeft".into(),
            lookup_limit_enabled: false,
            lookup_limit_per_hour: 30,
            word_highlight_enabled: true,
            show_related_entries: true,
            underline_mined_words: false,
            track_unknown_words: false,
            unknown_words_count: 10,
            unknown_words_min_lookups: 1,

            highlight_mode: "none".into(),
            treat_new_as_unknown: false,
            underline_names: true,
            status_underline_width: 2,
            sentence_window_inverted: false,

            input_mode: "clipboard".into(),
            websocket_address: "ws://127.0.0.1:6677".into(),
            history_enabled: true,
            history_span: 10,

            mini_mode_enabled: true,
            mini_mode_enter_height: 300,
            mini_mode_exit_height: 350,
            mini_mode_transparency: 0.5,
            mini_mode_color: String::new(),
            mini_mode_text_color: String::new(),

            default_review_mode: "normal".into(),
            word_review_count: 20,
            sentence_review_count: 10,
            sentence_review_text: "interactive".into(),
            only_review_translated: false,
            review_statuses: vec![0, 1, 2, 3],
            // Mirrors STATUS_LEVELS colours in src/lib/constants.js.
            word_level_colors: vec![
                "#6c7086".into(),
                "#89b4fa".into(),
                "#cba6f7".into(),
                "#a6e3a1".into(),
                "#40a02b".into(),
            ],

            default_dictionary_sort: "date".into(),
            word_sentence_count: 5,

            vndb_title_pref: "romaji".into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::AppSettings;

    #[test]
    fn older_settings_default_profile_banner_to_empty() {
        let settings: AppSettings =
            serde_json::from_str(r#"{"username":"Reader","profile_picture":""}"#).unwrap();

        assert!(settings.profile_banner.is_empty());
    }
}

pub struct SettingsState(pub Mutex<AppSettings>);

fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

pub fn load_settings_from_disk(app: &tauri::AppHandle) -> AppSettings {
    let path = match settings_path(app) {
        Ok(p) => p,
        Err(_) => return AppSettings::default(),
    };

    match fs::read_to_string(&path) {
        Ok(contents) => serde_json::from_str(&contents).unwrap_or_default(),
        Err(_) => AppSettings::default(), // file doesn't exist yet — first run
    }
}

#[tauri::command]
pub fn get_settings(state: tauri::State<SettingsState>) -> AppSettings {
    state.0.lock().unwrap().clone()
}

#[tauri::command]
pub fn save_settings(
    app: tauri::AppHandle,
    state: tauri::State<SettingsState>,
    settings: AppSettings,
) -> Result<(), String> {
    let path = settings_path(&app)?;

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;

    *state.0.lock().unwrap() = settings;
    Ok(())
}
