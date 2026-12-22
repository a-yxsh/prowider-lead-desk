# Lead Desk

A small Next.js and PostgreSQL application for collecting service enquiries and distributing them to providers.

## Run locally

Use Node.js 22 or newer and a PostgreSQL database.

1. Install dependencies with `npm install`.
2. Create a PostgreSQL database named `lead_desk`.
3. Copy `.env.example` to `.env.local` and set `DATABASE_URL` to your database connection string.
4. Run `npm run setup` to create the tables and seed the three services and eight providers.
5. Run `npm run dev` and open [the enquiry form](http://localhost:3000/request-service).
6. Open [the dashboard](http://localhost:3000/dashboard) in another tab. It refreshes every five seconds.

## What is included

- Customer form with validation and duplicate detection.
- Three-provider allocation with persistent rotation, mandatory providers and monthly quotas.
- Pending enquiries when an allocation cannot be completed.
- Dashboard with search, service filter, pagination and automatic updates.
- A pending payment record API.
- A notification queue with a local email simulation and retry command.

## Database design

`services` stores the rotation cursor. `providers` stores quota and active state. `provider_services` records service membership. `enquiries` has a unique constraint on mobile number and service. `assignments` has a composite primary key for each enquiry and provider. `notifications` references assignments, and `payments` stores pending payment requests.

## Allocation and concurrency

Enquiry insertion and allocation run in one transaction. Allocations lock provider rows in ID order before checking the current UTC month's assignment counts. The service cursor is saved in the same transaction. If any mandatory provider is unavailable or there are too few eligible providers, the enquiry stays pending with a reason and no assignments.

Run `npm run retry-allocations` to retry pending enquiries. Run `npm run notifications` to process queued or failed notifications. The notification command prints simulated emails to the terminal. To exercise failure recording locally, run `npm run notifications -- --fail`, then run it again without the flag to retry.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /api/enquiries | Submit name, mobile, city, service (1–3), and description. Returns 201 or 409 for a duplicate. |
| GET | /api/dashboard | Read provider totals and leads. Optional query parameters are search, service and page. |
| POST | /api/subscribe | Create a pending payment with a provider ID in the `provider` field. |

## Deployment

Netlify deployment: [Lead Desk](https://prowider-lead-desk-ayush.netlify.app). The current Netlify project requires sign-in to view. Use sample data only.

For local production builds, run `npm run build` and `npm start`.

For Netlify, import the GitHub repository as a new project. The included `netlify.toml` sets the build command and publish directory. Create a PostgreSQL database, set `DATABASE_URL` in Netlify's environment variables, and run `npm run setup` against that database before using the app. Netlify detects the Next.js application during the build.

The deployed project uses Netlify Database. Its migration lives in `netlify/database/migrations` and is applied during deployment. The application reads `NETLIFY_DB_URL` when `DATABASE_URL` is unset. A CLI deployment can be made with `npx netlify-cli deploy --prod --context production` after linking the project.

See [Netlify's Next.js guide](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/).

## Incomplete assignment items

Payment confirmation, webhook event history and verification, and the protected testing page are not implemented. The pending payment API cannot activate subscriptions. Notification delivery is simulated locally. The dashboard is intended for sample data in a local demonstration. The repository is private. The deployed Netlify project currently requires sign-in.
