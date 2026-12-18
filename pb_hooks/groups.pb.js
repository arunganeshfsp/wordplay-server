/// <reference path="../pb_data/types.d.ts" />

onRecordCreateRequest((e) => require(`${__hooks}/groups.js`).handle(e, true), "groups");
onRecordUpdateRequest((e) => require(`${__hooks}/groups.js`).handle(e, false), "groups");

// Public: the app asks for its group by name. Only active groups answer.
routerAdd("GET", "/api/wordplay/groups/{name}", (e) => require(`${__hooks}/groups.js`).lookup(e));

// The name the next new group would get, shown as a hint on the word-entry page.
routerAdd("GET", "/api/wordplay/next-group-name", (e) => {
    const auth = e.auth;
    if (!auth || auth.collection().name !== "editors" || !auth.getBool("active") || auth.getString("role") !== "approver") {
        throw new ForbiddenError("Only an approver can do that.");
    }
    return e.json(200, { name: require(`${__hooks}/groups.js`).nextName(e.app) });
});
