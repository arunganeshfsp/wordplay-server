/// <reference path="../pb_data/types.d.ts" />

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const PREFIX = "clts";
// The first groups were named with the letters swapped. Both spellings mean the same group.
const OLD_PREFIX = "ctls";
// Group names follow the calendar in India, where the learners are.
const IST_MINUTES = 330;

// The same name with the other spelling of the prefix, or the name itself if it has neither.
const otherSpelling = (name) => {
    if (name.startsWith(`${PREFIX}_`)) return OLD_PREFIX + name.slice(PREFIX.length);
    if (name.startsWith(`${OLD_PREFIX}_`)) return PREFIX + name.slice(OLD_PREFIX.length);
    return name;
};

// The group with this name in either spelling, or null. A failing database is an error, not "no group".
const find = (app, name) => {
    const matches = app.findRecordsByFilter("groups", "name = {:name} || name = {:other}", "", 0, 0, {
        name: name,
        other: otherSpelling(name),
    });
    return matches.find((group) => group.getString("name") === name) || matches[0] || null;
};

// clts_MMYYYY_N, with N starting again at 1 each month. Groups in the old spelling count too.
const nextName = (app) => {
    const now = new Date(Date.now() + IST_MINUTES * 60000);
    const month = `${String(now.getUTCMonth() + 1).padStart(2, "0")}${now.getUTCFullYear()}`;
    const stem = `${PREFIX}_${month}_`;
    let highest = 0;
    [stem, otherSpelling(stem)].forEach((start) => {
        // "_" is a wildcard in this filter, so the exact match is checked below.
        app.findRecordsByFilter("groups", "name ~ {:start}", "", 0, 0, { start: start }).forEach((group) => {
            const name = group.getString("name");
            const number = name.startsWith(start) ? Number(name.slice(start.length)) : NaN;
            if (Number.isInteger(number) && number > highest) highest = number;
        });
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
            const taken = find(e.app, record.getString("name"));
            if (taken) throw new BadRequestError(`There is already a group called ${taken.getString("name")}.`);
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
        const group = find(e.app, name);
        if (!group || !group.getBool("active")) throw new NotFoundError("There is no group with that name.");
        return e.json(200, { name: group.getString("name"), categories: categories(group) });
    },
};
