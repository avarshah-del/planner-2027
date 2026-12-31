# planner-2027

2027 digital planner. The site is static and is served from the repository root on GitHub Pages.

Planner notes stay in the browser unless device sync is set up. The optional Cloudflare Worker lives in `worker/` and is not deployed from this repository. When sync is set up, Ava's assistants can add inbox items, including priorities and tasks, and read a compact summary; see `worker/BOTS.md`. The Fitness page also has a coach that can suggest plan changes.
