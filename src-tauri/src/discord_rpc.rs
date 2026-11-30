use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use std::sync::Mutex;
use tauri::State;

pub struct DiscordState {
    pub(crate) client: Mutex<Option<DiscordIpcClient>>,
}

impl DiscordState {
    pub fn new() -> Self {
        Self {
            client: Mutex::new(None),
        }
    }

    pub fn disconnect(&self) -> Result<(), String> {
        let mut client_lock = self.client.lock().unwrap();
        if let Some(mut client) = client_lock.take() {
            let _ = client.clear_activity();
            let _ = client.close();
        }
        Ok(())
    }
}

impl Drop for DiscordState {
    fn drop(&mut self) {
        let _ = self.disconnect();
    }
}

/// Discord caps activity text fields (`details`, `state`, asset text) at 128
/// characters; longer values are rejected by the client.
const DISCORD_TEXT_LIMIT: usize = 128;

fn clamp_text(value: Option<String>) -> Option<String> {
    value.and_then(|text| {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.chars().take(DISCORD_TEXT_LIMIT).collect())
        }
    })
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|text| !text.trim().is_empty())
}

#[tauri::command]
pub fn connect_discord(state: State<DiscordState>, client_id: String) -> Result<(), String> {
    let mut lock = state.client.lock().unwrap();
    
    // Sever old socket before binding a new one
    if let Some(mut old_client) = lock.take() {
        let _ = old_client.clear_activity();
        let _ = old_client.close();
    }

    let mut client = DiscordIpcClient::new(&client_id);
    client.connect().map_err(|e| e.to_string())?;

    *lock = Some(client);
    Ok(())
}

#[tauri::command]
pub fn update_discord_presence(
    state: State<DiscordState>,
    details: Option<String>,
    status: Option<String>,
    large_image: Option<String>,
    large_text: Option<String>,
    small_image: Option<String>,
    small_text: Option<String>,
    start_timestamp: Option<i64>,
    end_timestamp: Option<i64>,
) -> Result<(), String> {
    // Keep every field within Discord's limits and drop empty values so the
    // client never receives an invalid activity payload.
    let details = clamp_text(details);
    let status = clamp_text(status);
    let large_text = clamp_text(large_text);
    let small_text = clamp_text(small_text);
    let large_image = non_empty(large_image);
    let small_image = non_empty(small_image);

    let mut client_lock = state.client.lock().unwrap();

    if let Some(client) = client_lock.as_mut() {
        let mut activity_builder = activity::Activity::new();

        if let Some(ref d) = details {
            activity_builder = activity_builder.details(d);
        }
        if let Some(ref s) = status {
            activity_builder = activity_builder.state(s);
        }

        if large_image.is_some() || small_image.is_some() {
            let mut assets = activity::Assets::new();

            if let Some(ref img) = large_image {
                assets = assets.large_image(img);
            }
            if let Some(ref txt) = large_text {
                assets = assets.large_text(txt);
            }
            if let Some(ref img) = small_image {
                assets = assets.small_image(img);
            }
            if let Some(ref txt) = small_text {
                assets = assets.small_text(txt);
            }

            activity_builder = activity_builder.assets(assets);
        }

        if start_timestamp.is_some() || end_timestamp.is_some() {
            let mut timestamps = activity::Timestamps::new();

            if let Some(start) = start_timestamp {
                timestamps = timestamps.start(start);
            }
            if let Some(end) = end_timestamp {
                timestamps = timestamps.end(end);
            }

            activity_builder = activity_builder.timestamps(timestamps);
        }

        client
            .set_activity(activity_builder)
            .map_err(|e| e.to_string())?;
        Ok(())
    } else {
        Err("Discord client not connected".to_string())
    }
}

#[tauri::command]
pub fn disconnect_discord(state: State<DiscordState>) -> Result<(), String> {
    state.disconnect()
}