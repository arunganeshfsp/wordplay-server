/// <reference path="../pb_data/types.d.ts" />

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const PREFIX = "ctls";
// Group names follow the calendar in India, where the learners are.
const IST_MINUTES = 330;

// ctls_MMYYYY_N, with N starting again at 1 each month.
const nextName = (app) => {
    const now = new Date(Date.now() + IST_MINUTES * 60000);
    const month = `${String(now.getUTCMonth() + 1).padStart(2, "0")}${now.getUTCFullYear()}`;
    const stem = `${PREFIX}_${month}_`;
    let highest = 0;
    // "_" is a wildcard in this filter, so the exact match is checked below.
    app.findRecordsByFilter("groups", "name ~ {:stem}", "", 0, 0, { stem: stem }).forEach((group) => {
        const name = group.getString("name");
        const number = name.startsWith(stem) ? Number(name.slice(stem.length)) : NaN;
        if (Number.isInteger(number) && number > highest) highest = number;
    });
    return `${stem}${highest + 1}`;
};

const categories = (record) => {
    const list = JSON.parse(record.getString("categories") || "null") || [];
    if (!Array.isArray(list)) throw new BadRequestError("The categories couldn't be read.");
    const names = [];
    list.forEach((item) => {
        const name = typeof item === "string" ? item.trim() : "";
        if (!name || name.length > 64) throw new BadRequestError("A category name is empty or too long.");
        if (!names.includes(name)) names.push(name);
    });
    return names;
};

module.exports = {
    nextName: nextName,

    handle(e, isNew) {
        const record = e.record;
        if (isNew) {
            const asked = record.getString("name").trim().toLowerCase();
            record.set("name", asked || nextName(e.app));
            if (!NAME.test(record.getString("name"))) {
                throw new BadRequestError("Use 1 to 40 lower-case letters, numbers, _ or -, starting with a letter or number.");
            }
            const taken = e.app.findRecordsByFilter("groups", "name = {:name}", "", 1, 0, { name: record.getString("name") });
            if (taken.length) throw new BadRequestError(`There is already a group called ${record.getString("name")}.`);
        } else {
            // Learners have typed the name into their apps, so it never changes.
            record.set("name", record.original().getString("name"));
        }
        record.set("categories", categories(record));
        return e.next();
    },

    // What a learner's app may know about a group: nothing about who made it or when.
    lookup(e) {
        const name = String(e.request.pathValue("name") || "").trim().toLowerCase();
        let group = null;
        try {
            group = e.app.findFirstRecordByFilter("groups", "name = {:name} && active = true", { name: name });
        } catch (_) { /* no such group, or switched off */ }
        if (!group) throw new NotFoundError("There is no group with that name.");
        return e.json(200, { name: group.getString("name"), categories: categories(group) });
    },
};
