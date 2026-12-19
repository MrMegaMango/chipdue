# ChipDue

ChipDue is a privacy-first financial workspace for tracking bank and brokerage accounts, signup bonuses, investment performance, credit-card payments, and the deadlines that connect them. Optional connections can automatically sync eligible accounts, while the official E*TRADE API can add read-only open orders and alternate reconstruction inputs. No free automatic credit-score provider is currently available.

Choose one of two deployment modes:

- **Local mode** is the default. It binds to loopback, needs no login, and stores an encrypted SQLite database outside the source checkout.
- **Private cloud mode** is a multi-account Vercel deployment. Each Google identity gets an isolated ChipDue account; the original operator account can also retain password recovery. It stores application-encrypted records in Neon Postgres and keeps its decryption key in Vercel's Production environment.

> ChipDue is a reminder tool, not a payment service. Always verify amounts and dates with the card issuer, and keep issuer alerts or autopay as a backstop.

## Features

- Keep a private inventory of personal and business checking, savings, cash-management, and brokerage accounts.
- Open **Churns → Offer watch** to compare welcome bonuses with the best base amount seen for each card. Stars pin offers, and **At high** filters to matching or higher amounts. **Matched & hidden** separates products found in cards or bonus history from new offers. Check an offer’s details to review the source, hide it, mark it earned, or draft a bonus using the current terms. Saving the draft copies those terms into your private bonus tracker.
- Track signup bonuses from opening through requirements, qualification, payout, and safe-to-close dates.
- Open **Churns → Repeat bonuses → Review now** to see the evidence and next action for each due record. Posted payouts, saved dates, and waiting periods update individual checks. A reminder alone cannot establish eligibility.
- For a matching Chase Total Checking or Wells Fargo Everyday Checking offer, ChipDue compares personal checking history across records. Dates inferred from notes stay tentative. Use **Details → Confirm account history** to record verified dates or confirm current ownership and closure history. These confirmations retain their date and become tentative the following day. Check the bank’s current offer before applying.
- Automatically refresh eligible bank and brokerage balances through an installed financial-data provider.
- See each brokerage account's value over time and separate automatically calculated period contributions from investment return, with every saved balance or successful sync extending its private history. An optional lifetime contribution total can replace the period baseline.
- See each connected brokerage position, share count, current institution price, value, and holding cost basis while keeping simple account-level performance.
- Compare investment accounts as one combined portfolio with the S&P 500 through SPY, using estimated cash-flow-adjusted returns, dividend-adjusted benchmark prices, and the same recorded cash flows. Balances and contributions are summed on shared dates; accounts without usable USD history are listed as excluded. Choose 1M, 3M, YTD, 1Y, or all available history on Accounts.
- Compare each available synced purchase with a centered schedule of the same security and amount, investing half before its date and half after. The default uses three biweekly buys on each side (12 weeks); choose two, three, or six buys per side and monthly, weekly, or biweekly intervals. Recent purchases await their complete window. The hypothetical buy-and-hold model includes idle cash, uses adjusted daily closes, exposes each purchase's schedule and exclusions, and assumes funds were available before the recorded purchase. It does not represent realized trading profit.
- Automatically extend estimated history after newer account syncs. E*TRADE accounts can use saved Plaid investment activity when the optional E*TRADE authorization is unavailable.
- Build clearly labeled estimated daily history for Plaid-connected brokerage accounts—including Chase Self-Directed—from current holdings, up to 24 months of investment activity, and public market closes.
- Load current E*TRADE open orders and use E*TRADE positions and activity as alternate reconstruction inputs without enabling trade placement, changes, or cancellation.
- Track statement balance, minimum due, current balance, due date, statement date, and autopay status.
- Track estimated or issuer-confirmed credit-limit review dates with a live countdown and private notes. Saved dates survive account syncs and do not imply approval.
- Show credit-score tracker availability alongside cards without presenting a paid provider as a free feature.
- Automatically identify supported linked cards from provider metadata, populate their reward type, base earning rate, and bonus categories, and show estimated points, miles, or cash back beside eligible transactions. Manual overrides remain available for unmatched cards.
- Create isolated cloud accounts with Google sign-in without storing an email, profile, Google token, or refresh token.
- Let each cloud account encrypt and use its own Plaid Production credentials, so Plaid Items and plan allowances are not shared between users.
- Connect Plaid only when you explicitly choose to; manual mode never contacts Plaid.
- Encrypt account, bonus, and credit score records, card payloads, transaction history, Plaid cursors, provider credentials and tokens, Item IDs, and institution names with AES-256-GCM.
- Request Plaid Accounts, Investments, Liabilities, and up to 24 months of Transactions data—never identity or full account numbers.
- Add due dates through Google Calendar event drafts without balances, amounts, or card numbers; keep an iCalendar download as a fallback.
- Keep financial data out of browser persistence, logs, source code, CI, and Git history.
- Run privacy and full-history secret checks before every push.

## Privacy architecture

```text
Local mode
Browser memory -> loopback SvelteKit server -> encrypted local SQLite

Private cloud mode
Browser memory -> authenticated Vercel Function -> encrypted Neon Postgres rows
                                      |
                                      +-> Plaid, only when configured and used
                                      +-> E*TRADE, only when configured and its data is requested
                                      +-> Yahoo Finance, for estimated history and investment comparisons
                                      +-> Google, only during optional sign-in

Git repository -> source code and synthetic tests only
```

## Welcome offer data

Under **Churns → Offer watch**, choose **Brokerage** for Schwab’s published offers, sorted by **Highest bonus %**. **Community** shows reported deals and illustrative negotiation targets. **All** compares both with separate labels. Expand an offer for its requirements and follow the dated source to check availability. This list is a dated comparison, separate from the live card feed.

**Highest bonus %** compares the one-time bonus with the required deposit or card spend before fees. Holding periods and interest are excluded. The credit card view starts with watched cards and supports either percentage order. Known cash redemptions are linked in the offer details. Cards without a comparable value or fixed spending requirement sort last. The URL preserves sort and source choices when reloaded.

Offer watch reads the [Offer Optimist public export](https://github.com/andenacitelli/credit-card-bonuses-api) through the ChipDue server on opening, on return to the page, and every four hours while visible. The server caches the public catalog for up to four hours. It checks for an expired offer before listing it. If the source is unavailable, the page identifies a previously fetched catalog or a small dated reference snapshot. The source has its own [license terms](THIRD_PARTY_NOTICES.md).

The comparison uses each card’s native reward units and excludes extra credits. A high is the largest tracked base bonus for that product. Spending requirements, targeting, application channels, and issuer eligibility can differ. Confirm the terms before applying. Cards and saved offers are matched in the workspace, including payment evidence from connected activity. A card match by itself never establishes that a bonus was earned. A manual earned mark only affects Offer watch.

## Financial-data providers

The application uses a provider-neutral connection boundary:

```text
Cards, accounts, bonuses, and transactions
                    |
         financial connection service
                    |
         +--------------+----------------+
         |                               |
   Plaid sync adapter        E*TRADE read-only adapter
```

Cards and accounts record whether they are `manual` or `connected` and, for connected records, which provider supplied them. User-facing sync APIs live under `/api/connections`; the older `/api/plaid` endpoints remain as compatibility aliases. Plaid holdings and investment activity can reconstruct estimated history for its connected brokerage accounts. When no lifetime contribution total is entered, reconstruction treats the first estimated portfolio value as the period's starting contribution balance and adjusts it with synced deposits, withdrawals, and transfers. The separate E*TRADE adapter supplements a Plaid-synced E*TRADE brokerage account with live open orders and alternate reconstruction inputs by matching the account's last four characters. Plaid remains the source of current displayed balances and holdings.

Use **Pause sync** beside an institution in Settings to exclude that connection from scheduled sync and bulk sync. Its saved balances, history, and last-sync time remain visible, and **Retry sync** can still refresh it individually. The encrypted pause setting belongs only to that connection in your ChipDue account and stays paused after a successful retry or repair until you choose **Resume sync**. Connections awaiting reconnection are also skipped by bulk sync; a failed connection does not hide successful updates from other institutions.

After Plaid connection or repair, ChipDue imports the data already available from Plaid without immediately requesting another live balance check that could require a second bank verification. Regular retries and scheduled sync still request live balances. The displayed sync time records when ChipDue imported data; it does not guarantee that every balance was updated by the bank at that time. A connection that still reports a Plaid error is not marked repaired just because cached balances are available.

The deployed database retains its older Plaid-named columns for compatibility with encrypted records and cryptographic identifiers. Those names are isolated in the storage bridge until a coordinated database migration can safely rename them. Plaid and E*TRADE remain optional: an installation without provider credentials continues to work in manual mode at no provider cost.

Cloud encryption protects against a database-only disclosure. It is not zero-knowledge encryption: the running Vercel Function has the key so it can contact configured providers and render your records after login. Read [PRIVACY.md](PRIVACY.md) and the [threat model](docs/THREAT_MODEL.md) before entering real data.

## Requirements

- Node.js 22.17 or newer
- npm
- Git
- Optional account sync: a Plaid account
- Optional E*TRADE open orders and E*TRADE-sourced estimates: an E*TRADE developer account with a live individual key
- Optional cloud hosting: personal Vercel and Neon accounts
- Optional Google sign-in: a Google Cloud project and Web OAuth client

## Start locally

```sh
npm ci
npm run privacy:init
npm run dev
```

Open `http://127.0.0.1:5173`. No credentials are needed for local manual mode.

For a production-style local build:

```sh
npm run build
npm start
```

The production server listens on `127.0.0.1:4173` by default.

## Deploy a private cloud instance

Hosted mode supports isolated Google-backed accounts and fails closed unless all authentication, encryption, database, HTTPS, and exact-host settings are valid.

The deployment process uses:

- A dedicated, non-owner Neon runtime role with only required row permissions, reached through a direct, unpooled TLS URL
- A strong generated operator password or explicit Google-only authentication, plus a separate 256-bit encryption key
- Google sign-in for each user; a one-time setup token is retained only to attach a Google identity to pre-existing operator data
- Production-only Vercel secrets; preview deployments receive no real database or key
- An exact production-host allowlist that rejects generated and old deployment URLs
- Secure, HTTP-only, same-site sessions with server-side revocation and login throttling

Follow [the private Vercel deployment guide](docs/DEPLOY_VERCEL.md). Do not set `CARDDUE_ALLOW_REMOTE=1` as a substitute for cloud mode.

ChipDue rejects Neon `-pooler` URLs for both migration and runtime use. Running `cloud:migrate` for an existing role always rotates it to a distinct credential, terminates its sessions, and can briefly interrupt access; use `cloud:verify` for routine checks. Update the protected recovery record, local runtime URL, and Vercel `DATABASE_URL` only after migration and restricted-runtime verification succeed, then redeploy.

Neon currently describes its Free plan as having no time limit, while Vercel Hobby is free for personal, noncommercial use within quotas. Service terms can change. The code and local mode remain provider-independent and free.

Official references:

- [Neon pricing](https://neon.com/pricing)
- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby)
- [Vercel deployment protection](https://vercel.com/docs/deployment-protection)

## Optional Google sign-in

Google authentication is opt-in and cloud-only. A validated Google identity creates a new isolated ChipDue account on first sign-in and reopens the same account thereafter. The default password mode reserves the existing operator data for the password account; linking Google from that authenticated account attaches the selected Google identity to it. Google-only bootstrap remains available for attaching a Google identity to pre-existing operator data without enabling a password.

1. Create a dedicated, non-personal monitored support alias or Google Group, then use it as Google Auth Platform's **User Support Email**. Google displays that address on the consent screen, which any visitor can reach; do not select a personal address or a group whose membership reveals one.
2. In Google Auth Platform, configure an External audience and create a **Web application** OAuth client.
3. Register exactly `https://YOUR_PRODUCTION_HOST/api/auth/google/callback` as its authorized redirect URI. Do not add preview or generated deployment hosts.
4. Add `CARDDUE_GOOGLE_CLIENT_ID` and `CARDDUE_GOOGLE_CLIENT_SECRET` to Vercel **Production only**; mark the secret as Sensitive. ChipDue stays disabled when both are absent and fails closed when only one is present.
5. Redeploy. Any user allowed by the Google OAuth app can now sign in and receive a separate ChipDue account.
6. In password mode, sign in with the password and choose **Link Google account** to attach Google to the original operator account. For an existing Google-only installation, follow [the bootstrap guide](docs/GOOGLE_ONLY_AUTH.md) to attach the original data before admitting other users.

ChipDue requests only the `openid` scope. It validates Google's signed ID token, binds the stable issuer-and-subject pair through a keyed one-way fingerprint, and immediately discards Google's ID and access tokens. It does not request or store the Google email, name, picture, profile, or refresh token. Google still observes the sign-in, IP address, time, ChipDue hostname, and configured public support contact.

Google bindings are intentionally immutable in this release: the dashboard cannot unlink an identity or move it to another ChipDue account. In password mode, removing both Google variables and redeploying disables Google while the operator password remains available. In Google-only mode, removing them deliberately makes the application fail closed with `503`; there is no password fallback.

Google currently exempts apps that use only basic Sign in with Google scopes from Testing-mode test-user warnings and seven-day authorization expiry. A personal client on a generated `vercel.app` hostname can therefore remain functional without a paid domain, but that shared hostname cannot satisfy Google's owned-domain brand-verification path. Provider rules can change; a custom domain is needed for verified production branding, not for ChipDue's personal-use flow.

Official references:

- [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
- [Google Auth Platform audiences](https://support.google.com/cloud/answer/15549945)
- [Google OAuth branding and support email](https://support.google.com/cloud/answer/15549049)
- [Google brand and domain verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)

## Optional Plaid setup

1. Create your own Plaid Dashboard team and confirm the available plan for your region and account.
2. In a hosted ChipDue account, choose **Set up Plaid** and enter that team's client ID and **Production** secret. ChipDue verifies and encrypts both values for only that account; it never returns them to the browser.
3. For local development, `PLAID_CLIENT_ID`, `PLAID_SECRET`, and `PLAID_ENV` in `.env.local` remain supported. Installation-level credentials are available only to the local or original operator account, never to newly created Google accounts.
4. Never add a `PUBLIC_` or `VITE_` prefix to a secret. Each user is responsible for their Plaid account, plan, allowed redirect URI, and terms.
5. Choose **Connect Plaid** and select the accounts you want to share. For an existing connection, choose **Manage accounts** once to add accounts that were not previously selected.

Plaid plan access, institution coverage, and pricing differ by product and can change. Accounts and balances are the baseline; brokerage holdings/cost basis require Investments coverage, and detailed card payment fields require Liabilities. An Item is one institution login and can contain multiple bank, brokerage, and card accounts. ChipDue always retains manual mode as a fallback.

Official references:

- [Plaid billing](https://plaid.com/docs/account/billing/)
- [Plaid Accounts](https://plaid.com/docs/api/accounts/)
- [Plaid Investments](https://plaid.com/docs/investments/)
- [Plaid Liabilities](https://plaid.com/docs/liabilities/)
- [Plaid Transactions](https://plaid.com/docs/transactions/)
- [Plaid Link security flow](https://plaid.com/docs/link/)

## Optional automatic credit score setup

ChipDue can retrieve a real Equifax VantageScore 4.0; it does not estimate a score from bank activity. Once connected, Method's Credit Score subscription monitors for changes and ChipDue's scheduled sync imports new score records and factors automatically.

1. Create a Method team and request Credit Score Product and Subscription access. Method notes that some subscriptions require team-by-team enablement and elevated account verification.
2. Add `METHOD_API_KEY` and `METHOD_ENV=production` to Vercel's **Production** environment only. Use `development` for synthetic local testing.
3. In ChipDue, open **Score**, choose **Connect**, and complete Method's embedded consent and identity-verification flow. ChipDue sends the legal name and phone used to create the session; additional identity details are entered directly into Method's flow.
4. After verification, ChipDue enrolls the entity in continuous credit-score monitoring, requests the initial score, and catches up automatically during scheduled syncs. **Sync now** remains available for an immediate refresh.

The Method entity ID, subscription ID, session state, errors, score history, and factors are encrypted at rest. The API key stays server-side. ChipDue does not persist the legal name, phone, date of birth, address, or SSN in its own database. Method receives identity information and may perform a soft inquiry; a soft inquiry does not affect the credit score. Availability and pricing depend on Method approval and terms.

Official references:

- [Method Credit Scores](https://docs.methodfi.com/2026-03-30/reference/entities/credit-scores/overview)
- [Method Entity Subscriptions](https://docs.methodfi.com/2026-03-30/reference/entities/subscriptions/overview)
- [Method Opal identity verification](https://docs.methodfi.com/opal/identity/overview)

## Optional E*TRADE orders and estimated history

E*TRADE is a narrow, read-only supplement to an E*TRADE brokerage account already synced through Plaid. It does not replace Plaid balances, holdings, or transactions.

1. Obtain a live individual consumer key and secret from the E*TRADE Developer Platform.
2. In ChipDue, open **E\*TRADE data**, save the key and secret, and choose **Start authorization**.
3. Approve access on E*TRADE's own site and paste the displayed verifier into ChipDue within five minutes.
4. Reconnect after the access token expires at midnight Eastern. E*TRADE can also require renewal after two hours without an API request.

ChipDue encrypts the key, secret, request-token secret, and access-token secret per account. It maps an account by its last four characters. Open-order results stay only in browser memory. When estimated history is built, E*TRADE portfolio and up-to-two-year transaction responses are reduced to the fields needed for reconstruction and discarded; only estimated daily values, calculated period contributions, and their provenance are retained inside the account's encrypted payload. Historical closes are requested from Yahoo Finance using only a ticker and date range—never an account identifier, balance, or quantity. Estimates are not E*TRADE-reported performance and can be incomplete for unsupported or unpriced securities. The integration contains no endpoint or code path for placing, changing, previewing, or cancelling a trade.

Official references:

- [E*TRADE Developer Platform: getting started](https://developer.etrade.com/getting-started)
- [E*TRADE authorization API](https://apisb.etrade.com/docs/api/authorization/request_token.html)
- [E*TRADE order API](https://apisb.etrade.com/docs/api/order/api-order-v1.html)
- [E*TRADE portfolio API](https://apisb.etrade.com/docs/api/account/api-portfolio-v1.html)
- [E*TRADE transaction API](https://apisb.etrade.com/docs/api/account/api-transaction-v1.html)

## Where private data lives

In local mode, ChipDue uses the platform application-data directory:

- Linux/WSL: `$XDG_DATA_HOME/carddue`, or `~/.local/share/carddue`
- macOS: `~/Library/Application Support/CardDue`
- Windows: `%LOCALAPPDATA%\CardDue`

These legacy `carddue`/`CardDue` storage names intentionally remain stable after the ChipDue
product rename so existing encrypted databases and keys continue to open without a migration.
The same compatibility rule applies to `CARDDUE_*` environment variables, `carddue_*` database
objects and runtime roles, host-only cookie names, calendar UID domains, and cryptographic context
strings. Changing those identifiers in place could orphan encrypted data or invalidate live state.

In cloud mode, Neon stores encrypted application rows plus non-sensitive operational metadata, account ownership references, keyed session/rate-limit identifiers, an opaque bootstrap claim state when used, keyed Google issuer-and-subject fingerprints, and encrypted per-account Plaid and E*TRADE credentials. Vercel stores the database URL, encryption key, mode-specific authentication values, and Google client secret as sensitive Production environment variables. Keep generated recovery and temporary bootstrap bundles outside every Git checkout with owner-only permissions.

With a private Vercel Blob store connected to Production, **Saved finances** provides read-only access during a Neon outage. It saves an AES-256-GCM encrypted copy of balances, card dates, bonuses, holdings, balance history, and up to 100 recent transactions per account. The first copy saves immediately; later uploads are limited to one per ChipDue account every 24 hours. Dashboard reads, successful financial changes, and scheduled bank syncs attempt a refresh. Changes, including removals, made during that interval appear in the next eligible copy; there is no separate timer, so the displayed capture time can be more than 24 hours old. Unchanged contents do not cause another upload. A failed refresh retains the previous copy and does not restart the interval. Bank credentials are excluded, and the browser keeps displayed financial data only in memory.

Emergency access requires a fresh Google sign-in using an identity learned during a successful normal sign-in after setup. Its separate, revocable one-hour session works without Neon and cannot authorize normal APIs. The copy shows its capture time and each bank's last sync time; it cannot edit records or refresh banks. No copy can be created from an unavailable database. This feature depends on Vercel, Google, and the Blob quota, and does not replace a database recovery backup. See [deployment and recovery](docs/DEPLOY_VERCEL.md#saved-finances-during-a-neon-outage).

The repository ignores common database, environment, export, log, trace, certificate, and backup formats as a second layer of protection. The privacy scanner rejects secrets, personal paths, card numbers, and likely private artifacts. Every Vercel build path uses a committed verified wrapper that refuses checkout environment files and fails if output contains a private-home directory, database, credential-like artifact, source map, private path, configured secret, compact token, or private-key material.

## Development

```sh
npm run ci
```

This runs the privacy audit, formatting and lint checks, type checks, unit tests, and both production build paths. Install the repository hooks before contributing:

```sh
git config core.hooksPath .githooks
npm run privacy:init
```

See [CONTRIBUTING.md](CONTRIBUTING.md), the [publishing checklist](docs/PUBLISHING.md), and [third-party notices](THIRD_PARTY_NOTICES.md). Never copy a live Plaid, E*TRADE, or Google response into a fixture, issue, pull request, screenshot, or log - even after attempting to redact it.

## License

[MIT](LICENSE)
