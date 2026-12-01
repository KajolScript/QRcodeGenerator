# QR Code Tracker

Tracked (dynamic) QR codes with a private dashboard for each user. The site opens on sign-in.
The design is described in [ARCHITECTURE.md](ARCHITECTURE.md).

## Run on your computer

Needs Node.js 22 or newer.

1. `npm install`
2. Copy `.env.example` to `.env`. Its password is for local testing only.
3. `npm run dev`
4. Open http://localhost:3000/dashboard.html and log in with the `ADMIN_PASSWORD` from `.env`.

With `DATABASE_URL` empty, data is kept in `.data/` on your computer.
QR codes made locally do not work on phones, so do not print them.

If your `.env` points at the live database, use `npm run dev:local` instead. It reads only
`.env.example`, so it always uses the local database and test settings.

## Accounts

Each person has their own account, codes, scans and leads. People sign in with Google or
with email and password. This replaces the old single `ADMIN_PASSWORD`, which is no longer
used. Each user enters their own lead-form privacy contact and retention period on the
dashboard (this replaces `PRIVACY_CONTACT` and `RETENTION_DAYS`).

With `npm run dev:local`, emails are printed in the terminal. Sign up as the `ADMIN_EMAIL`
in `.env.example` to be the admin.

Safety controls: a limit on codes per user and on how fast they are made, a warning page
for codes from accounts less than 7 days old, a report page, and an admin page to disable
codes or accounts. These reduce abuse but cannot prevent it.

### Going live with accounts

Settings for Vercel (Production). Enter secret values yourself.

- `SESSION_SECRET`, `DATABASE_URL`: as before
- `APP_URL`: the site address, for example `https://your-site.example`
- `ADMIN_EMAIL`: your own email
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: from an OAuth web client in Google Cloud.
  Register `APP_URL` + `/api/auth/google/callback` as its redirect URI.
- `BREVO_API_KEY`, `MAIL_FROM`: for email sign-up. Check the provider's current sender and
  domain rules first. This integration has not been tested against the real service.
- `SIGNUP_ENABLED`: set to `true` only when you are ready for anyone to join

Order: run `npm run migrate`, deploy with `SIGNUP_ENABLED` unset, sign in as the admin
(your existing codes move to your account), test, then open sign-up. The old password login
stops working as soon as this version is deployed, so set up Google or email first.

Before opening sign-up, review `public/terms.html` and add your contact. Vercel Hobby is
for non-commercial use only.

## Clerk sign-in (test mode)

When `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` and `APP_URL` are all set, Clerk is the
only way to sign in. Without them, the app's own Google and email sign-in are used.

- Clerk confirms who someone is. The app then starts its own 7-day session, so disabling a
  user inside Clerk does not end it at once. Use the app's admin page to cut access.
- Only verified email addresses are accepted. `ADMIN_EMAIL` and `SIGNUP_ENABLED` still apply.
- Test keys are for development: Clerk limits development instances to 100 users, and
  production needs a domain you own.
- Run `npm run migrate` before deploying.

## QR designer

Each tracked code can have its own colours, dot and corner styles and a centre logo, set
on the dashboard and downloaded as PNG or SVG. It uses `qr-code-styling` 1.9.2, loaded
with an integrity check. Logos are shrunk in the browser; the server accepts only small
PNG, JPEG or WebP images and colours with enough contrast to scan. A logo can sit in the
centre or outside the code: above, below, or below on the right. Its background can match
the code, use its own colour (rounded, circle or square) or be see-through. Removing a
logo's background also drops a matching centre patch, so the change shows. A logo
inside a corner was tried and often stopped codes from scanning. Background removal runs in
the browser and suits plain backgrounds. Each preview is checked with jsQR 1.4.0. A design changes only
how the image looks, so codes already printed keep working. Test each design with a phone.

The code can be square or circle, with an optional frame (square, rounded, or with a
"Scan me" banner) drawn outside it.

Every saved design that differs from the previous one is kept as a numbered version
(latest 50 per code) with preview, PNG and SVG download, edit and restore. Versions store
the design settings, not image files: pictures are redrawn from them, so a future change to
the drawing code could change how old versions look. Keep the files you send to print.

Run `npm run migrate` before deploying (`migrations/0005_design.sql` and
`0006_design_revisions.sql`).

## Visitor lead form

Each tracked code can show a form (name, phone, email) before the destination: off,
optional or required. It stays unavailable until the code's owner saves, on the dashboard,
a privacy contact and the number of days details are kept.

Both appear in the privacy notice that visitors agree to, so use real values. Check the
notice wording in `src/lib/privacy.js` against what you actually do and the laws that apply
to you. It is a starting point, not legal advice.

- Old leads are deleted when the app is next used (a new lead or a dashboard visit),
  not on a timer.
- Exported CSV files are outside the app. Delete them yourself.
- A required form is not access control: anyone who has the destination address can open it.

## Upgrade an existing deployment to the lead form

1. Run `npm run migrate` against the live database. It only adds a column and a table.
2. In Vercel, add `PRIVACY_CONTACT` and `RETENTION_DAYS` for Production.
3. Deploy. Run the migration **before** deploying, because the new code needs it.

Run the tests with `npm test`.

## Deploy (Vercel Hobby and Neon free)

Vercel Hobby is for personal, non-commercial use only.

1. Create a Neon project in a region close to your Vercel function region.
2. Put its connection string in `DATABASE_URL` in your local `.env`, then run `npm run migrate`.
   Afterwards, clear it again if you want local development to use the local database.
3. Push the code to your own GitHub repository and import it into Vercel.
4. In the Vercel project settings, add these environment variables:
   - `DATABASE_URL`
   - `ADMIN_PASSWORD`: a new, long, unique password (at least 12 characters)
   - `SESSION_SECRET`: a new random value (the command is in `.env.example`)

   Do not reuse the test values from `.env.example`. They are public.
5. Deploy. Then check that login works, scan a test code with a phone,
   and confirm that the scan and its location appear in the dashboard.
6. Choose your permanent domain **before** printing codes. Create and download
   codes while using that domain, because the address is stored in the QR image.
