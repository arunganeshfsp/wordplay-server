/// <reference path="../pb_data/types.d.ts" />

// The public vocabulary. Anyone may read it; only the dashboard and import-words can change it.
migrate((app) => {
    const words = new Collection({
        type: "base",
        name: "words",
        listRule: "",
        viewRule: "",
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
            // Readable ids such as "lanky", matching the words bundled in the app.
            {
                name: "id", type: "text", system: true, primaryKey: true, required: true,
                min: 1, max: 64, pattern: "^[a-z0-9_-]+$", autogeneratePattern: "[a-z0-9]{15}",
            },
            { name: "word", type: "text", required: true, presentable: true, max: 128 },
            { name: "meaning", type: "text", required: true, max: 512 },
            { name: "category", type: "text", required: true, max: 64 },
            // Exactly one blank, written as four underscores.
            { name: "example", type: "text", required: true, max: 512, pattern: "^[^_]*____[^_]*$" },
            // What fills the blank when it isn't simply the word, e.g. "nagging" for Nag.
            { name: "answer", type: "text", max: 128 },
            { name: "informal", type: "bool" },
            // List order, starting at 1. Empty (0) puts the word at the end.
            { name: "position", type: "number", onlyInt: true, min: 0 },
            // Set this instead of deleting a row: installed apps can't see that a row is gone.
            { name: "deleted", type: "bool" },
            { name: "created", type: "autodate", onCreate: true },
            { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        indexes: ["CREATE INDEX idx_words_updated ON words (updated, id)"],
    });
    app.save(words);
}, (app) => {
    app.delete(app.findCollectionByNameOrId("words"));
});
