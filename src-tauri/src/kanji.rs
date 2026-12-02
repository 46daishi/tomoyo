//! KANJIDIC-backed kanji lookup: the lookup tooltip asks for every kanji in
//! the hovered surface, while the lookup page searches kanji by character,
//! reading, or English meaning. Both return meanings, on/kun readings, and
//! example words containing the kanji drawn from the JMdict index.
//!
//! The JMdict bigram index cannot answer "words containing this one kanji"
//! (multi-character entries only post their bigrams), so a small char index
//! is built once at startup and pre-sorted by commonness.

use crate::index::{contains_ascii_word, DictionaryIndex};
use crate::normalize;
use crate::rank::priority_score;
use crate::types::DictEntry;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(serde::Deserialize)]
pub(crate) struct KanjiEntry {
    #[serde(default)]
    pub(crate) m: Vec<String>,
    #[serde(default)]
    pub(crate) on: Vec<String>,
    #[serde(default)]
    pub(crate) kun: Vec<String>,
    /// Visual components from KRADFILE, in drawing order. The kanji itself
    /// is omitted, so self-contained radicals like 水 have none.
    #[serde(default)]
    pub(crate) c: Vec<String>,
    /// Newspaper frequency rank (lower is more common). Absent for kanji
    /// outside the frequency table.
    #[serde(default)]
    pub(crate) f: Option<u32>,
}

pub(crate) struct KanjidicState {
    entries: HashMap<String, KanjiEntry>,
    examples_by_char: HashMap<char, Vec<Arc<DictEntry>>>,
}

impl KanjidicState {
    pub(crate) fn load(json: &str, index: &DictionaryIndex) -> serde_json::Result<Self> {
        let entries: HashMap<String, KanjiEntry> = serde_json::from_str(json)?;

        let mut examples_by_char: HashMap<char, Vec<Arc<DictEntry>>> = HashMap::new();
        for entry in index.by_id.values() {
            let Some(spelling) = entry.spellings.first() else {
                continue;
            };
            let Some(reading) = entry.readings.first() else {
                continue;
            };
            if entry.kana_only || reading.is_empty() {
                continue;
            }

            let mut seen = HashSet::new();
            for character in spelling.chars().filter(|c| is_kanji(*c)) {
                if seen.insert(character) {
                    examples_by_char
                        .entry(character)
                        .or_default()
                        .push(Arc::clone(entry));
                }
            }
        }

        // Commonness order, computed once: corpus rank (lower first; 0 =
        // unranked sorts last), then JMdict priority score (higher first),
        // then id for a stable order.
        let rank_or_last = |e: &DictEntry| {
            if e.freq_rank == 0 {
                u32::MAX
            } else {
                e.freq_rank
            }
        };
        for examples in examples_by_char.values_mut() {
            examples.sort_by(|a, b| {
                rank_or_last(a)
                    .cmp(&rank_or_last(b))
                    .then(priority_score(b).cmp(&priority_score(a)))
                    .then(a.id.cmp(&b.id))
            });
        }

        Ok(Self {
            entries,
            examples_by_char,
        })
    }

    /// Returns KANJIDIC data for every distinct kanji in `surface`, in reading
    /// order. Used both by the tooltip (hovered span) and by kanji queries,
    /// where the characters the user typed are the result.
    fn surface_lookup(&self, surface: &str, per_kanji: usize) -> Vec<KanjiInfo> {
        let mut seen = HashSet::new();
        let mut result = Vec::new();

        for character in surface.chars().filter(|c| is_kanji(*c)) {
            if !seen.insert(character) {
                continue;
            }

            let key = character.to_string();
            result.push(kanji_info(
                self,
                character,
                self.entries.get(&key),
                per_kanji,
                None,
            ));
        }

        result
    }

    /// Searches KANJIDIC independently of the JMdict word search:
    /// - a query containing kanji resolves those characters directly;
    /// - a kana query matches on/kun readings (prefixes allowed for stems);
    /// - an English query matches whole words in the kanji meanings.
    ///
    /// Reading and meaning searches are ordered by newspaper frequency rank
    /// (lower first; unranked last). Kanji queries keep the order typed.
    pub(crate) fn search(&self, query: &str, per_kanji: usize, limit: usize) -> Vec<KanjiInfo> {
        let query = query.trim();
        if query.is_empty() || limit == 0 {
            return Vec::new();
        }

        if query.chars().any(is_kanji) {
            let mut results = self.surface_lookup(query, per_kanji);
            results.truncate(limit);
            return results;
        }

        // (match quality, frequency rank, list index, matched meaning, char, entry)
        let mut matches: Vec<(u8, u32, usize, Option<usize>, &str, &KanjiEntry)> = Vec::new();

        if query.chars().any(is_kana) {
            // Fold halfwidth katakana before comparing so ｽｲ and スイ match.
            let reading = reading_key(&normalize::normalize_text(query));
            if reading.is_empty() {
                return Vec::new();
            }
            for (character, entry) in &self.entries {
                if let Some((quality, index)) = reading_match_rank(entry, &reading) {
                    matches.push((
                        quality,
                        frequency_rank(entry),
                        index,
                        None,
                        character.as_str(),
                        entry,
                    ));
                }
            }
        } else {
            let query = query.to_lowercase();
            let tokens = meaning_tokens(&query);
            if tokens.is_empty() {
                return Vec::new();
            }
            for (character, entry) in &self.entries {
                if let Some((quality, index)) = meaning_match_rank(&entry.m, &query, &tokens) {
                    matches.push((
                        quality,
                        frequency_rank(entry),
                        index,
                        Some(index),
                        character.as_str(),
                        entry,
                    ));
                }
            }
        }

        matches.sort_by(|a, b| {
            a.1.cmp(&b.1)
                .then(a.0.cmp(&b.0))
                .then(a.2.cmp(&b.2))
                .then(a.4.cmp(b.4))
        });
        matches.truncate(limit);

        matches
            .into_iter()
            .filter_map(|(_, _, _, focus_meaning, character, entry)| {
                let character = character.chars().next()?;
                Some(kanji_info(
                    self,
                    character,
                    Some(entry),
                    per_kanji,
                    focus_meaning,
                ))
            })
            .collect()
    }
}

#[derive(serde::Serialize, Debug)]
pub(crate) struct KanjiExample {
    pub(crate) spelling: String,
    pub(crate) reading: String,
    pub(crate) definitions: Vec<String>,
}

#[derive(serde::Serialize, Debug)]
pub(crate) struct KanjiComponent {
    pub(crate) character: String,
    pub(crate) meanings: Vec<String>,
}

#[derive(serde::Serialize)]
pub(crate) struct KanjiInfo {
    pub(crate) character: String,
    pub(crate) frequency: Option<u32>,
    pub(crate) meanings: Vec<String>,
    pub(crate) on: Vec<String>,
    pub(crate) kun: Vec<String>,
    pub(crate) components: Vec<KanjiComponent>,
    pub(crate) examples: Vec<KanjiExample>,
}

/// CJK unified ideographs (incl. extensions and compatibility forms), the
/// characters KANJIDIC can answer for. Punctuation, 々 and 〆 are excluded.
fn is_kanji(c: char) -> bool {
    matches!(
        c as u32,
        0x3400..=0x4DBF     // Extension A
        | 0x4E00..=0x9FFF   // Unified Ideographs
        | 0xF900..=0xFAFF   // Compatibility Ideographs
        | 0x20000..=0x2FA1F // Extensions B–F + compatibility supplement
        | 0x30000..=0x3134F // Extension G
    )
}

fn is_kana(c: char) -> bool {
    matches!(
        c as u32,
        0x3040..=0x309F     // Hiragana
        | 0x30A0..=0x30FF   // Katakana (incl. ー and ・)
        | 0xFF65..=0xFF9F   // Halfwidth katakana
    )
}

/// Normalizes a KANJIDIC reading for query matching: drops the okurigana
/// dot/hyphen and folds katakana to hiragana, so `く.う`, `くう`, and `クウ`
/// all compare equal.
fn reading_key(reading: &str) -> String {
    reading
        .chars()
        .filter(|c| *c != '.' && *c != '-')
        .map(|c| match c as u32 {
            0x30A1..=0x30F6 => char::from_u32(c as u32 - 0x60).unwrap_or(c),
            _ => c,
        })
        .collect()
}

fn frequency_rank(entry: &KanjiEntry) -> u32 {
    entry.f.unwrap_or(u32::MAX)
}

const MEANING_STOP_WORDS: &[&str] = &[
    "a", "an", "and", "for", "in", "of", "on", "or", "the", "to", "with",
];

/// Splits an English query into content words, so "to eat" and "eat" both
/// match the meaning "eat" without letting stop words dominate the ranking.
fn meaning_tokens(query: &str) -> Vec<String> {
    query
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '\'')
        .filter(|token| token.len() >= 2)
        .map(|token| token.to_lowercase())
        .filter(|token| !MEANING_STOP_WORDS.contains(&token.as_str()))
        .collect()
}

/// Matches a query against a kanji's English meanings. The whole query as an
/// exact gloss beats an exact content word, which beats the word appearing
/// inside a longer gloss ("person" vs "person in charge"). Only whole words
/// count, so "eat" never matches "great" or "create".
fn meaning_match_rank(meanings: &[String], query: &str, tokens: &[String]) -> Option<(u8, usize)> {
    let mut best: Option<(u8, usize)> = None;

    for (index, meaning) in meanings.iter().enumerate() {
        let meaning = meaning.to_lowercase();
        let quality = if meaning == query {
            0
        } else if tokens.iter().any(|token| meaning == *token) {
            1
        } else if tokens
            .iter()
            .any(|token| contains_ascii_word(&meaning, token))
        {
            2
        } else {
            continue;
        };

        let candidate = (quality, index);
        if best.is_none_or(|current| candidate < current) {
            best = Some(candidate);
        }
        if quality == 0 {
            break;
        }
    }

    best
}

/// Matches a normalized kana query against on/kun readings. Exact readings
/// beat prefixes (querying the stem たべ finds たべる), and single kana never
/// prefix-match because that would return most of the dictionary.
fn reading_match_rank(entry: &KanjiEntry, query: &str) -> Option<(u8, usize)> {
    let allow_prefix = query.chars().count() >= 2;
    let mut prefix: Option<usize> = None;

    for (index, reading) in entry.on.iter().chain(entry.kun.iter()).enumerate() {
        let key = reading_key(reading);
        if key == query {
            return Some((0, index));
        }
        if allow_prefix && key.starts_with(query) && prefix.is_none() {
            prefix = Some(index);
        }
    }

    prefix.map(|index| (1, index))
}

/// KRADFILE uses a handful of shapes that KANJIDIC either lacks or describes
/// only as a radical. These glosses are what the shape is normally called in
/// a component breakdown.
const COMPONENT_GLOSSES: &[(&str, &[&str])] = &[
    ("⺅", &["person"]),
    ("⺌", &["small"]),
    ("⺹", &["old"]),
    ("⺾", &["grass"]),
    ("⻏", &["village"]),
    ("⻖", &["mound"]),
    ("ノ", &["slash"]),
    ("ハ", &["eight"]),
    ("ヨ", &["snout"]),
    ("｜", &["vertical line"]),
    ("丿", &["slash"]),
    ("亅", &["hook"]),
    ("𠆢", &["person"]),
    ("辶", &["movement"]),
    ("彳", &["walk", "going"]),
    ("冖", &["cover"]),
    ("冫", &["ice"]),
    ("厂", &["cliff"]),
    ("厶", &["private"]),
    ("尢", &["lame"]),
    ("夂", &["winter"]),
    ("頁", &["head"]),
];

/// Strips KANJIDIC's "radical (no. N)" suffix so the hover text is the
/// meaning rather than a dictionary cross-reference. The "or ..." branch is
/// dropped too: "spoon or katakana hi radical" becomes "spoon".
fn clean_component_meaning(meaning: &str) -> Option<String> {
    let mut text = meaning.trim();
    if let Some(index) = text.find(" radical") {
        text = text[..index].trim();
        if let Some(index) = text.find(" or ") {
            text = text[..index].trim();
        }
    }
    (!text.is_empty()).then(|| text.to_string())
}

fn component_meanings(entry: &KanjiEntry) -> Vec<String> {
    let mut meanings = Vec::new();
    for meaning in &entry.m {
        let Some(meaning) = clean_component_meaning(meaning) else {
            continue;
        };
        if !meanings.contains(&meaning) {
            meanings.push(meaning);
        }
        if meanings.len() == 2 {
            break;
        }
    }
    meanings
}

fn component_info(state: &KanjidicState, character: &str) -> KanjiComponent {
    let meanings = COMPONENT_GLOSSES
        .iter()
        .find(|(glyph, _)| *glyph == character)
        .map(|(_, meanings)| meanings.iter().map(|m| (*m).to_string()).collect())
        .or_else(|| {
            state
                .entries
                .get(character)
                .map(|entry| component_meanings(entry))
        })
        .unwrap_or_default();

    KanjiComponent {
        character: character.to_string(),
        meanings,
    }
}

fn kanji_info(
    state: &KanjidicState,
    character: char,
    entry: Option<&KanjiEntry>,
    per_kanji: usize,
    focus_meaning: Option<usize>,
) -> KanjiInfo {
    KanjiInfo {
        character: character.to_string(),
        frequency: entry.and_then(|e| e.f),
        // Keep the meaning row compact; KANJIDIC can list many senses (見
        // has seven) and the panel only has room for a glance. Search results
        // put the meaning that matched the query first so the card explains
        // why the kanji is listed.
        meanings: entry
            .map(|e| {
                let mut meanings = Vec::with_capacity(3);
                if let Some(meaning) = focus_meaning.and_then(|index| e.m.get(index)) {
                    meanings.push(meaning.clone());
                }
                for meaning in &e.m {
                    if meanings.len() >= 3 {
                        break;
                    }
                    if !meanings.contains(meaning) {
                        meanings.push(meaning.clone());
                    }
                }
                meanings
            })
            .unwrap_or_default(),
        on: entry.map(|e| e.on.clone()).unwrap_or_default(),
        kun: entry.map(|e| e.kun.clone()).unwrap_or_default(),
        components: entry
            .map(|e| e.c.iter().map(|c| component_info(state, c)).collect())
            .unwrap_or_default(),
        examples: example_words(state, character, per_kanji),
    }
}

/// Picks up to `limit` example words that contain `character` in their
/// primary spelling. The candidates are already commonness-sorted, and
/// compounds read better as examples than the bare kanji (日本 over 日), so
/// single-character words are only used to fill a short list for rare kanji.
fn example_words(state: &KanjidicState, character: char, limit: usize) -> Vec<KanjiExample> {
    let Some(candidates) = state.examples_by_char.get(&character) else {
        return Vec::new();
    };

    let mut compounds = Vec::new();
    let mut singles = Vec::new();
    let mut seen = HashSet::new();

    for entry in candidates {
        let Some(spelling) = entry.spellings.first() else {
            continue;
        };
        let Some(reading) = entry.readings.first() else {
            continue;
        };
        if !spelling.contains(character) || !seen.insert(spelling.clone()) {
            continue;
        }
        if entry.definitions.is_empty() {
            continue;
        }

        let example = KanjiExample {
            spelling: spelling.clone(),
            reading: reading.clone(),
            // Two senses are enough for a glance; JMdict entries can carry
            // long sense lists that would dominate the tooltip.
            definitions: entry.definitions.iter().take(2).cloned().collect(),
        };
        if spelling.chars().count() > 1 {
            compounds.push(example);
            if compounds.len() >= limit {
                break;
            }
        } else {
            singles.push(example);
        }
    }

    compounds.extend(singles);
    compounds.truncate(limit);
    compounds
}

/// Returns KANJIDIC data for every distinct kanji in `surface`, in reading
/// order. Kanji missing from KANJIDIC still get an entry (empty readings) so
/// the tab can list the character, and dictionary examples are still tried.
#[tauri::command]
pub(crate) fn lookup_kanji(
    kanjidic: tauri::State<KanjidicState>,
    surface: String,
    examples: usize,
) -> Vec<KanjiInfo> {
    kanjidic.surface_lookup(&surface, examples.clamp(1, 5))
}

/// Searches KANJIDIC for the lookup page's Kanji tab: kanji characters,
/// kana readings, or English meanings. Results are independent of the JMdict
/// word search and ranked best-match first.
#[tauri::command]
pub(crate) fn search_kanji(
    kanjidic: tauri::State<KanjidicState>,
    query: String,
    examples: usize,
    limit: usize,
) -> Vec<KanjiInfo> {
    kanjidic.search(&query, examples.clamp(1, 5), limit.clamp(1, 100))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::DictEntry;

    fn dictionary_index() -> DictionaryIndex {
        let json = std::fs::read_to_string("resources/jmdict.json").unwrap();
        let entries: Vec<DictEntry> = serde_json::from_str(&json).unwrap();
        DictionaryIndex::build(entries)
    }

    fn kanjidic_state(index: &DictionaryIndex) -> KanjidicState {
        let json = std::fs::read_to_string("resources/kanjidic.json").unwrap();
        KanjidicState::load(&json, index).unwrap()
    }

    fn kanjidic_only() -> KanjidicState {
        kanjidic_state(&DictionaryIndex::build(Vec::new()))
    }

    #[test]
    fn is_kanji_covers_ideographs_only() {
        assert!(is_kanji('日'));
        assert!(is_kanji('𠮟'));
        assert!(!is_kanji('々'));
        assert!(!is_kanji('あ'));
        assert!(!is_kanji('A'));
    }

    #[test]
    fn parses_kanjidic_readings() {
        let json = std::fs::read_to_string("resources/kanjidic.json").unwrap();
        let empty_index = DictionaryIndex::build(Vec::new());
        let state = KanjidicState::load(&json, &empty_index).unwrap();
        let day = state.entries.get("日").unwrap();
        assert!(day.m.iter().any(|m| m == "day"));
        assert!(day.on.iter().any(|on| on == "ニチ"));
        assert!(day.kun.iter().any(|kun| kun == "ひ"));
    }

    #[test]
    fn searches_kanji_by_english_meaning() {
        let state = kanjidic_only();

        let person = state.search("person", 1, 50);
        assert_eq!(person.first().map(|k| k.character.as_str()), Some("人"));
        assert_eq!(person.first().and_then(|k| k.frequency), Some(5));
        assert!(person.iter().any(|k| k.character == "者"));

        // The matching sense is surfaced even when it is not one of the
        // kanji's first three meanings (傍: "third person" is last).
        let bystander = person.iter().find(|k| k.character == "傍").unwrap();
        assert_eq!(
            bystander.meanings.first().map(String::as_str),
            Some("third person")
        );

        let eat = state.search("eat", 1, 50);
        assert_eq!(eat.first().map(|k| k.character.as_str()), Some("食"));
        assert!(eat.iter().all(|k| k.meanings.iter().all(|m| m != "great")));
    }

    #[test]
    fn searches_kanji_by_kana_reading() {
        let state = kanjidic_only();

        let kun = state.search("たべる", 1, 50);
        assert_eq!(kun.first().map(|k| k.character.as_str()), Some("食"));

        let stem = state.search("たべ", 1, 50);
        assert!(stem.iter().any(|k| k.character == "食"));

        let on = state.search("スイ", 1, 50);
        assert!(on.iter().any(|k| k.character == "水"));

        let halfwidth = state.search("ｽｲ", 1, 50);
        assert!(halfwidth.iter().any(|k| k.character == "水"));
    }

    #[test]
    fn kanji_search_returns_typed_characters_directly() {
        let state = kanjidic_only();

        let direct = state.search("水", 1, 50);
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0].character, "水");
        assert_eq!(
            direct[0].meanings.first().map(String::as_str),
            Some("water")
        );

        let mixed = state.search("食べる", 1, 50);
        assert_eq!(mixed.len(), 1);
        assert_eq!(mixed[0].character, "食");
    }

    #[test]
    fn reading_and_meaning_search_sorts_by_frequency() {
        let state = kanjidic_only();

        for query in ["とも", "walk"] {
            let results = state.search(query, 1, 50);
            let frequencies: Vec<u32> = results
                .iter()
                .map(|kanji| kanji.frequency.unwrap_or(u32::MAX))
                .collect();
            assert!(
                frequencies.windows(2).all(|pair| pair[0] <= pair[1]),
                "{query} results should be frequency-sorted, got {frequencies:?}"
            );
        }

        // Typed kanji keep the user's order instead of being frequency-sorted.
        let direct = state.search("友達", 1, 50);
        let characters: Vec<&str> = direct
            .iter()
            .map(|kanji| kanji.character.as_str())
            .collect();
        assert_eq!(characters, vec!["友", "達"]);
    }

    #[test]
    fn reading_and_meaning_matching_require_whole_forms() {
        assert_eq!(reading_key("く.う"), "くう");
        assert_eq!(reading_key("スイ"), "すい");
        assert_eq!(reading_key("みず-"), "みず");

        let eat_tokens = meaning_tokens("to eat");
        assert_eq!(eat_tokens, vec!["eat".to_string()]);
        assert_eq!(
            meaning_match_rank(&["to eat".to_string()], "to eat", &eat_tokens),
            Some((0, 0))
        );
        assert_eq!(
            meaning_match_rank(&["great".to_string()], "eat", &eat_tokens),
            None
        );
    }

    #[test]
    #[ignore = "loads the full JMdict; run with --ignored"]
    fn example_words_prefer_distinct_compounds() {
        let index = dictionary_index();
        let state = kanjidic_state(&index);
        let examples = example_words(&state, '日', 3);
        assert_eq!(examples.len(), 3);
        assert!(examples
            .iter()
            .all(|e| e.spelling.contains('日') && !e.reading.is_empty()));
        assert!(examples.iter().all(|e| !e.definitions.is_empty()));
        assert!(examples.iter().all(|e| e.definitions.len() <= 2));
        assert!(examples.iter().all(|e| e.spelling.chars().count() > 1));

        let mut spellings = HashSet::new();
        for example in &examples {
            assert!(spellings.insert(example.spelling.clone()));
        }
        println!("{examples:?}");
    }
}
