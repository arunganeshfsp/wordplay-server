/// <reference path="../pb_data/types.d.ts" />

// Groups of learners. Each group sees only the categories switched on for it.
// Approvers manage them on the word-entry page; the app looks one up by name through /api/wordplay/groups/.
migrate((app) => {
    const approver = '@request.auth.collectionName = "editors" && @request.auth.active = true && @request.auth.role = "approver"';
    app.save(new Collection({
        type: "base",
        name: "groups",
        listRule: approver,
        viewRule: approver,
        createRule: approver,
        updateRule: approver,
        // Switch a group off instead: learners' apps keep its name.
        deleteRule: null,
        fields: [
            // Lower case, e.g. "ctls_122026_1". Filled in when left empty; see pb_hooks/groups.js.
            { name: "name", type: "text", presentable: true, max: 40 },
            // Category names, e.g. ["Body", "Weather"].
            { name: "categories", type: "json", maxSize: 20000 },
            // Off: learners can't join, and apps that already joined are asked for a new group.
            { name: "active", type: "bool" },
            { name: "created", type: "autodate", onCreate: true },
            { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        indexes: ["CREATE UNIQUE INDEX idx_groups_name ON groups (name)"],
    }));
}, (app) => {
    app.delete(app.findCollectionByNameOrId("groups"));
});
