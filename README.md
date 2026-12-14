# WordPlay server

The word backend for the WordPlay app: a [PocketBase](https://pocketbase.io) table that anyone can read and only the admin can change.

## Install or update

On an Ubuntu/Debian server with nginx and certbot:

```bash
git clone https://github.com/arunganeshfsp/wordplay-server.git
sudo bash wordplay-server/setup.sh words.example.com
```

To update, run `git pull` in the folder, then `setup.sh` again. Existing words and dashboard edits are kept.

## Dashboard

It isn't public. Open it through SSH, then visit `http://127.0.0.1:8090/_/`:

```bash
ssh -L 8090:127.0.0.1:8090 root@your-server
```

`words.json` is exported from the app project with `tools/export_words.py`.
