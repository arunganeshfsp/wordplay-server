/// <reference path="../pb_data/types.d.ts" />

// People who enter words through /editor/, and the changes they propose.
// Proposals live in their own table: "words" only changes when an approver accepts one.
migrate((app) => {
    const editors = new Collection({
        type: "auth",
        name: "editors",
        // Accounts are managed only with add-editor, disable-editor or the dashboard.
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        authRule: "active = true",
        fields: [
            { name: "name", type: "text", required: true, max: 80 },
            { name: "role", type: "select", required: true, maxSelect: 1, values: ["editor", "approver"] },
            { name: "active", type: "bool" },
            { name: "created", type: "autodate", onCreate: true },
            { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        passwordAuth: { enabled: true, identityFields: ["email"] },
        authAlert: { enabled: false },
        authToken: { duration: 12 * 60 * 60 },
    });
    app.save(editors);

    const editor = '@request.auth.collectionName = "editors" && @request.auth.active = true';
    app.save(new Collection({
        type: "base",
        name: "submissions",
        listRule: editor,
        viewRule: editor,
        createRule: editor,
        // Who may change what is narrowed further in pb_hooks/submissions.pb.js.
        updateRule: `${editor} && status = "pending" && (submittedBy = @request.auth.id || @request.auth.role = "approver")`,
        deleteRule: null,
        fields: [
            // The word being changed; empty for a new one.
            { name: "target", type: "text", max: 64 },
            { name: "word", type: "text", required: true, presentable: true, max: 128 },
            { name: "meaning", type: "text", required: true, max: 512 },
            { name: "category", type: "text", required: true, max: 64 },
            { name: "example", type: "text", required: true, max: 512, pattern: "^[^_]*____[^_]*$" },
            { name: "answer", type: "text", max: 128 },
            { name: "informal", type: "bool" },
            // Asks for the word to be hidden from learners.
            { name: "deleted", type: "bool" },
            { name: "status", type: "select", required: true, maxSelect: 1, values: ["pending", "approved", "rejected"] },
            // Names are copied so the history still reads well after an account is removed.
            { name: "submittedBy", type: "text", max: 32 },
            { name: "submittedByName", type: "text", max: 80 },
            { name: "reviewedBy", type: "text", max: 32 },
            { name: "reviewedByName", type: "text", max: 80 },
            { name: "created", type: "autodate", onCreate: true },
            { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        indexes: ["CREATE INDEX idx_submissions_status ON submissions (status, created)"],
    }));
}, (app) => {
    app.delete(app.findCollectionByNameOrId("submissions"));
    app.delete(app.findCollectionByNameOrId("editors"));
});
