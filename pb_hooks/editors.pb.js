/// <reference path="../pb_data/types.d.ts" />

// wordplay-admin add-editor "Asha" asha@example.com [approver]
// Creates a login for /editor/, or gives an existing one a new password, and prints the password once.
$app.rootCmd.addCommand(new Command({
    use: "add-editor",
    short: 'Creates a word-entry login: add-editor "Name" email [approver]',
    run: (cmd, args) => {
        const [name, email, role] = [args[0], args[1], args[2] || "editor"];
        if (!name || !email || !["editor", "approver"].includes(role)) {
            console.error('Usage: add-editor "Name" email [approver]');
            return $os.exit(1);
        }
        const password = $security.randomString(16);
        let record;
        try {
            record = $app.findAuthRecordByEmail("editors", email);
        } catch (_) {
            record = new Record($app.findCollectionByNameOrId("editors"));
            record.setEmail(email);
        }
        record.set("name", name);
        record.set("role", role);
        record.set("active", true);
        record.setPassword(password);
        try {
            $app.save(record);
        } catch (e) {
            console.error(`Not saved: ${e}`);
            return $os.exit(1);
        }
        console.log(`Login for ${name} (${role})\n  Email:    ${email}\n  Password: ${password}\nThe password isn't shown again. Run this again to replace it.`);
    },
}));

// wordplay-admin disable-editor asha@example.com
$app.rootCmd.addCommand(new Command({
    use: "disable-editor",
    short: "Switches a word-entry login off at once: disable-editor email",
    run: (cmd, args) => {
        try {
            const record = $app.findAuthRecordByEmail("editors", args[0] || "");
            record.set("active", false);
            record.refreshTokenKey();
            $app.save(record);
            console.log(`${args[0]} can no longer sign in.`);
        } catch (e) {
            console.error(`No login was changed: ${e}`);
            $os.exit(1);
        }
    },
}));
