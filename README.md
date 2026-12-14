# WordPlay server

The word backend for the WordPlay app: a [PocketBase](https://pocketbase.io) table that anyone can read, with a page where approved people add and edit words.

## Install or update

On an Ubuntu/Debian server with nginx and certbot:

```bash
git clone https://github.com/arunganeshfsp/wordplay-server.git
sudo bash wordplay-server/setup.sh words.example.com
```

To update, run `git pull` in the folder, then `setup.sh` again. Existing words and dashboard edits are kept.

## Word-entry page

`https://<domain>/editor/` lets people add, edit and hide words with their own login. Editors' changes wait until an approver accepts them; approvers' own changes go live at once. Nothing is ever deleted for good.

Manage logins on the server:

```bash
wordplay-admin add-editor "Name" name@example.com            # an editor
wordplay-admin add-editor "Name" name@example.com approver   # an approver
wordplay-admin disable-editor name@example.com
```

`add-editor` prints a new password once; run it again to replace a lost one.

## Dashboard

It isn't public. Open it through SSH, then visit `http://127.0.0.1:8090/_/`:

```bash
ssh -L 8090:127.0.0.1:8090 root@your-server
```

`words.json` is exported from the app project with `tools/export_words.py`.
