# Architecture and Tech Stack

> Status: **Phase 1 and Phase 2 are deployed.** The visitor form needs the privacy settings before it is available.
> Covers Phase 1 (tracking) and Phase 2 (leads and analytics).
> Hosting: **Vercel Hobby** and **Neon free Postgres**, for **personal, non-commercial use only** (see section 8).

## Accounts (built, not yet deployed)

Where this section differs from the single-admin design below, this section applies.

- Tables `users`, `sessions`, `email_tokens` and `reports` (`migrations/0003_accounts.sql`). Links have an owner.
- Sign-in: Google (OpenID Connect with PKCE) or email and password (scrypt). Email users set a password from a one-time emailed link.
- Sessions are random tokens in a `HttpOnly`, `Secure`, `SameSite=Lax` cookie. Only their hashes are stored.
- Every link, scan and lead request checks the owner. Lead-form privacy settings belong to each user.
- The admin is the verified `ADMIN_EMAIL`. Admins see accounts, destinations and reports in the app, not other users' leads.
- Open sign-up requires `SIGNUP_ENABLED=true`.

## 1. Overview

One Vercel project serves the web pages and runs a function for the API and QR redirect links. All data is stored in one Neon Postgres database.

```mermaid
flowchart TB
    visitor["Visitor<br/>scans the QR code"]
    admin["Admin<br/>manages codes"]

    subgraph vercel["Vercel project"]
        pages["Static pages<br/>login, generator, dashboard"]
        subgraph fn["Vercel Function (Hono)"]
            redirect["Redirect and lead form<br/>/r/:slug"]
            api["Admin API<br/>/api/*"]
        end
    end

    db[("Neon Postgres<br/>links, scans, leads")]
    target["Destination website"]

    visitor --> redirect
    admin --> pages
    pages --> api
    redirect --> db
    api --> db
    redirect -->|302 redirect| target
```

## 2. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | HTML, CSS, vanilla JavaScript | Reuses the current app; no build step for the pages |
| QR drawing | qrcodejs 1.0.0 | Already used by the app |
| Charts | Chart.js | Simple line and bar charts |
| Backend | Vercel Functions (Node.js) | Runs in the same project as the pages |
| Routing | Hono | Small router that runs on Vercel |
| Database | Neon Postgres (Free plan) | Sleeps when idle and wakes on the next query |
| Database driver | `@neondatabase/serverless` | Made for connecting from serverless functions |
| Visitor location | Vercel `x-vercel-ip-country` and `x-vercel-ip-city` headers | No separate location service; confirm they arrive on Hobby |
| Login | One admin password and a signed session cookie | Phase 1 has a single user |
| Local development | Node and PGlite (embedded Postgres) | Works without accounts and keeps test data local |
| Hosting | Vercel Hobby | Free for personal, non-commercial use |

## 3. How a scan works

```mermaid
sequenceDiagram
    actor V as Visitor
    participant F as Vercel Function
    participant D as Neon
    participant T as Destination

    V->>F: GET /r/abc123
    F->>D: Find the link
    alt Link missing or paused
        F-->>V: "Link unavailable" page
    else Lead form off
        F-->>V: 302 redirect
        F->>D: Save scan (after responding)
        V->>T: Open destination
    else Lead form on (Phase 2)
        F->>D: Save scan
        F-->>V: Lead form and privacy notice
        V->>F: POST /r/abc123/lead
        F->>D: Save lead and consent
        F-->>V: 302 redirect
        V->>T: Open destination
    end
```

- The redirect is a `302` with `Cache-Control: no-store`, so each scan reaches the function.
- With the form off, `waitUntil` (from `@vercel/functions`) saves the scan after the response, so logging does not delay the visitor. A failed save does not block the redirect.
- Finding the link still needs the database. The first scan after an idle period may be slower while Neon wakes up.
- If the form is optional, a **Skip** button goes straight to the destination.
- Create the database and run the function in nearby regions.

## 4. Database design

```mermaid
erDiagram
    LINKS ||--o{ SCANS : receives
    LINKS ||--o{ LEADS : collects
    SCANS ||--o| LEADS : "may produce"

    LINKS {
        bigint id PK
        text slug UK
        text title
        text destination_url
        text form_mode "off, optional, required"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    SCANS {
        bigint id PK
        bigint link_id FK
        timestamptz scanned_at
        text device_type
        text os
        text browser
        text country
        text city
        text visitor_hash
    }
    LEADS {
        bigint id PK
        bigint link_id FK
        bigint scan_id FK
        text name
        text phone
        text email
        text consent_version
        text consent_notice
        timestamptz consented_at
    }
```

- Index `scans(link_id, scanned_at)` for dashboard queries.
- `scan_id` is unique in `leads`: one lead per scan.
- `form_mode` and `leads` are added by `migrations/0002_leads.sql`.
- Each lead keeps the exact notice text its owner agreed to.
- Leads older than `RETENTION_DAYS` are deleted on the next new lead or dashboard visit.
- Deleting a link also deletes its scans and leads. Pausing keeps them.
- A small `rate_limits` table counts recent login attempts and lead submissions, because function memory is not shared or permanent.

## 5. Routes

| Method | Route | Purpose | Login |
|---|---|---|---|
| GET | `/r/:slug` | Log the scan, then redirect or show the form | No |
| POST | `/r/:slug/lead` | Save a lead (Phase 2) | No |
| POST | `/api/login` | Start a session | No |
| POST | `/api/logout` | End the session | Yes |
| GET | `/api/settings` | Whether the lead form is available | Yes |
| GET | `/api/links` | List links with scan and lead counts | Yes |
| POST | `/api/links` | Create a link | Yes |
| PATCH | `/api/links/:id` | Edit or pause a link | Yes |
| DELETE | `/api/links/:id` | Delete a link and its data | Yes |
| GET | `/api/links/:id/stats` | Totals, chart data and recent scans | Yes |
| GET | `/api/links/:id/leads` | List leads (Phase 2) | Yes |
| GET | `/api/links/:id/leads.csv` | Export leads (Phase 2) | Yes |
| DELETE | `/api/leads/:id` | Delete one lead (Phase 2) | Yes |

The Hono app handles `/`, `/r/*` and `/api/*`.

## 6. Folder structure

```text
QR Generator/
├── public/                 pages served as static files
│   ├── index.html          simple generator (original app)
│   ├── script.js
│   ├── style.css
│   ├── app.css
│   ├── login.html
│   ├── login.js
│   ├── dashboard.html
│   └── dashboard.js
├── src/
│   ├── app.js              Vercel entry point
│   ├── create-app.js       Hono app setup
│   ├── routes/             redirect.js, auth.js, links.js
│   └── lib/                database, sessions, visitor details, validation, rate limit
├── migrations/
│   └── 0001_init.sql       Phase 1 tables
├── scripts/                dev.js (local server), migrate.js (Neon tables)
├── test/
│   └── app.test.js
├── .env.example            setting names and local test values
├── .gitignore
├── package.json
├── README.md
└── ARCHITECTURE.md
```

Vercel detects the Hono app in `src/app.js` and serves `public/` itself, so no `api/` folder or `vercel.json` is used ([Hono on Vercel](https://vercel.com/docs/frameworks/backend/hono)).

## 7. Security and privacy

- `DATABASE_URL`, the admin password and the signing key are Vercel environment variables. Local copies stay in a file that Git ignores.
- The session cookie is `HttpOnly`, `Secure` and `SameSite=Strict`.
- Login attempts and lead submissions are rate limited.
- Destinations must be `http` or `https` URLs.
- Database queries use bound parameters.
- Visitor data is escaped before it is shown in the dashboard.
- CSV export neutralises values that a spreadsheet could run as formulas.
- The lead form ties each submission to its scan with a signed token.
- Full IP addresses are not saved in the database. `visitor_hash` is a keyed hash of IP address, browser details and link ID. It may still count as personal data.
- Unique visitor counts are estimates: shared networks and changing IP addresses affect them.
- The lead form shows a privacy notice and an unticked consent checkbox.
- The lead form is unavailable until `PRIVACY_CONTACT` and `RETENTION_DAYS` are set.
- Scan records are kept until their link is deleted.
- Automated visits, such as link previews, can inflate counts. Obvious bots should be filtered out.

## 8. Free plan rules and limits

Checked on 30 November 2026. Recheck before deploying.

### Vercel Hobby

- **Personal or non-commercial use only** ([Terms of Service](https://vercel.com/legal/terms), section 4). Use for a business, a client or a paid product needs a paid plan or a different host.
- Monthly guidelines include 1,000,000 function invocations, 4 hours of active CPU and 100 GB of fast data transfer ([fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines)).
- If you exceed a limit, in most cases that feature is unavailable until 30 days have passed ([Hobby plan](https://vercel.com/docs/plans/hobby)).

### Neon Free

| Limit | Per project, per month unless noted |
|---|---|
| Storage | 1 GB (a continuous limit) |
| Compute | 100 CU-hours |
| Network transfer out | 5 GB |
| Idle behaviour | Sleeps after 5 minutes |

- If compute or transfer runs out, the database is suspended until the next billing period or an upgrade. **Redirects stop working** during that time.
- If storage is full, writes that need more space fail.
- At 0.25 CU, 100 CU-hours is about 400 active hours. A month has about 720 hours, so traffic that never lets the database sleep would use up the allowance.

Source: [Neon Free plan limits](https://neon.com/faqs/free-plan-limits-and-quotas).

### Why not Supabase Free

Supabase pauses free projects after 7 days of low activity ([project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)). A paused database would break printed QR codes during a quiet period.

## 9. Build order

1. Move the current app into `public/`, set up the Vercel project and create the Neon tables.
2. Build the redirect and scan logging.
3. Add admin login and link management.
4. Build the dashboard.
5. Add the lead form, analytics and CSV export (Phase 2).
6. Choose a permanent domain and deploy, before printing any QR codes.
