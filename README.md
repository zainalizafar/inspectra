# Inspectra

**The verdict on your website, in seconds.**

**Live:** https://inspectra-398k.onrender.com · **Code:** https://github.com/zainalizafar/inspectra

Inspectra is a website audit tool built by **Zain Ali Zafar**. Enter any website address and Inspectra checks it live, then returns an overall score with Speed, Mobile, SEO and Design & Trust category scores, a plain-English verdict, prioritised fixes, and every individual check with how to fix it.

> Honesty note: the Speed score is measured from server response time, page weight and asset counts. It is **not** a Google Lighthouse score.

## Features

- **Public audit panel** — paste a URL (bare domains like `yourwebsite.com` work), get scores, grade, verdict, priority fixes and a full check list.
- **Copy / download report** as plain text.
- **Private history** — "Your Recent Audits" belongs to each visitor's own browser. A new visitor sees an empty history and can never see another visitor's reports.
- **Lead form** — visitors can leave their name and email to request fixes.
- **Safe fetching** — only http/https, private/localhost addresses are blocked (SSRF protection), redirects are re-validated, and responses are capped by time and size.
- **Premium light design** — warm ivory background, deep teal-emerald primary, amber-gold accents, serif display headings, responsive on phone and desktop.

## Tech stack

- **Node.js + Express** server
- **Vanilla HTML/CSS/JS** frontend served by Express
- **JSON-file storage** in `data/` (runtime files are gitignored)

## Run locally

```bash
npm install
npm start
```

Then open http://localhost:3000 in your browser. To use a different port, copy `.env.example` to `.env` and change `PORT`.

## Deployment

Inspectra has a Node.js backend, so the live version runs on a Node host (Render). GitHub Pages alone cannot run the Express server.

**Live:** https://inspectra-398k.onrender.com

## Screenshots

![Inspectra home and audit form](docs/screenshots/inspectra-1-home-audit.png)

![Inspectra audit report and scores](docs/screenshots/inspectra-2-report-scores.png)

![Inspectra on mobile](docs/screenshots/inspectra-4-mobile.png)

---

© 2026 Inspectra. All rights reserved. Built by Zain Ali Zafar.
