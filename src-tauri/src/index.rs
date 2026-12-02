use crate::normalize;
use crate::rank::priority_score;
use crate::types::DictEntry;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Result ranks for dictionary-wide search (lower is better): an exact
/// spelling beats an exact reading, then prefix matches, then entries that
/// merely contain the query, and finally English definition matches.
const SEARCH_EXACT_SPELLING: u8 = 0;
const SEARCH_EXACT_READING: u8 = 1;
const SEARCH_PREFIX: u8 = 2;
const SEARCH_CONTAINS: u8 = 3;
const SEARCH_DEFINITION: u8 = 4;
// Definition matches add their gloss index, capped so every definition
// match still sorts after every headword match (which rank 0–3).
const MAX_DEFINITION_RANK_OFFSET: usize = 24;

pub(crate) struct DictionaryIndex {
    pub(crate) by_text: HashMap<String, Vec<Arc<DictEntry>>>,
    pub(crate) by_id: HashMap<u32, Arc<DictEntry>>,
    // Maps each bigram (and, for single-character text, each unigram) to
    // the set of entry ids that contain it somewhere in a spelling or
    // reading. Used to narrow "contains" searches to a small candidate
    // set instead of scanning every entry.
    pub(crate) by_bigram: HashMap<String, HashSet<u32>>,
}

pub(crate) struct DictState(pub(crate) DictionaryIndex);

fn bigrams(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() < 2 {
        // single-character text: index the character itself so short
        // queries/spellings are still reachable
        return vec![chars.iter().collect()];
    }
    chars.windows(2).map(|w| w.iter().collect()).collect()
}

/// ASCII-only, case-insensitive whole-word test for English definition
/// search. `needle` must be delimited by non-alphanumeric bytes (or the
/// string edges), so "eat" matches "to eat" but not "great", "create",
/// "death", or "features".
pub(crate) fn contains_ascii_word(haystack: &str, needle: &str) -> bool {
    let needle = needle.as_bytes();
    if needle.is_empty() {
        return true;
    }
    let haystack = haystack.as_bytes();
    if needle.len() > haystack.len() {
        return false;
    }
    haystack
        .windows(needle.len())
        .enumerate()
        .any(|(start, window)| {
            window.eq_ignore_ascii_case(needle)
                && (start == 0 || !haystack[start - 1].is_ascii_alphanumeric())
                && (start + needle.len() == haystack.len()
                    || !haystack[start + needle.len()].is_ascii_alphanumeric())
        })
}

/// Ranks an English-definition match by where it occurs in the gloss list.
/// Primary senses ("to eat" as sense 0 of 食べる) outrank a match buried in a
/// long sense list ("to eat" as sense 24 of 遣る), so definition search does
/// not just return the most common word that happens to have a matching
/// minor sense.
fn definition_search_rank(definitions: &[String], query: &str) -> Option<u8> {
    let index = definitions
        .iter()
        .position(|definition| contains_ascii_word(definition, query))?;
    Some(SEARCH_DEFINITION + index.min(MAX_DEFINITION_RANK_OFFSET) as u8)
}

/// Best search rank for an entry's headwords. Latin forms are compared
/// case-insensitively so queries like `dvd` still reach the `DVD` entry.
fn form_search_rank(entry: &DictEntry, variants: &[String]) -> Option<u8> {
    let mut best = u8::MAX;
    let mut check = |form: &str, exact_rank: u8| {
        for variant in variants {
            if variant.is_empty() {
                continue;
            }
            let (exact, prefix, contains) = if form.is_ascii() && variant.is_ascii() {
                let form_lower = form.to_ascii_lowercase();
                let variant_lower = variant.to_ascii_lowercase();
                (
                    form_lower == variant_lower,
                    form_lower.starts_with(&variant_lower),
                    form_lower.contains(&variant_lower),
                )
            } else {
                (
                    form == variant.as_str(),
                    form.starts_with(variant.as_str()),
                    form.contains(variant.as_str()),
                )
            };
            if exact {
                best = best.min(exact_rank);
            } else if prefix {
                best = best.min(SEARCH_PREFIX);
            } else if contains {
                best = best.min(SEARCH_CONTAINS);
            }
        }
    };

    for spelling in &entry.spellings {
        for form in normalize::normalize_variants(spelling) {
            check(&form, SEARCH_EXACT_SPELLING);
        }
    }
    for reading in &entry.readings {
        for form in normalize::normalize_variants(reading) {
            check(&form, SEARCH_EXACT_READING);
        }
    }

    (best != u8::MAX).then_some(best)
}

impl DictionaryIndex {
    /// Built exclusively from JMdict entries. The morphological tokenizer
    /// (IPADIC/UniDic — whichever splitter is configured) never creates
    /// entries; it only informs segmentation (token boundaries, base forms,
    /// context readings). Every `MatchSpan.entries` id is therefore always a
    /// JMdict id present in `by_id`.
    pub(crate) fn build(entries: Vec<DictEntry>) -> Self {
        let mut by_text: HashMap<String, Vec<Arc<DictEntry>>> = HashMap::new();
        let mut by_id: HashMap<u32, Arc<DictEntry>> = HashMap::new();
        let mut by_bigram: HashMap<String, HashSet<u32>> = HashMap::new();

        for entry in entries {
            let entry = Arc::new(entry);

            for spelling in entry.spellings.iter().chain(entry.readings.iter()) {
                // Index every chouonpu variant (セーソー under both せえそお
                // and せいそう) so queries with or without ー both hit, in
                // either direction.
                for key in normalize::normalize_variants(spelling) {
                    by_text.entry(key.clone()).or_default().push(Arc::clone(&entry));

                    for gram in bigrams(&key) {
                        by_bigram.entry(gram).or_default().insert(entry.id);
                    }
                }
                // Also index katakana script forms raw (シャイ under シャイ,
                // not just しゃい): normalization folds katakana away, so an
                // exact-script match outranks normalized-only homophones at
                // lookup time (シャイ the loanword beats 謝意/社医 for
                // katakana シャイ). Hiragana/kanji raw forms are skipped —
                // their normalized keys already reach the same entries, and
                // re-ranking those would dethrone morphological winners
                // (しろ imperative -> する must beat 白).
                let has_katakana = spelling
                    .chars()
                    .any(|c| ('\u{30A0}'..='\u{30FF}').contains(&c));
                if has_katakana
                    && normalize::normalize_variants(spelling)
                        .iter()
                        .all(|k| k != spelling)
                {
                    by_text.entry(spelling.clone()).or_default().push(Arc::clone(&entry));
                }
            }

            by_id.insert(entry.id, Arc::clone(&entry));
        }

        Self { by_text, by_id, by_bigram }
    }

    /// Entry ids whose spellings/readings may contain any of `variants`,
    /// narrowed through the bigram postings. The actual `contains` check is
    /// still the caller's job — postings only prove shared bigrams.
    fn candidate_ids(&self, variants: &[String]) -> HashSet<u32> {
        let mut candidate_ids: HashSet<u32> = HashSet::new();
        for normalized in variants {
            if normalized.is_empty() {
                continue;
            }
            let grams = bigrams(normalized);

            // Intersect posting lists, starting from the smallest to minimize work.
            let mut posting_sets: Vec<&HashSet<u32>> = grams
                .iter()
                .filter_map(|g| self.by_bigram.get(g))
                .collect();

            if posting_sets.len() < grams.len() {
                // at least one bigram in the query doesn't exist anywhere in the
                // dictionary at all, so no entry can possibly contain the query
                continue;
            }

            posting_sets.sort_by_key(|s| s.len());

            let mut candidates: HashSet<u32> = posting_sets[0].clone();
            for set in &posting_sets[1..] {
                candidates.retain(|id| set.contains(id));
            }
            candidate_ids.extend(candidates);
        }
        candidate_ids
    }

    /// Searches the whole JMdict for `query`: headword spellings/readings
    /// first (exact, then prefix, then substring), then English definitions.
    /// Results are ranked by match quality and commonness so the most useful
    /// entries come first, matching the lookup tooltip's presentation.
    pub(crate) fn search(&self, query: &str, limit: usize) -> Vec<Arc<DictEntry>> {
        let query = query.trim();
        if query.is_empty() || limit == 0 {
            return Vec::new();
        }

        let variants = normalize::normalize_variants(query);
        if variants.iter().all(|v| v.is_empty()) {
            return Vec::new();
        }

        let definition_query = query.to_lowercase();
        let search_definitions = definition_query.chars().any(|c| c.is_ascii_alphabetic());
        let candidate_ids = self.candidate_ids(&variants);

        let mut scored: Vec<(u8, Arc<DictEntry>)> = Vec::new();
        let mut seen: HashSet<u32> = HashSet::new();
        for id in candidate_ids {
            if let Some(entry) = self.by_id.get(&id) {
                if let Some(rank) = form_search_rank(entry, &variants) {
                    scored.push((rank, Arc::clone(entry)));
                    seen.insert(id);
                }
            }
        }

        if search_definitions {
            for (id, entry) in &self.by_id {
                if seen.contains(id) {
                    continue;
                }
                if let Some(rank) = definition_search_rank(&entry.definitions, &definition_query) {
                    scored.push((rank, Arc::clone(entry)));
                }
            }
        }

        let rank_or_last = |e: &Arc<DictEntry>| if e.freq_rank == 0 { u32::MAX } else { e.freq_rank };
        scored.sort_by(|(a_rank, a), (b_rank, b)| {
            a_rank
                .cmp(b_rank)
                .then(priority_score(b).cmp(&priority_score(a)))
                .then(rank_or_last(a).cmp(&rank_or_last(b)))
                .then(a.id.cmp(&b.id))
        });
        scored.truncate(limit);
        scored.into_iter().map(|(_, entry)| entry).collect()
    }
}

pub(crate) fn find_containing(query: &str, index: &DictionaryIndex, limit: usize) -> Vec<Arc<DictEntry>> {
    // Match any chouonpu variant of the query, so related entries work in
    // both directions (せいそう finds セーソー entries and vice versa).
    let variants = normalize::normalize_variants(query);
    if variants.iter().all(|v| v.is_empty()) {
        return Vec::new();
    }

    let candidate_ids = index.candidate_ids(&variants);

    let mut results: Vec<(Arc<DictEntry>, bool)> = Vec::new();
    for id in candidate_ids {
        if let Some(entry) = index.by_id.get(&id) {
            let forms: Vec<String> = entry.spellings.iter().chain(entry.readings.iter())
                .flat_map(|s| normalize::normalize_variants(s))
                .collect();
    
            let is_exact = variants.iter().any(|v| forms.iter().any(|f| f == v));
            let actually_contains = is_exact || variants.iter().any(|v| forms.iter().any(|f| f.contains(v)));
    
            if actually_contains {
                results.push((Arc::clone(entry), is_exact));
            }
        }
    }
    
    // Exact matches first, then newspaper priority, then the VN corpus rank
    // (same tiebreak as the main results, so a ranked containing-word like
    // 日陰者 #47163 outranks unlisted ones), then id: the candidate set is a
    // HashSet, so without a total order the related list would shuffle
    // between lookups.
    let rank_or_last = |e: &Arc<DictEntry>| if e.freq_rank == 0 { u32::MAX } else { e.freq_rank };
    results.sort_by(|(a, a_exact), (b, b_exact)| {
        b_exact.cmp(a_exact)
            .then(priority_score(b).cmp(&priority_score(a)))
            .then(rank_or_last(a).cmp(&rank_or_last(b)))
            .then(a.id.cmp(&b.id))
    });
    results.truncate(limit);
    
    results.into_iter().map(|(e, _)| e).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn definition_search_requires_whole_words() {
        assert!(contains_ascii_word("to eat", "eat"));
        assert!(contains_ascii_word("EAT; consume", "eat"));
        assert!(contains_ascii_word("(eat) heartily", "eat"));
        assert!(!contains_ascii_word("great", "eat"));
        assert!(!contains_ascii_word("creates a noun", "eat"));
        assert!(!contains_ascii_word("after one's death", "eat"));
        assert!(!contains_ascii_word("(facial) features", "eat"));
        // Whole-word search deliberately ignores inflected forms; those have
        // their own dictionary forms in JMdict glosses.
        assert!(!contains_ascii_word("eating", "eat"));
    }

    #[test]
    fn definition_rank_prefers_earlier_glosses() {
        let primary = vec!["to eat".to_string(), "to live on".to_string()];
        let minor = vec!["to do".to_string(), "to send".to_string(), "to eat".to_string()];

        let primary_rank = definition_search_rank(&primary, "eat").unwrap();
        let minor_rank = definition_search_rank(&minor, "eat").unwrap();
        assert!(primary_rank < minor_rank);
        assert_eq!(definition_search_rank(&["to cut".to_string()], "eat"), None);
    }
}
