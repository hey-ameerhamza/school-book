# SchoolBook
**A focused AI study workspace that turns PDFs and notes into resources you can actually use.**

SchoolBook is a student-built study assistant. Add a text-based PDF or paste notes, then use the resulting summaries, flashcards, questions, and material-aware chat to study.

## Features

- Extract text from PDFs and pasted material
- Generate smart notes, summaries, key points, important questions, and flashcards
- Ask follow-up questions about selected study material
- Practise multiple-choice and short-answer questions
- Track focus sessions with the timer
- Choose System, Light, or Dark appearance
- Store study materials and chat history in this browser
- Browse the FAQ, project team, and application gallery

## Technology

- HTML, CSS, and vanilla JavaScript
- Node.js 18 or newer (uses the built-in `fetch`)
- Google Gemini API

## Run locally

1. Install Node.js 18 or newer.
2. Clone this repository and open its directory.
3. Start SchoolBook:

   ```sh
   npm start
   ```

4. Open [http://localhost:3000](http://localhost:3000).

No package installation or server API key is required. To use AI features, add your own Gemini API key in **Settings**. The server model can optionally be changed through the `GEMINI_MODEL` process environment variable; its default is `gemini-3.5-flash-lite`. Set `PORT` to change the local port. `.env.example` documents optional process variables; the server does not load `.env` files.

## Deploy on Vercel

1. Push the project to GitHub.
2. Import the repository in Vercel and choose the project root.
3. Keep the repository root as the project root. `vercel.json` selects Vercel's **Other** preset, serves static files from the repository root, and leaves `/api/*` to the serverless function.
4. Add `GEMINI_MODEL` only if you want to override the default `gemini-3.5-flash-lite` model.
5. Deploy. Vercel provides HTTPS automatically. Do not add a Gemini API key to Vercel environment variables.

The [vercel.json](vercel.json) file adds security headers and `no-store` API caching. The [api/[...path].js](api/%5B...path%5D.js) serverless catch-all handles `/api/status`, chat, learning resources, key testing, and practice endpoints. Static pages and assets are deployed alongside it. Vercel has per-request serverless memory, so the included basic rate limit is suitable for demonstration and basic protection, not as a durable distributed abuse-control system.

## Gemini key and privacy

The key is tested and stored in the browser, not in a server environment file. By default, SchoolBook stores it in `sessionStorage` for the current browser session. You may explicitly choose **Remember on this device**, which uses browser `localStorage`; browser storage is not a secure secret vault.

For AI requests, the browser sends the key to the SchoolBook server in an HTTP request header. The server forwards it to Google's Gemini API in the `x-goog-api-key` header and does not save it, log it, or put it in a URL. AI usage counts against the quota and billing limits associated with that key. Use HTTPS when hosting publicly. Vercel terminates TLS and provides HTTPS; its deployment environment is recognized by the local server's production HTTPS check. When using another trusted TLS-terminating reverse proxy, set `TRUST_PROXY=1` only if that proxy overwrites `X-Forwarded-Proto`. Study materials and chat history are stored in the browser; content sent to Gemini is processed according to Google's terms and privacy policies. Clear the API key and study data separately from Settings.

## Study workflow

1. Add a PDF or paste study text from the dashboard.
2. Review generated resources in Smart Notes, Flashcards, or Important Questions.
3. Continue the conversation in AI Chat or choose Practice Questions to answer one at a time.
4. Use the focus timer for study sessions.

## Team

| Member | Role and contribution |
| --- | --- |
| M. Ameer Hamza | Founder, Team Lead & Developer — HTML, CSS, JavaScript development, project architecture, research, and coordination |
| Umar Ahmad Khan | Research & Documentation — editing, research, LaTeX documentation, and project storytelling |
| M. Waris Shah | Development & Documentation — HTML, CSS, research, and LaTeX documentation using Overleaf |

## Project structure

```text
school-book/
├── index.html                 Dashboard and study workspace
├── chat.html                  AI chat and practice view
├── notes.html                 Generated notes view
├── flashcards.html            Flashcards view
├── focus.html                 Focus timer view
├── important_notes.html       Important questions view
├── materials.html             Study library view
├── settings.html              Appearance, API key, and data settings
├── faq.html                   FAQ and search
├── team.html                  Team information
├── gallery.html               Screenshot gallery and lightbox
├── css/
│   ├── style.css              Workspace components and themes
│   └── public.css             Shared FAQ, team, and gallery layout
├── js/
│   ├── app.js                 Workspace behavior and study tools
│   ├── api.js                 Browser key storage and API requests
│   ├── theme.js               System, Light, and Dark theme handling
│   ├── view-loader.js         Loads study views into the dashboard
│   ├── faq.js                 FAQ search
│   └── gallery.js             Screenshot lightbox
├── icons/                     Local application icons
├── images/                    Local profile and gallery placeholders
├── server.js                  Static server and Gemini API bridge
├── .env.example               Optional server process-variable reference
└── package.json               Node.js scripts and runtime requirement
```

## Repository

Source code: [github.com/hey-ameerhamza/school-book](https://github.com/hey-ameerhamza/school-book)

The gallery currently uses local screenshot placeholders. Replace them with genuine screenshots before presenting the project.
