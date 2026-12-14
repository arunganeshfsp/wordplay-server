/// <reference path="../pb_data/types.d.ts" />

// pocketbase import-words words.json [overwrite]
//
// Adds words the table doesn't have yet. With "overwrite" it also replaces existing ones, including
// edits made in the dashboard. It runs on the server itself, so it needs no password.
$app.rootCmd.addCommand(new Command({
    use: "import-words",
    short: "Adds words from a JSON file made by tools/export_words.py",
    run: (cmd, args) => {
        const fail = (message) => { console.error(message); $os.exit(1); };
        if (args.length < 1) return fail("Usage: import-words words.json [overwrite]");
        const overwrite = args[1] === "overwrite";
        const words = JSON.parse(toString($os.readFile(args[0])));
        let added = 0, replaced = 0, kept = 0, current = "";
        try {
            // All or nothing: one bad word leaves the table as it was.
            $app.runInTransaction((app) => {
                const collection = app.findCollectionByNameOrId("words");
                words.forEach((word) => {
                    current = word.id;
                    let record = null;
                    try { record = app.findRecordById("words", word.id); } catch (_) { /* not there yet */ }
                    if (record && !overwrite) { kept++; return; }
                    if (record) { replaced++; } else { record = new Record(collection); record.set("id", word.id); added++; }
                    ["word", "meaning", "category", "example", "answer", "informal", "position"]
                        .forEach((field) => record.set(field, word[field]));
                    app.save(record);
                });
            });
        } catch (e) {
            return fail(`Nothing was imported. Problem with "${current}": ${e}`);
        }
        console.log(`Added ${added}, replaced ${replaced}, left ${kept} as they were.`);
    },
}));
