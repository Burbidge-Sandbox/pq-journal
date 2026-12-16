# Setup guide

PQ Journal is self-hosted: you run your own copy, and your trades stay with
you. Nobody else hosts your journal or sees your data.

## Choose a setup

| | Local, on your computer | Local, on your own free website | Synced |
| --- | --- | --- | --- |
| Where trades are stored | This browser | This browser | Your own database (Supabase) |
| Use it on several devices | No | No, each browser has its own journal | Yes |
| Accounts needed | None | GitHub, Vercel | GitHub, Vercel, Supabase |
| Setup time | 5 minutes | 5 minutes | 15 minutes |
| Password | Not needed: it only runs on your computer | Not needed: each visitor's browser holds only their own journal | Yes, one you choose during setup |
| Needs | Node.js installed | Nothing | Nothing |

Pick **Local** if you journal on one computer and want the quickest start. Pick
**Synced** if you want your journal on your phone and laptop. You can start
local and move to synced later: download a backup and restore it into the new
setup (see [Moving between setups](#moving-between-setups)).

With either local setup, your journal lives in one browser at one address.
Another browser, a private window, or clearing your browser's site data starts
an empty journal. **Download a backup regularly** from the Setup page.

## Local setup on your computer

1. Install [Node.js](https://nodejs.org) (the LTS version).
2. Download this repository: on GitHub click **Code > Download ZIP** and unzip
   it, or run `git clone https://github.com/polishquant/pq-journal.git`.
3. Open a terminal in the folder and run:
   ```sh
   npm install
   npm start
   ```
4. Your browser opens **http://localhost:4321**. That is your journal.

Next time, run `npm start` again from the same folder. Always use the same
address (`localhost:4321`, not `127.0.0.1:4321`), because the browser keeps
your data per address.

Then follow [First steps](#first-steps).

## Local setup on your own free website

This puts the local version on a free Vercel website of your own, so you can
open it without a terminal. There is no database and no password: each browser
that opens the address gets its own empty journal, and your trades stay in
your browser.

1. Create free [GitHub](https://github.com) and [Vercel](https://vercel.com)
   accounts. Sign up to Vercel with GitHub.
2. Click this button:

   [![Deploy local setup with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpolishquant%2Fpq-journal&project-name=pq-journal&env=PQ_PUBLIC_LOCAL&envDefaults=%7B%22PQ_PUBLIC_LOCAL%22%3A%22true%22%7D&envDescription=Leave%20this%20as%20true.%20It%20keeps%20your%20journal%20in%20your%20browser%2C%20with%20no%20database.&envLink=https%3A%2F%2Fgithub.com%2Fpolishquant%2Fpq-journal%2Fblob%2Fmain%2Fdocs%2FSETUP.md%23local-setup-on-your-own-free-website)

3. Vercel copies the code to your GitHub. Leave `PQ_PUBLIC_LOCAL` set to
   `true` and click **Deploy**.
4. Open the address Vercel shows (ending in `.vercel.app`) and bookmark it.

Then follow [First steps](#first-steps).

## Synced setup

Your journal runs on your own free Vercel website, with your trades in your own
free Supabase database, behind a password you choose.

### 1. Accounts

Create free [GitHub](https://github.com), [Vercel](https://vercel.com) and
[Supabase](https://supabase.com) accounts. Sign up to Vercel with GitHub.

### 2. Create the database

1. In Supabase, click **New project**. Pick any name, set a database password
   (you won't need it again for this guide) and choose the region closest to
   you. Wait a minute while it starts.
2. Open **SQL Editor** in the left sidebar and click **New query**.
3. Open [`supabase/schema.sql`](../supabase/schema.sql), copy all of it, paste
   it into the editor and click **Run**. You should see "Success. No rows
   returned".
4. Keep this tab open. You need two values:
   - **Project URL**: on the project's home page, under its name, with a
     **Copy** button. It looks like `https://abcdefgh.supabase.co`.
   - **Publishable key**: in **Project Settings > API Keys**, starting with
     `sb_publishable_`. (Older projects also list a legacy **anon** key
     starting with `eyJ`; it works too, but Supabase is retiring those.)

Don't use the **secret** key. PQ Journal doesn't need it.

### 3. Put it online

1. Click this button:

   [![Deploy synced setup with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpolishquant%2Fpq-journal&project-name=pq-journal&env=SUPABASE_URL,SUPABASE_ANON_KEY,AUTH_PASSWORD,AUTH_SECRET&envDescription=Your%20Supabase%20project%20URL%20and%20key%2C%20the%20password%20you%20will%20sign%20in%20with%2C%20and%20a%20long%20random%20secret.&envLink=https%3A%2F%2Fgithub.com%2Fpolishquant%2Fpq-journal%2Fblob%2Fmain%2Fdocs%2FSETUP.md%233-put-it-online)

2. Vercel copies the code to your GitHub and asks for four values:

   | Name | Value |
   | --- | --- |
   | `SUPABASE_URL` | The Project URL from step 2 |
   | `SUPABASE_ANON_KEY` | The publishable key from step 2 |
   | `AUTH_PASSWORD` | **A password you make up now.** You'll type it to open your journal. |
   | `AUTH_SECRET` | A long random string, at least 32 characters. You never type it again. |

   **Your password:** there is no sign-up screen. Whatever you put in
   `AUTH_PASSWORD` here *is* your journal's password. Save it in your password
   manager before you click Deploy. See [Your password](#your-password-synced-setup)
   if you forget it.

   For `AUTH_SECRET`, use a password manager's generator or any long random
   text. In a terminal, `openssl rand -hex 32` makes one.

3. Click **Deploy** and wait about a minute.
4. Open the address Vercel shows (ending in `.vercel.app`) and sign in with
   your `AUTH_PASSWORD`.

Then follow [First steps](#first-steps).

## First steps

Open **Setup** in the top bar. A **Get started** list at the top of that page
walks you through these, and disappears when you're done:

1. Name your journal and add each exchange or broker you trade on, with its
   type and starting balance. If you think in a currency other than USD, pick
   it under **Currency** to see your balance total in it too. Click **Save**.
2. Log your first trade with **Add trade**. Performance, balances and trade
   review fill in from there.
3. **Local setups only:** download a backup.

## Hyperliquid import and public page

Synced setup only. Both need
[`supabase/migrations/2026-12-15-hyperliquid-import.sql`](../supabase/migrations/2026-12-15-hyperliquid-import.sql)
run once in the Supabase SQL editor (new databases get the same columns from
`schema.sql`; running the migration as well is harmless).

### Hyperliquid import

Add these in Vercel > Settings > Environment Variables, then redeploy:

| Name | Value |
| --- | --- |
| `HL_WALLET` | The wallet address to import. Server-side only: it never reaches the browser, an API response, the public page, an image or a CSV. |
| `HL_DEFAULT_RISK_USD` | Risk per trade when no stop order is found. Default `100`. |
| `HL_START_DATE` | Fills before this date (America/Denver) are ignored. Default `2026-12-15`. |
| `HL_START_BALANCE` | Starting balance of the `hyperliquid` account the first sync creates. Default `9999.80`. |

**Journal > Sync Hyperliquid** imports new fills, and the journal also syncs by
itself when you open it signed in (at most every 5 minutes). Each round trip on
a coin becomes one trade: it opens when the position leaves 0 and closes when
it returns to 0. A flip closes one trade and opens the next.

- **P&L** is the exchange's closed P&L minus every fee (also in Fees). Funding
  is written in Notes as `[HL funding] ...` and is not in P&L.
- **Entry and exit** are size-weighted averages. **Date** is the close date in
  Denver. An open trade shows as a partial close until it's flat, then the
  same row is updated.
- **Risk** comes from a reduce-only stop order that was there at entry (within
  a minute of the first fill): |entry − stop| × largest position size. With no
  stop it's `HL_DEFAULT_RISK_USD`. **Result** is BE under 0.1R.
- Setup, emotion and demons are left for you. A re-sync never changes setup,
  emotion, demons, followed rules, chart, account, or your text in Notes, and
  never changes risk, stop or type once you've edited them.
- Trade type defaults to scalp when held under 24 hours, swing otherwise.

### Public page

Set `PUBLIC_PAGE=true` (and optionally `PQ_PUBLIC_DISPLAY_NAME`, the header
name) and redeploy. `/p` then shows the `hyperliquid` account read-only:
returns, drawdown, win rate, profit factor, expectancy, monthly returns and a
trade log with date, asset, side, R and setup. Never dollar amounts, balances,
deposits, risk, fees, prices, notes, emotions, demons, charts or the wallet.
**Setup > Public page** shows whether it's live and can hide it without a
redeploy. Responses are cached for 5 minutes.

Vercel won't store a variable whose name starts with `PUBLIC_` as **Secret**:
add `PUBLIC_PAGE` as **Config**. It's only an on/off switch.

### Background sync

Without this, trades import only when you open the journal. To import on a
schedule, so `/p` stays current on its own:

1. Make a random secret (copies it to your clipboard without printing it):
   `openssl rand -hex 32 | tr -d '\n' | pbcopy`
2. In Vercel, add `CRON_SECRET` with that value (Secret) and redeploy. This
   switches on `/api/cron-sync` and Vercel's daily run (`vercel.json`, 14:00 UTC).
3. Every 15 minutes (optional): in your GitHub fork, **Settings > Secrets and
   variables > Actions**, add secret `CRON_SECRET` (same value) and variable
   `SYNC_URL` (your site, e.g. `https://my-journal.vercel.app`). Then open the
   **Actions** tab and enable workflows; forks start with them off.

Each run skips if anything synced in the last 5 minutes. The workflow log shows
only the HTTP status. GitHub pauses scheduled workflows after 60 days without a
commit; the daily Vercel run keeps going regardless.

## S&P 500 benchmark

Performance compares your returns with BTC and the S&P 500. Both work out of
the box in every setup, with no keys or accounts:

- **BTC** prices come from Hyperliquid.
- **S&P 500** prices come from Yahoo Finance, fetched by your own copy (the
  Vercel function, or the small server `npm start` runs). Yahoo Finance is
  free but unofficial, so it can change or stop working without notice.

**Optional, synced setup only: a steadier S&P 500 source.** If Yahoo Finance
stops working for you, use OANDA instead:

1. Open a free practice (demo) account at [OANDA](https://www.oanda.com).
2. In OANDA's account settings, generate an API token.
3. In Vercel, open your project, go to **Settings > Environment Variables**,
   and add `OANDA_API_TOKEN` with the token.
4. Redeploy: **Deployments**, the three dots on the latest one, **Redeploy**.

## Moving between setups

1. In the old setup, open **Setup > Backup** and click **Download backup**.
2. In the new setup, open **Setup > Backup**, click **Restore from a backup
   file** and pick the file.

Restoring only adds. Trades already in the journal are skipped, and nothing is
deleted. If the new journal already has its own accounts, you choose whether to
keep them or use the backup's.

## Getting updates

**Setups on Vercel.** The Deploy buttons make a standalone copy of the code
in your GitHub, which GitHub can't update for you. If you want one-click
updates, set up with a fork instead: click **Fork** on this repository, then
in Vercel click **Add New > Project**, pick your fork, and add the same
environment variables the button asks for. After that, updating is: open your
fork on GitHub, click **Sync fork**, and Vercel redeploys on its own.

If the release notes mention a database change, run the named file from
`supabase/migrations/` in the Supabase SQL Editor, the same way as
`schema.sql`.

**Local setup on your computer.** Download the new version into the same
folder (or `git pull`), then run `npm install` and `npm start`. Your data is
in the browser, not the folder, so it is kept.

## Your password (synced setup)

You choose it yourself: it's the `AUTH_PASSWORD` value you entered when you
deployed. Nobody else has it, and there is no account or email reset.

**Forgot it, or want to change it?** In Vercel, open your project, go to
**Settings > Environment Variables**, and look at or edit `AUTH_PASSWORD`. Then
redeploy (**Deployments**, the three dots on the latest one, **Redeploy**). To
also sign out every device, change `AUTH_SECRET` at the same time.

Signing in keeps you signed in on that browser for 30 days.

**Too many wrong passwords lock the sign-in.** Five wrong tries from one
network lock it for 15 minutes, doubling on each repeat up to 24 hours. Twenty
wrong tries in an hour from anywhere lock every sign-in for an hour. Browsers
already signed in stay signed in. To clear a lockout early, open your Supabase
project, go to **Table Editor > user_settings**, and delete the `auth-lockout`
row.

The local setups have no password.

## Troubleshooting

**My local journal is empty.** Check the address: it must match the one you
used before, in the same browser, outside a private window. If the browser's
site data was cleared, restore your latest backup.

**Safari.** Safari can clear a website's stored data when you haven't visited
it for about a week. For a local setup, Chrome, Edge, Firefox or Brave are
safer choices. In any browser, keep backups.

**"Wrong password" when the password is right.** Environment variables only
apply to deployments made after you set them. Redeploy and try again. Check
for a space at the start or end of `AUTH_PASSWORD` in Vercel.

**"No password is set up for this journal yet".** `AUTH_PASSWORD` is missing in
Vercel. Add it under **Settings > Environment Variables**, then redeploy.

**Signed in, but trades won't save.** Check `SUPABASE_URL` and
`SUPABASE_ANON_KEY` for typos or extra spaces, and that `schema.sql` ran
without errors. Running it again is safe.

**The synced journal failed after a quiet week.** Supabase can pause free
projects after about a week without activity. Open the project in Supabase and
restore it. Your data is kept.

**S&P 500 shows "Data unavailable".** Yahoo Finance may be down or blocking
requests. It usually comes back on its own. In the synced setup you can add an
OANDA token instead (see [S&P 500 benchmark](#sp-500-benchmark)).

## For developers

```sh
git clone https://github.com/polishquant/pq-journal.git
cd pq-journal
npm install
npm run dev:local        # local setup with hot reload, http://localhost:4321
cp .env.example .env.local && npx vercel dev   # synced setup with the API
npm run check            # typecheck, lint and tests
```
