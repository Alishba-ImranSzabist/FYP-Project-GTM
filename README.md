# GTM

React (Vite) frontend + Node.js/Express backend + MongoDB. Everything is organised **by feature**.

## Run it

```bash
npm run install:all          # installs root, client and server packages
cp server/.env.example server/.env   # then fill in MONGO_URI and JWT_SECRET
npm run dev                  # starts server (5000) and client (5173) together
```

## Frontend: `client/src`

```
constants/
  colour.js        <- ALL colours (edit here, whole site updates)
  typography.js    <- fonts, sizes, weights
  layout.js        <- radius, shadows, spacing, motion
  routes.js        <- route paths + user roles
  theme.js         <- turns the constants above into CSS variables
Shared_Components/ <- BrandMark, Button, SectionHeading, FormField, Reveal
Features/
  Home/       components/ Hooks/ Pages/ data/ Home.css
  Auth/       components/ Hooks/ Pages/ Services/ Auth.css
  Dashboard/  Pages/
  Campaigns/  components/ Hooks/ Pages/ Services/ Campaigns.css campaignConfig.js campaignForm.js campaignFormat.js
```

Using colours: in CSS `color: var(--color-primary)`, in JS `import { COLORS } from "../constants/colour"`.
Variable name = key in kebab-case: `COLORS.primaryHover` -> `--color-primary-hover`.

## Backend: `server/src`

```
config/       env.js, db.js
middleware/   authMiddleware.js, errorMiddleware.js, validate.js
utils/        ApiError.js, response.js, generateToken.js
features/
  auth/   auth.routes.js, auth.controller.js, auth.service.js, auth.validation.js
  users/  user.model.js, user.routes.js, user.controller.js, user.service.js, user.validation.js
  campaigns/  campaign.constants.js, campaign.model.js, campaign.routes.js, campaign.controller.js, campaign.service.js, campaign.validation.js
```

Add a new feature by creating `features/<name>/` with the same 4–5 files and one line in `app.js`.

## API

| Method | Route | Access |
|---|---|---|
| POST | /api/auth/register | public |
| POST | /api/auth/login | public |
| POST | /api/auth/logout | public |
| GET | /api/auth/me | logged in |
| GET / PATCH | /api/users/me | logged in |
| GET | /api/users | admin only |
| GET / POST | /api/campaigns | business only |
| GET / PATCH / DELETE | /api/campaigns/:id | business only (own campaigns) |
| POST | /api/campaigns/:id/duplicate | business only |

Admin sign-up needs `ADMIN_INVITE_CODE` from `server/.env`.

## Opportunity contact enrichment

Set `APOLLO_API_KEY` and `FULLENRICH_API_KEY` in `server/.env`. The Opportunities
flow keeps contact details found in the original listing with their source. If
the company website is missing, it uses the configured Apify Google Search actor
to find candidates; this adds Apify usage. A clear match is checked for
publicly listed business email addresses and phone numbers on its HTTPS
homepage and same-domain Contact/About/Team pages. Ambiguous website matches
need review, and extracted details retain the page URL as their source.

The email flow checks Apollo first and asks FullEnrich only for a missing work
email. Mobile lookup is a separate user action; FullEnrich charges 10 credits
only when it finds a mobile number. Check FullEnrich's current dashboard pricing
before running bulk lookups.

When a person's full name and the company's official domain are available, the
separate **Find & check email with OpenLeads** action uses OpenLeads' email engine
to search for a published address, generate a domain-informed candidate, and
report its evidence and deliverability tier. Only an OpenLeads `safe` result is
put in the verified email field; `risky` and `bad` candidates stay separate for
review. It cannot infer an identity when the listing contains no person or
company details.

The backend needs Python and the pinned OpenLeads AGPL-3.0-or-later dependency:
run `python -m pip install -r server/requirements-openleads.txt` using the same
interpreter that the server will call. Set `OPENLEADS_PYTHON` in `server/.env`
when that interpreter is not named `python`. OpenLeads may make public
DNS/website checks and use SMTP checks when available; it does not send an email.
The integrated version and source are
available at [OpenLeads commit
fcd1303](https://github.com/Samyrrrrrr990/openleads/tree/fcd130345bb2b1f30aa79f0a7b0315b8102809e0).
Deployments must comply with OpenLeads' AGPL-3.0-or-later terms.
