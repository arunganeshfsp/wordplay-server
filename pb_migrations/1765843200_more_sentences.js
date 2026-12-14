/// <reference path="../pb_data/types.d.ts" />

// Extra questions for a word, beside "example" and "answer": [{"example": "They ____ up.", "answer": ""}].
// They are kept apart from "example" so apps that only know the first sentence keep working.
migrate((app) => {
    for (const name of ["words", "submissions"]) {
        const collection = app.findCollectionByNameOrId(name);
        collection.fields.add(new JSONField({ name: "moreSentences", maxSize: 20000 }));
        app.save(collection);
    }
}, (app) => {
    for (const name of ["words", "submissions"]) {
        const collection = app.findCollectionByNameOrId(name);
        collection.fields.removeByName("moreSentences");
        app.save(collection);
    }
});
