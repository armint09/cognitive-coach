# Cognitive Coach (v5)

Single-page React 18 + TypeScript app (English and Persian). Source of truth: `src/App.tsx`.
This is the v5 file unchanged, wrapped in a Vite project so it can be hosted as a normal website.

- Install: `npm ci`
- Dev: `npm run dev`
- Build: `npm run build` (runs strict `tsc` first), output in `dist/`
- Cloudflare Workers (Static Assets): configured via `wrangler.jsonc` (`assets.directory: "./dist"`), `.node-version` (`24`), build command `npm run build`, deploy command `npx wrangler deploy`
- Live URL: https://cognitive-coach.tsra.workers.dev

Rules: keep `export default function App`; keep the localStorage key `wais_clinical_trainer_v2` and its shape
`{settings, sessions, masteryQueue}`; no test hooks in shipped code. Progress is saved per browser
(localStorage), so a new web address starts empty. Use the app's own Download/Upload buttons to move progress.
