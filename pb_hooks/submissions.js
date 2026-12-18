/// <reference path="../pb_data/types.d.ts" />

const TEXT = ["word", "meaning", "category", "example", "answer"];

const MAX_MORE = 9;

// Extra sentences arrive as free-form JSON, so rebuild them from the two fields the app knows.
const moreSentences = (record) => {
    const list = JSON.parse(record.getString("moreSentences") || "null") || [];
    if (!Array.isArray(list)) throw new BadRequestError("The extra sentences couldn't be read.");
    if (list.length > MAX_MORE) throw new BadRequestError(`A word can have at most ${MAX_MORE + 1} sentences.`);
    const seen = [record.getString("example").toLowerCase()];
    return list.map((item) => {
        const text = (value) => typeof value === "string" ? value.trim() : "";
        const example = text(item && item.example), answer = text(item && item.answer);
        if (!/^[^_]*____[^_]*$/.test(example)) throw new BadRequestError("Every sentence needs exactly one blank, written as ____.");
        if (example.length > 512 || answer.length > 128) throw new BadRequestError("One of the extra sentences or its answer is too long.");
        if (seen.includes(example.toLowerCase())) throw new BadRequestError(`This sentence is there twice: ${example}`);
        seen.push(example.toLowerCase());
        return { example: example, answer: answer };
    });
};

const isApprover = (auth) => auth.getString("role") === "approver";

const find = (app, collection, filter, params) => {
    try { return app.findFirstRecordByFilter(collection, filter, params); } catch (_) { return null; }
};

// Two entries for one word would make a confusing game, so catch them before they reach review.
const check = (app, record) => {
    const params = { word: record.getString("word"), target: record.getString("target"), id: record.id };
    if (params.target && !find(app, "words", "id = {:target}", params)) {
        throw new BadRequestError("That word no longer exists.");
    }
    // ":lower" compares without regard to capitals.
    if (!record.getBool("deleted") && find(app, "words", "word:lower = {:word}", { word: params.word.toLowerCase() })) {
        const same = find(app, "words", "word:lower = {:word} && id != {:target}", {
            word: params.word.toLowerCase(), target: params.target,
        });
        if (same) throw new BadRequestError(`"${same.getString("word")}" is already in the list${same.getBool("deleted") ? " (hidden)" : ""}.`);
    }
    const waiting = params.target
        ? find(app, "submissions", "status = 'pending' && target = {:target} && id != {:id}", params)
        : find(app, "submissions", "status = 'pending' && word:lower = {:word} && id != {:id}", {
            word: params.word.toLowerCase(), id: params.id,
        });
    if (waiting) throw new BadRequestError(`A change to "${waiting.getString("word")}" is already waiting for approval.`);
};

const newId = (app, word) => {
    const base = word.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56) || "word";
    let id = base;
    for (let n = 2; find(app, "words", "id = {:id}", { id: id }); n++) id = `${base}-${n}`;
    return id;
};

const publish = (app, submission) => {
    const target = submission.getString("target");
    let word;
    if (target) {
        word = app.findRecordById("words", target);
    } else {
        word = new Record(app.findCollectionByNameOrId("words"));
        word.set("id", newId(app, submission.getString("word")));
        submission.set("target", word.id);
    }
    TEXT.concat(["moreSentences", "informal", "deleted"]).forEach((field) => word.set(field, submission.get(field)));
    app.save(word);
};

// Runs inside a transaction: the word and the submission change together or not at all.
const prepare = (app, record, auth, isNew) => {
    TEXT.forEach((field) => record.set(field, record.getString(field).trim()));
    // Groups list categories by exact name, so "weather" joins an existing "Weather".
    const category = find(app, "words", "category:lower = {:category}", { category: record.getString("category").toLowerCase() });
    if (category) record.set("category", category.getString("category"));
    record.set("moreSentences", moreSentences(record));
    const asked = record.getString("status");
    if (isNew) {
        record.set("submittedBy", auth.id);
        record.set("submittedByName", auth.getString("name"));
    } else {
        ["target", "submittedBy", "submittedByName"].forEach((field) => record.set(field, record.original().get(field)));
    }
    record.set("reviewedBy", "");
    record.set("reviewedByName", "");
    record.set("status", "pending");

    const decided = asked === "approved" || asked === "rejected";
    if (decided && !isApprover(auth)) throw new ForbiddenError("Only an approver can do that.");
    if (asked !== "rejected") check(app, record);
    if (!decided) return;
    record.set("status", asked);
    record.set("reviewedBy", auth.id);
    record.set("reviewedByName", auth.getString("name"));
    // Check the submission first, so a bad field is reported by its own name.
    app.validate(record);
    if (asked === "approved") publish(app, record);
};

module.exports = {
    handle(e, isNew) {
        if (e.hasSuperuserAuth()) return e.next();
        const app = e.app;
        try {
            app.runInTransaction((tx) => {
                e.app = tx;
                // Read again inside the transaction: someone may have decided it a moment ago.
                if (!isNew && tx.findRecordById("submissions", e.record.id).getString("status") !== "pending") {
                    throw new BadRequestError("This change has already been decided.");
                }
                prepare(tx, e.record, e.auth, isNew);
                e.next();
            });
        } finally {
            e.app = app;
        }
    },
};
