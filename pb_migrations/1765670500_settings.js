/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
    const settings = app.settings();
    settings.meta.appName = "WordPlay";
    // nginx passes the caller's address in this header; without it every caller looks like localhost.
    settings.trustedProxy.headers = ["X-Real-IP"];
    // A nightly copy, kept for a week. It is on the same disk, so it doesn't replace server backups.
    settings.backups.cron = "30 20 * * *";
    settings.backups.cronMaxKeep = 7;
    app.save(settings);
});
