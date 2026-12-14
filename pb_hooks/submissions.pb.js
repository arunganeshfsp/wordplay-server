/// <reference path="../pb_data/types.d.ts" />

// Every write through the web API passes here, so the page can't skip the approval step.
onRecordCreateRequest((e) => require(`${__hooks}/submissions.js`).handle(e, true), "submissions");
onRecordUpdateRequest((e) => require(`${__hooks}/submissions.js`).handle(e, false), "submissions");
