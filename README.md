# QR Code Tracker

A QR code generator with tracked (dynamic) QR codes and a private dashboard.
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

## Visitor lead form

Each tracked code can show a form (name, phone, email) before the destination: off,
optional or required. It stays unavailable until these settings exist:

- `PRIVACY_CONTACT`: where people can ask to see, correct or delete their details
- `RETENTION_DAYS`: how many days lead details are kept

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
