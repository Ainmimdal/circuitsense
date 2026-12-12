---
title: Elera Compile
emoji: 🔧
colorFrom: blue
colorTo: gray
sdk: docker
app_port: 8787
pinned: false
short_description: Compiles Arduino sketches for the Elera simulator
---

# Elera compile server

Turns an Arduino sketch into a `.hex` file for the Elera in-browser simulator.

- `POST /compile` with `{"sketch": "...", "board": "uno"}` returns `{"hex": "..."}` or `{"errors": "..."}`.
- `GET /health` returns `{"ok": true}`.
- Set `ALLOWED_ORIGINS` to the site's address (comma-separated for more than one).

The block at the top of this file is read by Hugging Face Spaces (Docker SDK, port 8787).
Hosting steps are in `docs/COMPILE_SERVER.md` in the main repository.
