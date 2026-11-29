//! Tauri commands and tokenizer infrastructure: state wrappers,
//! cached tokenization, lookup/scan entry points, database transfer,
//! resource resolution.

use crate::lookup::lookup_candidate;
use crate::spans::lookup_from_position;
use crate::deconjugate::Deconjugator;
use crate::index::{find_containing, DictState};
use crate::types::{DictEntry, MatchSpan, MorphToken, TokenOut};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tauri_plugin_clipboard_manager::ClipboardExt;
use vibrato::Tokenizer;


pub(crate) struct TokenizerState(pub(crate) Mutex<Tokenizer>);

/// Cache of sentence -> morphological tokens, so repeated lookups against the
/// same sentence (hover, cycle, scan) don't re-run the tokenizer.
pub(crate) struct MorphCacheState(pub(crate) Mutex<HashMap<String, Vec<MorphToken>>>);

pub(crate) struct DeconjRulesState(pub(crate) Deconjugator);

#[derive(serde::Serialize)]
pub(crate) struct EntryDisplayTags {
    id: u32,
    freq_rank: u32,
    kana_only: bool,
}

#[tauri::command]
pub(crate) fn entry_display_tags(
    dict_state: tauri::State<DictState>,
    ids: Vec<u32>,
) -> Vec<EntryDisplayTags> {
    ids.into_iter()
        .filter_map(|id| {
            dict_state.0.by_id.get(&id).map(|entry| EntryDisplayTags {
                id,
                freq_rank: entry.freq_rank,
                kana_only: entry.kana_only,
            })
        })
        .collect()
}


fn tokenize_tokens(tokenizer_mutex: &Mutex<Tokenizer>, text: &str) -> Vec<MorphToken> {
    let tokenizer = tokenizer_mutex.lock().unwrap();
    let mut worker = tokenizer.new_worker();
    worker.reset_sentence(text);
    worker.tokenize();

    worker
        .token_iter()
        .map(|t| {
            let range = t.range_char();
            crate::types::morph_token_from(
                range.start,
                range.end,
                t.surface().to_string(),
                t.feature(),
            )
        })
        .collect()
}

fn tokenize_cached(
    cache_state: &Mutex<HashMap<String, Vec<MorphToken>>>,
    tokenizer_state: &Mutex<Tokenizer>,
    text: &str,
) -> Vec<MorphToken> {
    if let Some(tokens) = cache_state.lock().unwrap().get(text) {
        return tokens.clone();
    }

    let tokens = tokenize_tokens(tokenizer_state, text);

    let mut cache = cache_state.lock().unwrap();
    if cache.len() > 200 {
        cache.clear();
    }
    cache.insert(text.to_string(), tokens.clone());
    tokens
}

#[tauri::command]
pub(crate) fn lookup_at_position(
    dict_state: tauri::State<DictState>,
    decon_state: tauri::State<DeconjRulesState>,
    morph_cache: tauri::State<MorphCacheState>,
    tokenizer_state: tauri::State<TokenizerState>,
    text: String,
    position: usize,
    skip: usize,
) -> Option<MatchSpan> {
    let tokens = tokenize_cached(&morph_cache.0, &tokenizer_state.0, &text);
    lookup_from_position(&text, position, skip, &dict_state.0, &decon_state.0, &tokens)
}

/// Looks up an exact substring (the sentence window's "Look up selected"):
/// whatever text[start..end] is resolves as its own span — with entries when
/// the dictionary reaches it, empty (but related-filled, still displayed)
/// when nothing does. Unlike lookup_at_position this never extends past
/// `end` or falls back to a shorter span.
#[tauri::command]
pub(crate) fn lookup_exact(
    dict_state: tauri::State<DictState>,
    decon_state: tauri::State<DeconjRulesState>,
    morph_cache: tauri::State<MorphCacheState>,
    tokenizer_state: tauri::State<TokenizerState>,
    text: String,
    start: usize,
    end: usize,
) -> Option<MatchSpan> {
    let tokens = tokenize_cached(&morph_cache.0, &tokenizer_state.0, &text);
    let chars: Vec<char> = text.chars().collect();
    if start >= end || end > chars.len() {
        return None;
    }
    let candidate: String = chars[start..end].iter().collect();
    if candidate.is_empty() {
        return None;
    }
    // In-context reading from the token under the cursor (as in the
    // single-char fallback); the tokenizer's base form only when the
    // selection is exactly that token, otherwise morphology would name a
    // word the selection merely overlaps. Bound-morpheme tokens give no
    // reading context (same reason as spans.rs: suffix-ばり must not
    // outrank はり for a bare 張り selection).
    let containing = tokens.iter().find(|t| start >= t.start && start < t.end);
    let context_reading = containing.and_then(|t| {
        if t.reading.is_empty() {
            None
        } else if matches!(
            t.pos.as_str(),
            "接尾辞" | "接頭辞" | "接尾詞" | "接頭詞"
        ) {
            None
        } else {
            Some(t.reading.as_str())
        }
    });
    let morph_base = tokens
        .iter()
        .find(|t| t.start == start && t.end == end)
        .filter(|t| {
            (t.pos == "動詞" && t.base_form != t.surface && t.surface != "っ")
                || (t.surface == "あり" && t.reading == "あり")
        })
        .map(|t| {
            if t.surface == "あり" && t.reading == "あり" {
                "有る"
            } else {
                t.base_form.as_str()
            }
        });
    let (entries, deconj_info) = lookup_candidate(
        &candidate,
        &dict_state.0,
        &decon_state.0,
        context_reading,
        morph_base,
        &tokens,
        start,
    )
    .map_or((Vec::new(), None), |(e, l)| (e, l));
    let exact_ids: HashSet<u32> = entries.iter().map(|e| e.id).collect();
    let related = find_containing(&candidate, &dict_state.0, 20)
        .into_iter()
        .filter(|e| !exact_ids.contains(&e.id))
        .collect();
    Some(MatchSpan {
        start,
        end,
        surface: candidate,
        entries,
        deconjugated_from: deconj_info,
        related_entries: related,
    })
}

/// Searches the whole JMdict (not just the mined dictionary) for the
/// Lookup tab. Returns matching entries ranked by match quality and
/// commonness; the frontend renders them like the hover tooltip.
#[tauri::command]
pub(crate) fn search_dictionary(
    dict_state: tauri::State<DictState>,
    query: String,
    limit: usize,
) -> Vec<Arc<DictEntry>> {
    dict_state.0.search(&query, limit.min(200))
}

/// Morphological tokens for a whole sentence (with char offsets), for
/// frontend consumers that need grammar-aware segmentation.
#[tauri::command]
pub(crate) fn tokenize_sentence(
    morph_cache: tauri::State<MorphCacheState>,
    tokenizer_state: tauri::State<TokenizerState>,
    text: String,
) -> Vec<MorphToken> {
    tokenize_cached(&morph_cache.0, &tokenizer_state.0, &text)
}

/// Shared implementation for scanning a single sentence.
fn scan_one(
    dict_index: &crate::index::DictionaryIndex,
    decon: &crate::deconjugate::Deconjugator,
    morph_cache: &Mutex<HashMap<String, Vec<MorphToken>>>,
    tokenizer: &Mutex<vibrato::Tokenizer>,
    text: &str,
) -> Vec<MatchSpan> {
    let tokens = tokenize_cached(morph_cache, tokenizer, text);
    let chars: Vec<char> = text.chars().collect();
    let mut spans = Vec::new();
    let mut pos = 0usize;
    while pos < chars.len() {
        if let Some(span) = lookup_from_position(text, pos, 0, dict_index, decon, &tokens) {
            if !span.entries.is_empty() {
                let end = span.end;
                spans.push(span);
                pos = end.max(pos + 1);
                continue;
            }
        }
        let next = tokens
            .iter()
            .find(|t| t.start <= pos && pos < t.end)
            .or_else(|| tokens.iter().find(|t| t.start >= pos))
            .map(|t| t.end);
        pos = next.map(|e| e.max(pos + 1)).unwrap_or(pos + 1);
    }
    spans
}

/// Scans a whole sentence into dictionary/deconjugation spans in one IPC
/// round-trip, using the same longest-match resolution as hover but sharing a
/// single tokenization. Replaces the frontend's per-character lookup loop.
#[tauri::command]
pub(crate) fn scan_sentence(
    dict_state: tauri::State<DictState>,
    decon_state: tauri::State<DeconjRulesState>,
    morph_cache: tauri::State<MorphCacheState>,
    tokenizer_state: tauri::State<TokenizerState>,
    text: String,
) -> Vec<MatchSpan> {
    scan_one(
        &dict_state.0,
        &decon_state.0,
        &morph_cache.0,
        &tokenizer_state.0,
        &text,
    )
}

/// Batched variant: scans many sentences in a single IPC round-trip so
/// callers (e.g. vocabulary coverage) don't pay per-sentence overhead.
#[tauri::command]
pub(crate) fn scan_sentences(
    dict_state: tauri::State<DictState>,
    decon_state: tauri::State<DeconjRulesState>,
    morph_cache: tauri::State<MorphCacheState>,
    tokenizer_state: tauri::State<TokenizerState>,
    texts: Vec<String>,
) -> Vec<Vec<MatchSpan>> {
    texts
        .iter()
        .map(|t| {
            scan_one(
                &dict_state.0,
                &decon_state.0,
                &morph_cache.0,
                &tokenizer_state.0,
                t,
            )
        })
        .collect()
}

#[derive(serde::Serialize)]
pub(crate) struct CoverageToken {
    pub surface: String,
    pub entry_ids: Vec<u32>,
}

/// Lightweight, token-based scan used for vocabulary coverage. Avoids the
/// expensive longest-match/deconjugation scan by looking up each token's
/// surface and base form directly in the dictionary index. Orders of
/// magnitude faster; accuracy is slightly lower for compounds but fine for
/// an approximate coverage metric.
#[tauri::command]
pub(crate) fn coverage_scan(
    dict_state: tauri::State<DictState>,
    morph_cache: tauri::State<MorphCacheState>,
    tokenizer_state: tauri::State<TokenizerState>,
    texts: Vec<String>,
) -> Vec<Vec<CoverageToken>> {
    use std::collections::HashSet;
    texts
        .iter()
        .map(|text| {
            let tokens = tokenize_cached(&morph_cache.0, &tokenizer_state.0, text);
            let mut out: Vec<CoverageToken> = Vec::new();
            let mut seen_surfaces: HashSet<String> = HashSet::new();
            for t in &tokens {
                let mut ids: Vec<u32> = Vec::new();
                let mut id_set: HashSet<u32> = HashSet::new();
                for form in [t.base_form.as_str(), t.surface.as_str()] {
                    if form.is_empty() {
                        continue;
                    }
                    if let Some(entries) = dict_state.0.by_text.get(form) {
                        for e in entries {
                            if id_set.insert(e.id) {
                                ids.push(e.id);
                            }
                        }
                    }
                }
                if !ids.is_empty() && seen_surfaces.insert(t.surface.clone()) {
                    out.push(CoverageToken {
                        surface: t.surface.clone(),
                        entry_ids: ids,
                    });
                }
            }
            out
        })
        .collect()
}

#[tauri::command]
pub(crate) fn tokenize_text(state: tauri::State<TokenizerState>, text: String) -> Vec<TokenOut> {
    let tokenizer = state.0.lock().unwrap();
    let mut worker = tokenizer.new_worker();
    worker.reset_sentence(&text);
    worker.tokenize();

    worker
        .token_iter()
        .map(|t| crate::types::token_out_from(t.surface().to_string(), t.feature()))
        .collect()
}

#[tauri::command]
pub(crate) fn export_database(app: tauri::AppHandle, dest: String) -> Result<(), String> {
    let db_path = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("immersion.db");
    std::fs::copy(&db_path, &dest).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub(crate) fn import_database(app: tauri::AppHandle, source: String) -> Result<(), String> {
    let header = std::fs::read(&source).map_err(|e| e.to_string())?;
    if header.len() < 16 || &header[..16] != b"SQLite format 3\0" {
        return Err("Selected file is not a valid SQLite database".into());
    }

    let db_path = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("immersion.db");

    // Remove sidecar files left behind by a previous connection so the
    // fresh copy starts clean (especially after a crash).
    for suffix in ["-journal", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{}", db_path.display(), suffix));
    }

    std::fs::copy(&source, &db_path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub(crate) fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

/// Copies an encoded PNG straight to the system clipboard.
///
/// The PNG is sent over Tauri's raw IPC channel (an `application/octet-stream`
/// body) instead of as a command argument. Passing image pixels through the
/// JSON IPC path makes the webview turn tens of megabytes of RGBA into a
/// number array and stringify it on the main thread, which freezes the UI for
/// seconds when copying a large stats poster.
#[tauri::command]
pub(crate) async fn copy_png_to_clipboard(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => return Err("expected raw PNG bytes".into()),
    };

    // Decoding and clipboard writes can take a moment; keep them off the
    // async runtime's worker threads and, more importantly, off the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let image = tauri::image::Image::from_bytes(&bytes).map_err(|e| e.to_string())?;
        app.clipboard()
            .write_image(&image)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Resolves a bundled runtime resource (e.g. `resources/jmdict.json`) so
/// ad-hoc "executable + resources folder" distributions work, not just
/// proper bundles or in-`target/` runs. First existing file wins:
/// 1. Tauri's Resource dir (bundled installers, cargo-run staging),
/// 2. next to the executable (`<dir>/tomoyo` + `<dir>/resources/…`),
/// 3. the current working directory,
/// 4. the crate dir (dev fallback).
/// A total miss lists every attempted absolute path so the failure is
/// self-diagnosing instead of a bare ENOENT from the setup hook.
pub(crate) fn resolve_resource(app: &tauri::AppHandle, rel: &str) -> Result<std::path::PathBuf, std::io::Error> {
    use std::path::PathBuf;

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(p) = app.path().resolve(rel, tauri::path::BaseDirectory::Resource) {
        candidates.push(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(rel));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(rel));
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(rel));

    for path in &candidates {
        if path.is_file() {
            return Ok(path.clone());
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::NotFound,
        format!(
            "resource `{rel}` not found; looked in:\n{}",
            candidates
                .iter()
                .map(|p| format!("  - {}", p.display()))
                .collect::<Vec<_>>()
                .join("\n")
        ),
    ))
}

