-- User-defined tags for individual words. Kept separate from media
-- associations (word_tags) so they can be managed independently: media
-- links say where a word was mined, custom tags are a personal
-- organisation layer used for glossary filtering and review sets.
CREATE TABLE custom_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    color TEXT NOT NULL DEFAULT '#89b4fa',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE word_custom_tags (
    word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES custom_tags(id) ON DELETE CASCADE,
    PRIMARY KEY (word_id, tag_id)
);

CREATE INDEX idx_word_custom_tags_tag ON word_custom_tags(tag_id);
