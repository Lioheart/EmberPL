"""Export English Babele translation sources from an installed Ember package."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re
import shutil
from tempfile import NamedTemporaryFile, TemporaryDirectory

import plyvel


PACK_COLLECTIONS = {
    "ActiveEffect": "effects",
    "Adventure": "adventures",
    "Item": "items",
}
ROLL_BONUS_LABEL = re.compile(r"system\.rollBonuses\.[^.]+\.[^.]+\.label")
PAGE_FIELDS = {
    "text": "text.content",
    "caption": "image.caption",
    "overview": "system.overview",
    "exposition": "system.exposition",
    "summary": "system.summary",
    "developmentSecrets": "system.development.secrets",
    "contentOverview": "system.content.overview",
    "contentGamemaster": "system.content.gamemaster",
    "subtitle": "system.subtitle",
    "height": "system.height",
    "lifespan": "system.lifespan",
    "origin": "system.origin",
}
ACTOR_DETAILS = ("ancestry", "background", "archetype", "taxonomy")


def converter(path, name, **parameters):
    return {"path": path, "converter": name, **parameters}


def documents(path, document_type, mapping):
    return converter(path, "document", documentType=document_type, cardinality="many", mapping=mapping)


EFFECT_MAPPING = {
    "adjective": "system.adjective",
    "actions": converter("system.actions", "emberActions"),
    "changes": converter("system.changes", "emberEffectLabels"),
}
ITEM_MAPPING = {
    "description": converter("system.description", "emberDescription"),
    "actions": converter("system.actions", "emberActions"),
    "effects": documents("effects", "ActiveEffect", EFFECT_MAPPING),
}
ACTOR_MAPPING = {
    "tokenName": "prototypeToken.name",
    "items": documents("items", "Item", ITEM_MAPPING),
    "effects": documents("effects", "ActiveEffect", EFFECT_MAPPING),
    "actions": converter("system.actions", "emberActions"),
    "biography": converter(
        "system.details.biography", "structured", cardinality="one",
        mapping={field: field for field in ("public", "private", "appearance")},
    ),
    **{
        field: converter(f"system.details.{field}", "emberActorDetail")
        for field in ACTOR_DETAILS
    },
}
BEHAVIOR_MAPPING = {
    "text": "system.text",
    "message": "system.message",
    "description": "system.description",
    "revealedDialog": "system.dialog.revealed",
    "unrevealedDialog": "system.dialog.unrevealed",
    "effects": documents("system.effects", "ActiveEffect", EFFECT_MAPPING),
}
ADVENTURE_MAPPING = {
    "actors": documents("actors", "Actor", ACTOR_MAPPING),
    "items": documents("items", "Item", ITEM_MAPPING),
    "journals": documents("journal", "JournalEntry", {
        "pages": documents("pages", "JournalEntryPage", {
            **PAGE_FIELDS,
            "encounterTokenNames": converter("system.encounter.tokens", "emberEncounterTokens"),
            "outcomes": converter(
                "system.outcomes", "structured", cardinality="many", key="id",
                mapping={"label": "label", "summary": "summary"},
            ),
        }),
    }),
    "scenes": documents("scenes", "Scene", {
        "levels": documents("levels", "Level", {"name": "name"}),
        "regions": documents("regions", "Region", {
            "behaviors": documents("behaviors", "RegionBehavior", BEHAVIOR_MAPPING),
        }),
    }),
}
PACK_EXPORTS = {
    "crucible-adversary": "Item",
    "crucible-affixes": "ActiveEffect",
    "crucible-adventure": "Adventure",
    "crucible-character": "Item",
    "crucible-effects": "ActiveEffect",
    "crucible-items": "Item",
}


def text_at(document, path):
    for part in path.split("."):
        if not isinstance(document, dict):
            return None
        document = document.get(part)
    if isinstance(document, str) and document.strip():
        return document


def text_fields(document, fields):
    return {
        key: value
        for key, path in fields.items()
        if (value := text_at(document, path)) is not None
    }


def texts(document, *fields):
    return text_fields(document, {key: key for key in fields})


def labels(records, field="name"):
    return {label: label for record in records if (label := text_at(record, field)) is not None}


def named(records, extract):
    names = Counter(record.get("name") for record in records)
    entries = {}
    for record in records:
        name = record.get("name")
        # Babele resolves both _id and name. Using each _id avoids losing texts
        # when several documents in one collection use the same display name.
        key = name if name and names[name] == 1 else record["_id"]
        if key in entries:
            raise ValueError(f"Powtórzony klucz dokumentu Babele: {key}")
        entries[key] = extract(record)
    return dict(sorted(entries.items()))


def add(entry, key, value):
    if value:
        entry[key] = value


def export_change_labels(changes):
    return {
        change["key"]: label
        for change in changes
        if ROLL_BONUS_LABEL.fullmatch(change.get("key", ""))
        and (label := text_at(change, "value")) is not None
    }


def export_action(action):
    entry = texts(action, "name", "description", "condition")
    effects = []
    for effect in action.get("effects", []):
        effect_entry = texts(effect, "name")
        add(effect_entry, "changes", export_change_labels(effect.get("system", {}).get("changes", [])))
        effects.append(effect_entry)
    if any(effects):
        entry["effects"] = effects
    if behavior := action.get("regionBehavior"):
        behavior_entry = texts(behavior, "name")
        nested_action = behavior.get("system", {}).get("action")
        if nested_action and (nested_entry := export_action(nested_action)):
            behavior_entry["system"] = {"action": nested_entry}
        add(entry, "regionBehavior", behavior_entry)
    return entry


def export_actions(system):
    result = {}
    for action in system.get("actions", []):
        if not (action_id := action.get("id")):
            continue
        if action_id in result:
            raise ValueError(f"Powtórzone ID akcji: {action_id}")
        add(result, action_id, export_action(action))
    return result


def export_effect(effect):
    entry = text_fields(effect, {
        "name": "name", "description": "description", "adjective": "system.adjective",
    })
    system = effect.get("system", {})
    add(entry, "actions", export_actions(system))
    add(entry, "changes", export_change_labels(system.get("changes", [])))
    return entry


def add_description(entry, system):
    description = system.get("description")
    if isinstance(description, dict):
        add(entry, "description", texts(description, "public", "private"))
    elif isinstance(description, str) and description.strip():
        entry["description"] = description


def export_item(item):
    entry = texts(item, "name")
    system = item.get("system", {})
    add_description(entry, system)
    add(entry, "actions", export_actions(system))
    add(entry, "effects", named(item.get("effects", []), export_effect))
    return entry


def export_actor(actor):
    entry = text_fields(actor, {"name": "name", "tokenName": "prototypeToken.name"})
    system = actor.get("system", {})
    details = system.get("details", {})
    add(entry, "biography", texts(details.get("biography", {}), "public", "private", "appearance"))
    add(entry, "items", named(actor.get("items", []), export_item))
    add(entry, "effects", named(actor.get("effects", []), export_effect))
    add(entry, "actions", export_actions(system))
    for field in ACTOR_DETAILS:
        if isinstance(detail := details.get(field), dict):
            add(entry, field, export_item(detail))
    return entry


def export_page(page):
    entry = text_fields(page, {"name": "name", **PAGE_FIELDS})
    system = page.get("system", {})
    encounter = system.get("encounter") or {}
    spawns = [spawn for group in encounter.get("tokens", []) for spawn in group.get("actors", [])]
    add(entry, "encounterTokenNames", labels(spawns, "tokenData.name"))
    add(entry, "outcomes", {
        outcome["id"]: texts(outcome, "label", "summary")
        for outcome in system.get("outcomes", [])
        if texts(outcome, "label", "summary")
    })
    return entry


def export_journal(journal):
    entry = texts(journal, "name")
    add(entry, "categories", labels(journal.get("categories", [])))
    add(entry, "pages", named(journal.get("pages", []), export_page))
    return entry


def export_behavior(behavior):
    entry = text_fields(behavior, {
        "name": "name",
        **{key: path for key, path in BEHAVIOR_MAPPING.items() if isinstance(path, str)},
    })
    add(entry, "effects", named(behavior.get("system", {}).get("effects", []), export_effect))
    return entry


def export_region(region):
    entry = texts(region, "name")
    add(entry, "behaviors", named(region.get("behaviors", []), export_behavior))
    return entry


def export_scene(scene):
    entry = texts(scene, "name")
    add(entry, "notes", labels(scene.get("notes", []), "text"))
    add(entry, "drawings", labels(scene.get("drawings", []), "text"))
    add(entry, "levels", named(scene.get("levels", []), lambda level: texts(level, "name")))
    add(entry, "regions", named(scene.get("regions", []), export_region))
    return entry


def export_table(table):
    entry = texts(table, "name", "description")
    add(entry, "results", {
        result["_id"]: translation
        for result in table.get("results", [])
        if (translation := texts(result, "name", "description"))
    })
    return entry


def export_playlist(playlist):
    entry = texts(playlist, "name", "description")
    add(entry, "sounds", named(playlist.get("sounds", []), lambda sound: texts(sound, "name", "description")))
    return entry


def export_adventure(adventure):
    entry = texts(adventure, "name", "caption", "description")
    add(entry, "folders", labels(adventure.get("folders", [])))
    for key, path, extract in (
        ("journals", "journal", export_journal),
        ("scenes", "scenes", export_scene),
        ("macros", "macros", lambda macro: texts(macro, "name")),
        ("tables", "tables", export_table),
        ("items", "items", export_item),
        ("playlists", "playlists", export_playlist),
        ("actors", "actors", export_actor),
    ):
        add(entry, key, named(adventure.get(path, []), extract))
    return entry


EXPORTERS = {
    "ActiveEffect": (export_effect, EFFECT_MAPPING),
    "Adventure": (export_adventure, ADVENTURE_MAPPING),
    "Item": (export_item, ITEM_MAPPING),
}


def read_pack(pack_dir, document_type):
    collection = PACK_COLLECTIONS[document_type]
    with TemporaryDirectory(prefix="ember-leveldb-") as temp:
        snapshot = Path(temp) / pack_dir.name
        shutil.copytree(pack_dir, snapshot, ignore=shutil.ignore_patterns("LOCK"))
        with plyvel.DB(str(snapshot), create_if_missing=False) as db:
            records = [json.loads(value) for value in db.iterator(
                prefix=f"!{collection}!".encode(), include_key=False,
            )]
            folders = [json.loads(value) for value in db.iterator(
                prefix=b"!folders!", include_key=False,
            )]
            if document_type == "Item":
                for item in records:
                    restored = []
                    for effect in item.get("effects", []):
                        if isinstance(effect, dict):
                            restored.append(effect)
                            continue
                        key = f"!items.effects!{item['_id']}.{effect}".encode()
                        data = db.get(key)
                        if data is None:
                            raise ValueError(f"Brak efektu {key.decode()} w {pack_dir}")
                        restored.append(json.loads(data))
                    item["effects"] = restored
    return records, folders


def write_json(path, data):
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as temp:
        temporary_path = Path(temp.name)
    try:
        with temporary_path.open("w", encoding="utf-8") as stream:
            json.dump(data, stream, ensure_ascii=False, indent=4)
            stream.write("\n")
        temporary_path.replace(path)
    finally:
        temporary_path.unlink(missing_ok=True)


def export_package(source, output):
    if not (source / "module.json").is_file():
        matches = [path.parent for path in source.rglob("module.json") if (path.parent / "packs").is_dir()]
        if len(matches) != 1:
            raise ValueError(f"Wskaż katalog pakietu Ember zawierający module.json i packs: {source}")
        source = matches[0]
    manifest = json.loads((source / "module.json").read_text(encoding="utf-8"))
    if manifest.get("id") != "ember":
        raise ValueError(f"Pakiet źródłowy nie jest modułem Ember: {source}")
    if (output.resolve() == source.resolve() or output.resolve().is_relative_to(source.resolve())
            or (output / "pl.json").exists()):
        raise ValueError("Wskaż osobny katalog wynikowy dla angielskiego eksportu.")

    packs = {pack["name"]: pack for pack in manifest["packs"] if pack.get("system") == "crucible"}
    missing = PACK_EXPORTS.keys() - packs.keys()
    if missing:
        raise ValueError(f"Brak kompendiów Ember dla Crucible: {', '.join(sorted(missing))}")
    data = {}
    for pack_name, document_type in PACK_EXPORTS.items():
        pack = packs[pack_name]
        if pack["type"] != document_type:
            raise ValueError(f"Nieoczekiwany typ dokumentu w {pack_name}: {pack['type']}")
        extract, mapping = EXPORTERS[document_type]
        records, folders = read_pack(source / pack["path"], document_type)
        export = {"label": pack["label"], "entries": named(records, extract), "mapping": mapping}
        add(export, "folders", labels(folders))
        data[pack_name] = export

    lang = (source / "lang/en.json").read_bytes()
    compendium = output / "compendium"
    compendium.mkdir(parents=True, exist_ok=True)
    for name, export in data.items():
        write_json(compendium / f"ember.{name}.json", export)
    (output / "en.json").write_bytes(lang)
    print(f"Ember {manifest['version']}. Wyeksportowano {len(data)} kompendiów do {output}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="?", default=Path("ember"), help="katalog pakietu Ember")
    parser.add_argument("--output", type=Path, default=Path("results"), help="katalog wynikowy")
    args = parser.parse_args()
    try:
        export_package(args.source, args.output)
    except (ValueError, OSError, plyvel.Error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
