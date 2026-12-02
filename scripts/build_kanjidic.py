#!/usr/bin/env python3
"""Build the compact KANJIDIC resource used by the kanji lookup.

Usage:
    build_kanjidic.py [kanjidic2.xml] [kanjidic.json] [kradfile-u]

The third argument is optional. If omitted, a ``kradfile-u`` next to the
KANJIDIC2 XML is used when present. KRADFILE supplies the visual component
decomposition written as the compact ``c`` field:

    "泳": {..., "c": ["氵", "水", "丶"]}

Download the source files from EDRDG:
    https://www.edrdg.org/wiki/index.php/KANJIDIC_Project
    https://www.edrdg.org/krad/kradinf.html
"""

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def parse_kanjidic2(xml_path: Path) -> dict:
    kanji_map = {}

    # Stream elements so memory stays low (~18 MB XML)
    context = ET.iterparse(xml_path, events=("end",))
    for _, elem in context:
        if elem.tag != "character":
            continue

        literal = elem.findtext("literal")
        if not literal:
            elem.clear()
            continue

        entry = {}

        # Metadata (<misc>)
        misc = elem.find("misc")
        if misc is not None:
            grade = misc.findtext("grade")
            if grade:
                entry["g"] = int(grade)

            # First stroke_count is the standard count; extra ones are variants
            strokes = misc.findtext("stroke_count")
            if strokes:
                entry["s"] = int(strokes)

            freq = misc.findtext("freq")
            if freq:
                entry["f"] = int(freq)

            jlpt = misc.findtext("jlpt")
            if jlpt:
                entry["j"] = int(jlpt)

        # Readings & Meanings (<reading_meaning>)
        rm = elem.find("reading_meaning")
        if rm is not None:
            onyomi = []
            kunyomi = []
            meanings = []

            for rmgroup in rm.findall("rmgroup"):
                for r in rmgroup.findall("reading"):
                    r_type = r.get("r_type")
                    if r.text:
                        if r_type == "ja_on":
                            onyomi.append(r.text)
                        elif r_type == "ja_kun":
                            kunyomi.append(r.text)

                for m in rmgroup.findall("meaning"):
                    # Keep English meanings only (no m_lang attribute)
                    if m.get("m_lang") is None and m.text:
                        meanings.append(m.text)

            nanori = [n.text for n in rm.findall("nanori") if n.text]

            if onyomi:
                entry["on"] = onyomi
            if kunyomi:
                entry["kun"] = kunyomi
            if nanori:
                entry["nanori"] = nanori
            if meanings:
                entry["m"] = meanings

        kanji_map[literal] = entry
        elem.clear()

    return kanji_map


def parse_kradfile(path: Path) -> dict:
    """Read KRADFILE-u into {kanji: [component, ...]}.

    The kanji itself is not a useful component (水 : 水), and a few entries
    repeat a shape, so both are dropped while preserving KRADFILE's order.
    """
    components = {}
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or " : " not in line:
                continue

            kanji, raw = line.split(" : ", 1)
            parts = []
            seen = set()
            for part in raw.split():
                if part == kanji or part in seen:
                    continue
                seen.add(part)
                parts.append(part)

            if parts:
                components[kanji] = parts

    return components


def main():
    input_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("kanjidic2.xml")
    output_path = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("kanjidic.json")

    if len(sys.argv) > 3:
        kradfile_path = Path(sys.argv[3])
    else:
        sibling = input_path.with_name("kradfile-u")
        kradfile_path = sibling if sibling.exists() else None

    data = parse_kanjidic2(input_path)

    if kradfile_path is not None:
        components = parse_kradfile(kradfile_path)
        missing = set(data) - set(components)
        for kanji, parts in components.items():
            if kanji in data:
                data[kanji]["c"] = parts
        print(
            f"Added components to {len(data) - len(missing)} of {len(data)} "
            f"kanji from {kradfile_path}"
        )
        if missing:
            print(f"Note: {len(missing)} kanji are self-contained radicals")
    else:
        print("No kradfile-u supplied; writing entries without components")

    with output_path.open("w", encoding="utf-8") as f:
        # Compact output (~1.4 MB); swap separators if you want pretty-printing
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))

    print(f"Wrote {len(data)} kanji entries to {output_path}")


if __name__ == "__main__":
    main()
