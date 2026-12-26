# Inspectra

**The verdict on your website, in seconds.**

Inspectra is a website audit tool built by **Zain Ali Zafar**. Enter any website
address and Inspectra checks it live, then returns an overall score with
Speed, Mobile, SEO and Design & Trust category scores, a plain-English verdict,
prioritised fixes, and every individual check with how to fix it.

> Honesty note: the Speed score is measured from server response time, page
> weight and asset counts. It is **not** a Google Lighthouse score.

## Features

- **Public audit panel** — paste a URL (bare domains like `yourwebsite.com` work),
  get scores, grade, verdict, priority fixes and a full check list.
- **Copy / download report** as plain text.
- **Private history** — "Your Recent Audits" belongs to each visitor's own
  browser. A new visitor sees an empty history and can never see another
  visitor's reports. Score changes compare only against your own previous
  audit of the same site.
- **Lead form** — visitors can leave their name and email to request fixes.
- **Secret admin panel** — no visible admin button or link anywhere on the
  public page. The owner controls the tool name, tagline, announcement banner,
  scoring weights and category toggles, and can see/delete all audits and leads.
  Saved changes appear on the public panel immediately.
- **Safe fetching** — only http/https, private/localhost addresses are blocked
  (SSRF protection), redirects are re-validated, and responses are capped by
  time and size.
- **Premium light design** — warm ivory background, deep teal-emerald primary,
  amber-gold accents, serif display headings, responsive on phone and desktop.

## Tech stack

- **Node.js + Express** server (one dependency, no native modules)
- **Vanilla HTML/CSS/JS** frontend served by Express
- **JSON-file storage** in `data/` (runtime files are gitignored)
- **Node built-in crypto** — scrypt password hashing, HMAC-signed session tokens

## Run it in VS Code

1. Open this folder in VS Code: **File → Open Folder…** and select the
   `inspectra` folder.
2. Open the terminal in VS Code: **Terminal → New Terminal**.
3. Install dependencies (first time only):

   ```bash
   npm install
   ```

4. Start the server:

   ```bash
   npm start
   ```

   For auto-restart while editing code, use `npm run dev` instead.

5. Open **http://localhost:3000** in your browser.

To use a different port, copy `.env.example` to `.env` and change `PORT`.

## Secret admin panel

There is **no admin button** on the public page. Open the admin panel in any
of these ways:

- Go to **http://localhost:3000/vault**
- Tap/click the **Inspectra logo 5 times** quickly
- Press **Ctrl+Shift+A** (Cmd+Shift+A on Mac)

**First time:** you set your own admin password. There is no default password
anywhere in the code. After that, login is required every time; 5 wrong
attempts lock login for 15 minutes, sessions expire after 24 hours, and you
can log out or change the password inside the panel.

> ⚠️ Set your admin password **before** sharing the link publicly — whoever
> opens the admin first sets the password. For extra safety on a public
> deployment, set `ADMIN_SETUP_TOKEN` in `.env` (see `.env.example`); first-time
> setup will then also require that token.

Inside the admin panel you can:

- See total audits and total leads
- View and delete all audits and all leads
- Change the tool name and tagline
- Turn the announcement banner on/off and edit its text
- Adjust scoring weights and enable/disable categories

## Upload to GitHub

From the project folder in a terminal:

```bash
git init
git add .
git commit -m "Inspectra — website audit tool"
```

Then create a new empty repository named `inspectra` on GitHub
(github.com → **New repository**, do not add a README there), and push:

```bash
git remote add origin https://github.com/zainalizafar/inspectra.git
git branch -M main
git push -u origin main
```

Replace `zainalizafar` with your GitHub username if it ever changes.
Runtime data (`data/*.json`), `.env` and `node_modules/` are already
gitignored, so your password hash, audits and leads never get uploaded.

## Deployment notes

Inspectra has a Node.js backend, so it needs a Node host — for example
[Render](https://render.com) or [Railway](https://railway.app).

**Easiest path (Render, free):** this repo already contains `render.yaml`.
Push the code to GitHub, then in Render choose **New → Blueprint**, pick the
`inspectra` repository, and apply. Render creates a free web service and
generates two secrets for you, `SESSION_SECRET` and `ADMIN_SETUP_TOKEN`, so
no secret ever lives in Git.

**First admin setup on the live link:** open the service in Render, go to
**Environment**, and copy the `ADMIN_SETUP_TOKEN` value. Then open your live
site's `/vault` page, paste that token into the setup-token field, and set
your admin password. Do this before sharing the link anywhere.

**GitHub Pages alone cannot run Inspectra** — it only serves static files and
cannot run the Express server that fetches and audits websites. Use GitHub for
the code, and a Node host for the live tool.

Note: JSON-file storage is perfect for a portfolio/demo scale. Free hosts use
ephemeral disks, so audits, leads, settings **and the admin password** reset
when the service redeploys or restarts, and a free service sleeps after about
15 minutes without visitors (the first visit after that takes about a minute
to wake). That is fine for a portfolio demo: if the password ever resets, set
it again with the same `ADMIN_SETUP_TOKEN` from Render's Environment tab —
nobody else can claim the admin panel without that token. For a production
product you would move storage to a database.

## Project structure

```
inspectra/
├── server.js          Express server + all API routes
├── lib/
│   ├── audit.js       Safe website fetching, HTML checks, scoring
│   ├── auth.js        Admin password hashing, sessions, lockout
│   └── store.js       JSON-file storage (data/)
├── public/
│   ├── index.html     Public panel + secret admin screens
│   ├── styles.css     Light premium ivory / teal / gold design
│   └── app.js         Frontend logic (audit, history, admin)
├── data/              Runtime JSON files (gitignored)
├── package.json
├── render.yaml          One-click Render (free) deployment blueprint
├── .env.example
└── README.md
```

## Screenshots

<!-- Add screenshots here after uploading to GitHub, e.g.:
![Inspectra public panel](screenshots/public-panel.png)
![Inspectra report](screenshots/report.png)
![Inspectra admin panel](screenshots/admin-panel.png)
-->

Screenshots coming soon.

---

© 2026 Inspectra. All rights reserved. Built by Zain Ali Zafar.
