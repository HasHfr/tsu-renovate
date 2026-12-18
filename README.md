# TSU e-learning, renovated

A Violentmonkey userscript that replaces the dashboard of [e-learning.tsu.ge](https://e-learning.tsu.ge) (Moodle 4.5) with a clean, dark, customizable one. It works in Firefox on desktop and Android, in Georgian, English, French and Russian.

## Install

1. Install [Violentmonkey](https://violentmonkey.github.io/).
2. Open `tsu-renovate.user.js` in Violentmonkey and install it.
3. Open e-learning.tsu.ge.

To see Moodle's original page, add `?classic=1` to any address.

## When something breaks

Open **Settings → Self-check**. It tests every part of the dashboard against the live site and says which parts work. **Copy report** gives a text summary without names or messages.

## Developing

Pages saved from the site go in `pages/`. That folder is never committed, because saved pages contain your name and session keys. After saving pages, log out and back in.

Run the local test server:

```bash
python3 -I dev/harness/server.py pages tsu-renovate.user.js
```

Then open http://127.0.0.1:8765/my/. The server injects the script into the saved pages and answers Moodle's background requests with sample data. Other useful addresses are listed at the top of `dev/harness/server.py`.

Check the script for syntax errors before committing:

```bash
node --check tsu-renovate.user.js
```
