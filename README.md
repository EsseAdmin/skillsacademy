# SkillsAcademy.ai

A full-stack, multi-tenant "Academy-as-a-Service" platform. Businesses, charities and public
sector organisations sign up on the SkillsAcademy.ai marketing site, choose a design template
and a subscription plan, and get their own branded Moodle-style training academy — with
role-based portals for **Academy Admins**, **Instructors** and **Learners**, plus a
platform-wide **Super Admin** console.

## Tech stack

- **Next.js 16** (App Router, Turbopack, Server Actions) + **React 19** + **TypeScript**
- **Tailwind CSS v4** for styling, with a small hand-written CSS theme for the marketing site
- **PostgreSQL** via the `pg` driver — in production this is **Netlify Database** (a managed
  Postgres service), picked up automatically through `@netlify/database`; for local development
  it's any Postgres instance you point `DATABASE_URL` at
- **JWT sessions in an httpOnly cookie** (via `jose` + `bcryptjs`) for login/logout — one
  session cookie carries the user's role, academy, and tenant slug
- File uploads (Word/PDF/PPT/etc.) are stored in **Netlify Blobs** in production, via
  `src/lib/storage.ts`, and streamed back through an access-controlled API route. Local
  development without the Netlify CLI falls back to local disk under `uploads/` automatically.

> **Node version:** Node.js 20+ (22 recommended — that's what `netlify.toml` pins for
> production builds). Check with `node -v`.

## Getting started

```bash
npm install
```

You'll need a Postgres database for local development — Netlify Database itself is only
reachable from Netlify's own environment. Point `DATABASE_URL` at any Postgres you have running
locally, e.g. in `.env.local`:

```
DATABASE_URL=postgres://postgres:postgres@localhost:5432/skillsacademy_dev
```

Then:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The schema and demo/seed data are created
automatically the first time the server starts (see `instrumentation.ts` → `ensureSeed()`) —
there is no separate migration step to run.

For full local parity including Netlify Blobs (rather than the local-disk fallback), run
`netlify dev` instead of `npm run dev` — the Netlify CLI provisions a local Blobs emulator
automatically.

To build and run in production mode:

```bash
npm run build
npm start
```

### Resetting the data

Demo/seed data lives in the `skillsacademy_dev` Postgres database and, for local dev without
Netlify Blobs, uploaded files in `uploads/`. To wipe the app back to a fresh demo state, drop and
recreate the database and delete the uploads folder:

```bash
psql -c "DROP DATABASE skillsacademy_dev; CREATE DATABASE skillsacademy_dev;"
rm -rf uploads
```

The next server start will recreate the schema and reseed the demo academies automatically.

### Environment variables

For local development, set `DATABASE_URL` in `.env.local` (see above) — everything else has a
working default. For production, see `.env.example` and **[DEPLOYMENT.md](./DEPLOYMENT.md)**;
in short: on Netlify, `NETLIFY_DB_URL` is injected automatically once Netlify Database is
provisioned and linked, and Netlify Blobs needs no configuration at all — you only need to set
`AUTH_SECRET` to a random value yourself.

`ANTHROPIC_API_KEY` is optional — set it to enable "Generate with AI" (see below); everything
else works identically without it.

## Deploying to production

See **[DEPLOYMENT.md](./DEPLOYMENT.md)** for a full walkthrough of deploying this app to
[Netlify](https://netlify.com), including provisioning Netlify Database + Blobs and pointing a
custom domain at it, using the included `netlify.toml`.

## Private Super Admin portal

The platform owner's console is not part of the public site: no public page links to it, and on the live site it answers
only at an address that only you know.

- **Secret address** — set the Netlify environment variable `SUPER_ADMIN_PATH` to one word of 8–64 letters, numbers, `-` or `_`
  (for example `/owner-7k3m9x2q`, make up your own) and redeploy. The portal is then at `https://skillacademies.ai/owner-7k3m9x2q`
  (bookmark it), and `/super-admin` — and any other guess — shows a plain "not found" to everybody. Pages carry `noindex`, and
  the sign-in page links nowhere public. Without the variable (local development, tests) the portal stays at `/super-admin`.
  A badly formed value is ignored (never a lock-out) and flagged on **System check → Platform Admin security**.
- **Two-step sign-in** — after the password, a 6-digit code is emailed to the Super Admin's address (valid 10 minutes, 5 tries, one use,
  a pause between emails, at most 6 per hour; only a keyed hash is stored). It needs email to work (`RESEND_API_KEY`); in production
  without that key sign-in stays password-only and System check says so, switching on by itself once email works.
- **Where the code goes** — to the address saved in Super Admin -> Platform Settings -> "Sign-in code email" (set to
  `profaramini@gmail.com` the first time this version runs (a database that had been moved to `ardavan.amini@essesystems.co.uk` in Pass 93 is moved back once); changing it needs the current password and both the new and the old address
  are emailed). If none is saved, `SUPER_ADMIN_CODE_EMAIL` (Netlify) is used, then the Super Admin account's own email. The saved
  address wins over the Netlify setting.
- **If you are locked out** — set `SUPER_ADMIN_2FA=off` in Netlify and redeploy to skip the code (remove it afterwards), and check
  your secret address in `SUPER_ADMIN_PATH`. `SUPER_ADMIN_2FA=on` forces the code even without an email key (tests).
- Everything inside the code builds links with `saHref()` (`lib/superAdminPath.ts`); the routes themselves still live in
  `app/super-admin/` and `proxy.ts` rewrites the secret address onto them.
- Tests: `npm run test:portal` (address helpers + code rules) and `scripts/portal-e2e.mjs` (browser, app started with
  `SUPER_ADMIN_PATH=/owner-7k3m9x2q SUPER_ADMIN_2FA=on`).

## Complimentary (free) academies — Super Admin only

Super Admin → Academies → each academy has **Make this academy free (complimentary access)**. Choose **No end date** or **Until a
date** (end of that day; must be in the future, within 10 years), add an optional private note, and press **Grant free access**.
It can be changed or removed at any time.

- While active the academy sees a green "complimentary access" banner instead of trial/payment prompts, the Billing page says
  there is nothing to pay, and the subscribe / switch-plan sections are hidden and refused server-side. The plan you set for it
  still decides its limits (courses, learners, AI), and only the Super Admin can change that plan while access is free.
- It is separate from Stripe: nothing at Stripe is created, changed or cancelled (a live paid subscription must be cancelled in
  Stripe separately — the card warns about this). When a dated period ends the academy simply falls back to its normal
  trial / subscribe state; no scheduled job is involved.
- The Super Admin overview counts these academies under **Complimentary** and leaves them out of Est. MRR and the trial figures.
- Data: `academies.is_complimentary`, `complimentary_until` (NULL = no end), `complimentary_note`, `complimentary_granted_at`;
  rules in `lib/complimentary.ts`; actions `grantComplimentary` / `revokeComplimentary` in `lib/actions/superadmin.ts` (Super Admin
  session required). Tests: `npm run test:complimentary` and `scripts/complimentary-e2e.mjs`.

## Demo accounts

### Platform Super Admin

Manage every academy, edit subscription plans/pricing, and toggle platform-wide settings at
`/super-admin` (locally) — or, on the live site, at the **secret address** you choose (see below).

- Email: `superadmin@skillsacademy.ai`
- Password: `SuperAdmin123!`

### Demo academies

Three seeded academies show off each sector and template. Every seeded user's password is
**`Password123!`**.

| Academy | Sector | URL | Admin | Instructor | Learner |
|---|---|---|---|---|---|
| Brightwave Consulting | Business | `/a/brightwave/login` | admin@brightwave.example | instructor@brightwave.example | learner@brightwave.example |
| Riverside Community Trust | Charity | `/a/riverside/login` | admin@riverside.example | instructor@riverside.example | learner@riverside.example |
| Northgate Council | Public sector | `/a/northgate/login` | admin@northgate.example | instructor@northgate.example | learner@northgate.example |

You can also create a brand new academy from scratch at `/signup` — it walks through
organisation details, a design template, a subscription plan, and creates your admin account,
all with a free trial (14 days by default — the Super Admin sets it under Subscription Plans).

## Free trial length

The trial is a per-plan setting (Super Admin → Subscription Plans → "Trial days"), with an "Apply to all
plans" box for changing every plan at once (0 = no trial). The homepage hero, stat, pricing cards and steps,
and the sign-up page all read it from the plans (`lib/trial.ts`) — nothing public hard-codes a number of
days. Plans with different lengths show a range ("7–14 day free trial"). Academies already on a trial keep
the end date they were given at sign-up.

## Cancelling and deleting an academy

An academy admin can open Billing → "Cancel subscription & delete academy". That, in order: switches off
Stripe renewals (`cancel_at_period_end`, so no further payment is ever taken — if Stripe can't confirm
this, nothing is recorded and the admin is told to retry); records the request; emails
**academyadmin@essesystems.co.uk** (always), every super admin and any addresses in the optional
`PLATFORM_ADMIN_EMAIL` env var (comma-separated) with the academy name, who cancelled, their email, the
academy's contact email, plan, learner/course counts, reason and the archive time; and sends the admin a
receipt.

**24 hours later the academy is archived automatically**: it is soft-deleted (hidden from learners and
staff, data kept, restorable from Super Admin → Academies → Deleted academies, where it is labelled
"Archived after cancellation") and any live Stripe subscription is ended. A Netlify scheduled function
(`netlify/functions/archive-cancelled.mjs`, every hour) calls `/api/cron/archive-cancelled`, which is
protected by a token derived from `AUTH_SECRET` (or `CRON_SECRET` if set). As a safety net, loading the
Super Admin dashboard/Academies page or submitting another cancellation also archives anything overdue.
Archiving sends a second email to the same people. The admin can withdraw the request before the
archive (it cancels the scheduled archive and turns billing back on); a Super Admin can also press Delete
Academy at any time, and permanent deletion stays a manual step. While a request is pending, checkout and the
billing portal are blocked, and the Stripe webhook switches renewals off again if someone resumes the
subscription elsewhere.

## Academy languages and learning journeys

**Languages.** Every academy has a language — English, French, Spanish, German or Portuguese (Brazilian) — chosen on the first step of
the sign-up wizard and changeable by the academy admin under Settings → Academy language. It decides the
wording of everything *learners* see: the public home page and course pages, sign-in / register /
password-reset / verify-email pages and their error messages, the learner portal (menu, dashboard,
catalogue, certificates, enrolment, checkout, course page) and the emails sent to learners and new staff.
It is also the language the AI writes in, for sign-up and "Generate with AI" plans and every module the AI
builds (PowerPoint, Word, SCORM, video scripts, text lessons, content-agent drafts), for admins and
instructors alike. Admin and instructor screens stay in English. The message tables are in `lib/i18n/`
(`en.ts` is the source of truth; `fr.ts`, `es.ts`, `de.ts`, `pt.ts` must have exactly the same keys, which the
compiler and `npm run test:languages-journeys` both check). The French, Spanish, German and Portuguese texts are
machine-written first drafts: have a native speaker read them before launch. Still English in every
language: the quiz, SCORM, lesson and activity players, the trial banner, certificate PDFs, and text the
admin or instructor typed themselves.

**Pictures.** Admins and instructors can upload a picture for each course (course page → "Course page image")
and each module (Modules Library → Edit content → picture); both appear on the public site and learner
pages.

**Learning journeys.** Admins and instructors build "metro map" journeys under Learning Journeys
(`/a/[slug]/admin/journeys`, `/a/[slug]/instructor/journeys`). A journey has *pathways* (coloured lines — one
per career route or persona, e.g. "Aspiring Headteacher") and *stations* (a course, a module or a
free-form activity with an optional web link). Put stations on a pathway in order; a station on several
pathways is an interchange. The map is drawn automatically (`lib/journeyLayout.ts`) and updates live in the
builder. A new journey is a draft: use **Add to home page** on the journeys list (or tick the box in the builder and save) and it appears as "Discover your learning journey": learners
click or tap a station (or tab to it and press Enter) to see its description, the pathways it is on and a
link. A course or module station only links when that course is published, and activity links must be
http(s). Admins can edit every journey in their academy; instructors only their own and only link courses
and modules they own or teach. Tables: `learning_journeys`, `journey_lines`, `journey_stations`,
`journey_stops` (erased with the academy).

## Editing the SkillsAcademy.ai home page (Super Admin → Home page)

The platform's own public home page (`/`) is data, not code. The super admin edits it at `/super-admin/home-editor`:

- **Sections** — a list the super admin can reorder, hide, copy, delete and add to. Types: Hero, Cards grid, Text + picture/list, Columns with bullet lists, Numbered steps, Pricing (live from Subscription Plans — only its wording is editable), Picture banner, Text block and Call-to-action band. Every heading, paragraph, button label and link is editable; sections have a background tone and some a layout choice (cards per row, picture left/right, list style).
- **Pictures** — upload (PNG/JPG/GIF/WebP/SVG ≤4MB, content-sniffed) or **✨ Draw with AI** (people-and-business scene in the page's colours, SVG rebuilt through the allow-list). Pictures are stored as `marketing/<key>` and served from `/api/marketing-image/<key>` with `nosniff` and a sandbox CSP; only names the editor generated can be fetched.
- **Company logos on cards** — each card in a Cards grid has an optional **Company logo** (Add / Replace / Remove, same upload rules as pictures: PNG/JPG/GIF/WebP/SVG ≤4MB) plus the company name read out for screen readers. The logo is shown beside the card's icon, above its title, at most 40px high × 150px wide (a card with a logo but no icon shows just the logo). Cards without a logo look exactly as before, and a page saved before this option is stored unchanged (`logo`/`logoAlt` exist only when a logo is set). Logos are pictures, so an AI rewrite never changes them (`mergeWording` keeps each card's own logo, matching by position or title). Tests: `scripts/marketing-page-test.ts` (sanitiser, markup, rewrite) and `scripts/card-logo-e2e.mjs` (browser).
- **Colours, menu, footer, search text** — the main and accent colours, the logo wording, menu links, button labels, footer text/links and the page title/description (the "Colours, menu & footer" item). The navigation and footer are shared with the sign-up and log-in pages.
- **Draft → preview → publish** — edits are saved as a private draft (`marketing_pages.draft_json`); the Preview tab shows the draft in an iframe (desktop or phone width) from `/super-admin/home-editor/preview`; nothing is public until **Publish**. Every publish is kept in `marketing_page_versions` (newest 20); an earlier version, the original built-in design, or the live page can be loaded back as the draft ("More ▾").
- **✨ AI rewrite** — per section: describe the change, review the proposed wording (old vs new), and accept or discard. A rewrite changes wording only — never links, pictures, layout, visibility or the section's id (`mergeWording`). Not metered per academy; needs `ANTHROPIC_API_KEY`.
- **Placeholders** — `{trial}`, `{trialDays}`, `{planCount}`, `{planNames}`, `{academyCount}`, `{year}` and `{{#trial}}…{{else}}…{{/trial}}` keep the page's numbers and trial wording live. The built-in content uses them, so the unedited page looks exactly as before.
- **Safety** — everything the browser or the AI sends is rebuilt by `sanitizePage()` (`lib/marketingPage.ts`): unknown section types dropped, lengths and counts clamped, links limited to `/path`, `#anchor`, `https://` and `mailto:`, picture names to the editor's own pattern, colours to `#rrggbb`. Text is always rendered as text, never HTML. All actions require the super admin session.

Tests: `npm run test:schema-race` (8 instances starting at once), `npm run test:marketing-page` (sanitiser, tokens, markup, AI wording guard, draft/publish/history) and `npm run e2e:home-editor` (browser, with a fake Anthropic server on :4021; start the app with `ANTHROPIC_API_KEY=sk-ant-fake ANTHROPIC_BASE_URL=http://localhost:4021`).

## Designing an academy's public page (Academy admin → Page designer)

Every academy admin can redesign their academy's public page (`/a/<slug>`) under **Page designer** — on every plan, including during the trial. Instructors and learners can't.

- **Sections**: the same builder as the platform home page (hero, text, picture banner, cards, text + picture/list, columns, steps, call-to-action) plus video, news posts, "what you'll learn", the **course list** and **learning journeys** as movable sections. Each can be reordered, hidden, copied, deleted and given its own background colour and `#anchor`.
- **Look**: the academy's own main/second/accent colours and page background (blank = follow the Branding template), heading and body fonts from a short list of fonts every device has, menu links and style, footer text, links and style, and a search title/description. The "Powered by SkillsAcademy.ai" line always stays.
- **Draft → preview → publish**: changes are a private draft (`academy_pages.draft_json`); the Preview tab shows it at `/a/<slug>/admin/designer/preview` (admin only). Publish makes it live and keeps the newest 20 versions (`academy_page_versions`) so one can be brought back. "Take the designed page down" returns to the original simple page.
- **Until the first publish** visitors keep seeing the original simple page. The designer's first draft is built from the academy's current headline, tagline, Academy Site sections (pictures are copied) and its courses and journeys.
- **AI help**: rewrite a section's wording (shown as a proposal; changes wording only, never links, pictures, colours or layout) and draw a picture. Both count against the academy's monthly AI allowance (`withAiMeter`).
- **Safety**: everything is rebuilt by `sanitizeAcademyPage()` (`lib/academyPage.ts`): links limited to `/path`, `#anchor`, `https://` and `mailto:`, videos to `https://`, colours to `#rrggbb`, fonts to the list, pictures to files the designer stored under the academy's own folder (`academy-pages/<academyId>/…`, served from `/api/academy-page-image/<slug>/<name>` with `nosniff` and a sandbox CSP).
- Tests: `npm run test:academy-page` (data, rendering, deletion) and `npm run e2e:academy-designer` (browser; fake Anthropic on :4022).

## Branding agent (Academy admin → Branding)

Drop in a logo or any brand image (PNG, JPG, GIF, WebP or SVG) at the top of the Branding page. The agent proposes a look, shows a live preview of the portal, and changes nothing until **Apply** is pressed; **Undo** puts everything back.

- **Reading the picture.** The browser opens the file (so every format works, SVG included) and sends only a small PNG preview (`components/BrandingAgent.tsx`). The server accepts only a real, small PNG (`lib/brandImage.ts`: magic bytes, size read from the header before decoding, ≤2MB, ≤1600px, ≤2M pixels), then measures the exact colours from the pixels (`lib/brandPalette.ts`: binning, merging, transparent pixels ignored, shades under 1% dropped).
- **Choosing roles.** With AI, Claude looks at the picture next to the measured colours and picks primary / secondary / accent, a heading font and a name (`lib/aiBranding.ts`, forced tool call, counted against the academy's monthly AI allowance). Everything it returns is sanitised (`sanitizeBrandProposal`): colours must be valid hex and are snapped to the measured ones, the primary must carry white text (WCAG AA), the three roles must differ, the font must be on the list, the name is stripped of markup. Without AI (not configured, allowance used up, timeout or error) the same decision is made by rules (`fallbackBrand`) and the admin is told why.
- **Applying** (`lib/actions/brandingAgent.ts`, admin only): creates a custom template for the academy and switches to it (max 25 custom templates), and, if ticked, saves the picture as the logo (≤2MB, content-sniffed; ticked by default only when there is no logo yet). The previous template and logo file are kept until Undo is used or never; Undo restores both and removes what Apply made (only this academy's own template and `academy-logos/<academyId>/…` files can be touched).
- 30 analyses per hour per academy. Heading fonts are stored with the template, as for hand-made templates, but the portals do not load web fonts today, so the font choice shows in the preview and is saved without changing the portal's typeface.
- Tests: `npm run test:branding-agent` (unit), `npm run e2e:branding-agent` (browser, fake Anthropic API on :4022; `BRAND_TEST_NO_AI=1` against an app without a key).

## Engagement analytics (Academy admin → Analytics)

Academy admins get reports on how learners use their courses and modules (`lib/analytics.ts`, pages under
`app/a/[slug]/admin/analytics`):

- **Overview & courses** - learners, active learners, new enrolments, modules completed, average progress, quiz attempts
  and pass rate, certificates, learners who have gone quiet; two trend charts (daily up to 90 days, weekly beyond) and a
  per-course table. Time range: 7 / 30 / 90 days, 12 months, all time.
- **Course drill-down** - for each module in course order, how many learners completed it (the "where do people drop off"
  bar, with the biggest drop-off flagged) plus quiz average / pass rate, and every learner in the course with progress and last activity.
- **Modules** - completion rate per module, "needs attention" first, searchable and paged.
- **Learners** - Active / Inactive / Not started / Finished, searchable and paged. *Inactive* = an unfinished course and nothing
  done for 14 days.
- **CSV export** of every report (`/a/<slug>/admin/analytics/export?report=courses|modules|learners|course:<id>`), academy admins of
  that academy only; cells that look like spreadsheet formulas are defused.
- **Weekly email** every Monday 08:00 UTC (`netlify/functions/weekly-digest.mjs` -> `/api/cron/weekly-digest`): at most one per
  academy every 6 days, can be switched off on the Analytics page, and an admin can email themselves a copy at any time.

Test: `npm run test:analytics`.

## Speed notes

Pages batch their database lookups (no query per row), the schema setup is skipped on cold starts when it is unchanged
(`schema_version` hash), and common list/foreign-key columns are indexed. `scripts/perf/` has a profiling harness
(`pg-profile.cjs`, `perf-seed.sql`, `perf-audit.mjs`). Uploads of documents and videos are limited to 4MB because Netlify caps
request bodies at about 6MB; bigger files should be linked.

## Modules with sections (Academy admin and Instructor → Modules)

"Add an activity or resource" → **Module with sections** creates a module that opens with three default sections - *Training Session*,
*Activities* and *Further Learning & Resources* (`DEFAULT_SECTION_TITLES` in `lib/queries.ts`). On **Manage sections & content**
(`/a/<slug>/{admin|instructor}/sections/<moduleId>`, `components/ModuleSectionsPage.tsx`) staff rename sections, add their own, reorder
or delete them, and use **Add an activity or resource** inside a section (the same picker, minus "Module with sections") to create
files, links, pages, videos, quizzes, SCORM, assignments, forums and so on there. Items can be edited, moved up/down, moved to another
section of the same module, or deleted.

How it's stored: `module_sections` (id, module_id, title, order_index) and three new `modules` columns - `parent_module_id`,
`section_id`, `item_order`. An item in a section is an ordinary module row (so every activity type, file download, quiz, SCORM and
grading code keeps working) that is *not* in `course_modules`: the course lists only the container. Items are hidden from the module
library, the "assign existing module" menu, module analytics and the AI agent's module list.

Rules worth knowing:
- Access (`lib/moduleAccess.ts`): a learner reaches an item when enrolled (paid/free) in a course that lists its container;
  an instructor manages an item when they manage the container; other academies can't see either.
- Completion (`lib/progress.ts`): items complete like any module; the container completes automatically when every item is complete,
  and an empty container can be marked complete by hand. Course progress and the certificate check count only the course's own
  modules (`completedCourseModules`), so items never inflate progress; analytics "module completions" and per-learner counts ignore items.
- Deleting a section deletes its items (with their stored files); deleting the module deletes everything inside it (`lib/moduleCleanup.ts`).
- Learners see the sections as collapsible groups; sections with no items are hidden. Existing modules are unchanged (no migration).
- Not covered yet: per-item analytics, dragging items between modules, and sections for the AI module builder (it still creates flat modules).
- Tests: `npm run test:sections` (26 checks) and `node scripts/sections-e2e.mjs` (browser walk-through as admin and learner).

## Help assistant (Academy admin, every admin page)

A floating **Help** button opens a chat that answers "how do I...?" and "why isn't... showing?" (`lib/aiHelp.ts`,
`lib/helpGuide.ts`, `components/HelpAgent.tsx`). It is **read-only**: it answers from a hand-written platform guide plus a small
snapshot of the academy (counts and states, no personal data) and links to the right admin page - links are chosen by name and
built by the server, never written by the model. Questions are recorded as `ai_usage` rows with source `help` but do **not** use
the plan's monthly AI allowance; they have a separate limit of 40 per academy per 24 hours. Without an `ANTHROPIC_API_KEY`
(or once the daily limit is hit, or if the model fails) it falls back to the built-in guide, so it always answers.
Set `ANTHROPIC_HELP_MODEL` to run the assistant on a cheaper/faster model than the content features. Test: `npm run test:help`.

## Course payments (payment links)

SkillsAcademy.ai **does not take payments for courses**. An academy that wants to charge does it on its own website or payment system,
and each course has two optional fields (course page → edit course): **Price shown** (£, so learners see what it costs; 0 = free) and
**Payment link** (a https page on the academy's own site, `courses.payment_url`, validated with `safeHttpUrl(..., { httpsOnly: true })`).

- A course "needs payment" when it has a price or a link (`lib/coursePayment.ts`). Learners can't self-enrol: Enrol/Buy lead to
  `/learner/checkout/<course>`, an information page with a *Go to the payment page* button (opens the academy's link in a new tab) and a
  note that the academy gives access after payment. With no link it asks the learner to contact the academy.
- After the learner pays, the academy adds them from the course page or **People**; courses with a payment get that enrolment marked paid.
- A course made free again lets any waiting learner straight in. Refunds, receipts and invoices are the academy's own business.
- The earlier Stripe Connect integration, the *Course payments* menu item, the Connect webhook and the dashboard Revenue figure have been
  removed. The platform's own subscription billing (Billing page, Stripe) is unchanged.

## Course types, levels and AI pictures

Every course belongs to one of three types; the academy home page groups its courses into one section per type (`#self-paced`, `#certification`, `#instructor-led`):

1. **Self-paced Training** (`SELF_PACED`) — the default; every course that existed before this change.
2. **Certification Pathways** (`CERTIFICATION`).
3. **Instructor-led courses and training** (`INSTRUCTOR_LED`).

- **Switching types on and off** — on the admin *and* instructor Courses page a "Course types" card has an On/Off button per type (stored in `academies.enabled_course_types`). A type that is off is hidden from the public home page, the learner catalogue and the public course page (404), and new enrolment/checkout is refused; nothing is deleted and learners who already enrolled keep access.
- **Course card** — one card (`components/CourseCard.tsx`) is used on the home page, learner catalogue and admin/instructor lists: picture with price pill, type, title, description, and `Level • N modules • H hr`. The module count is automatic; hours come from the course's own "Hours of study" field, else the sum of its modules' study minutes (an untimed module counts as 10 minutes). The public course page shows the same line plus level and minutes on each module.
- **Setting them** — Course type / Level / Hours of study are on the create and edit course forms (`?type=SELF_PACED|CERTIFICATION|INSTRUCTOR_LED` pre-selects the type). The Module Library has a "Study time (minutes)" field per module.
- **AI-designed pictures** — "Design a picture with AI" on a course page and on each module (Module Library). Claude draws an SVG (`lib/aiIllustration.ts`), it is rebuilt through an allow-list (`lib/svgSafe.ts`: no scripts, links, text, images or styles) and stored exactly like an uploaded picture. "Generate with AI" academies get a drawn cover for each new course automatically as best-effort jobs in the build queue; if a drawing fails or there is no API key the topic-matched default picture stays. Each drawing counts as one AI call against the plan's monthly allowance.
- AI-generated plans include each course's type, level and study hours. Pictures are **illustrated people and business scenes** (colleagues at a desk, a trainer with a group, a team around a laptop) rather than abstract shapes; the fast `claude-haiku-4-5` model draws them (override with `ANTHROPIC_IMAGE_MODEL`).

Tests: `npm run test:course-types` (helpers, SVG sanitiser, plan fields, picture jobs with a fake drawer) and `npm run e2e:course-types` (browser test against a running app).

## What's implemented

- **Marketing site** (`/`) — adapted from the supplied design (navy/gold, Playfair-style
  headings), with live pricing pulled from the database so changes made by the Super Admin
  show up immediately.
- **Self-serve academy signup** (`/signup`) — a 4-step wizard: organisation details → design
  template → subscription plan → admin account. Creates the tenant, the first Academy Admin,
  and starts the free trial. Step 1 has an optional "Describe your academy" AI panel
  (requires `ANTHROPIC_API_KEY` — hidden entirely if it isn't set) that turns a sentence or two
  into a draft name, colour theme, headline, tagline and a starter list of **courses** (never modules)
  for the admin to review before continuing through the same steps as a manual signup. The last step
  also takes an optional **company logo** (PNG/JPG/GIF/WebP/SVG, ≤2MB) that is shown on the academy page.
- **Content agent** (`/a/[slug]/admin/content-agent` and `/a/[slug]/instructor/content-agent`) —
  one prompt box for admins and instructors: say which course and which modules, in which
  format ("a PowerPoint on evacuation procedures with an exercise sheet, a SCORM quiz and a Word
  handout on giving feedback"). The agent plans the request (`lib/contentAgent.ts`, tool
  `plan_modules`), then **creates the modules straight away** — no review step — as ordinary
  modules in the chosen course: PowerPoint (`.pptx`, optional companion Word exercise sheet), Word
  (`.docx`), SCORM 1.2 lesson with a self-check quiz, video script, or a full written lesson. All
  content is meant to be usable as it stands: these builds are **strict** — complete AI-written
  content or nothing; there are no placeholder drafts. If a file can't be written the module is not
  added, the progress panel says why and offers **Try again**. If the course or request is unclear the
  agent asks one question instead of guessing. Web links are never invented: a link module needs an
  address typed in the request. The plan is re-validated server-side: allowed courses only
  (instructors: courses they created or teach), at most 8 generated files per request
  (`MAX_AGENT_COST`). The files are built one short step at a time in the browser-driven build queue
  (`lib/aiBuildJobs.ts`), each with a drawn picture. Every AI call is counted per academy per calendar
  month against a **plan cap** (`subscription_plans.ai_monthly_limit`, editable in Super Admin →
  Subscription Plans; blank uses the defaults 30 / 150 / 600 for starter / growth / enterprise, 50 for
  any other plan). The older "improve this module" review queue (drafts, Approve / Reject / Restore)
  remains on the same page for existing drafts. Usage shows on the agent page and, per academy, in Super
  Admin → Academies. Tests: `npm run test:content-agent`, `npm run e2e:content-agent`, `npm run test:ai-agent`.
- **Activities and resources** (Module Library → “+ Add an activity or resource”) — a Moodle-style
  picker (search, All / Activities / Resources / Starred tabs, favourites) for admins and instructors.
  Besides the existing Text, URL, File, Video, Live session, Quiz and SCORM it adds **Page** (headings,
  lists, bold, links), **Book** (chapters), **Folder** (several files), **Text and media area** (image,
  audio or video inline), **Assignment** (text and/or file hand-in; the instructor grades it and can
  reopen it), **Choice** (poll with optional results), **Forum** (topics and replies; staff can hide
  posts), **Glossary** (searchable terms) and **Lesson** (pages with questions checked on the server).
  Activities complete a learner's module when they hand in / vote / post / finish; resources use
  “Mark complete”. Everything is scoped to the academy in the session, and instructors only manage
  modules they created, are assigned to, or that sit in a course they teach. Uploads are limited to
  5MB per save and an allow-list of file types. Tests: `npm run test:activities`.
- **Generate with AI** (`/a/[slug]/admin/ai-generate`) — the same AI generator, available any
  time to an existing academy's admin. Describes a colour theme and/or courses in plain language,
  previews the result, and — only on explicit approval — adds a new custom colour template (optionally
  switching to it) and **new courses only** (title, description, type, level, hours and a drawn cover
  picture). It never writes modules, lessons, About text or homepage sections: the admin or instructors
  add modules by hand or with the Content agent. Never deletes or overwrites anything already there.
- **System check (Super Admin → System check)** — shows whether email and card payments are really
  working, without needing hosting logs: whether `RESEND_API_KEY` is set, whether the sender domain
  is verified in Resend, a **Send a test email** button (to your own address, showing Resend's exact
  answer), Stripe's own view of the account (can it take payments, what it still needs), every plan's
  price with a warning for anything under Stripe's **30p minimum**, a **Test checkout** button per
  plan that shows Stripe's exact refusal, and a rolling log of recent email/Stripe successes and
  failures (`integration_events`). Plans priced between 1p and 29p are refused in Subscription Plans
  because Stripe can't charge them and every checkout for them would fail.
- **AI-generated rich module content** (now produced by the Content agent, not by plan generation) — each module is given a format, and
  the agent builds real content for it (`src/lib/aiModuleBuild.ts`): **PowerPoint**
  (AI-written slides with speaker notes -> a genuine `.pptx`, `src/lib/generators/pptx.ts`),
  **Word** (a lesson handout -> a genuine `.docx`), **SCORM** (a short interactive lesson with a
  self-check quiz -> a valid SCORM 1.2 package that runs in the built-in player and reports
  pass/complete like any uploaded package), **video** and **web links**. Ask for formats in the
  prompt ("a PowerPoint for each lesson, a Word handout, one interactive SCORM lesson") or let the
  AI pick. The AI can't make video, so a video module comes with a drafted script and the admin
  adds the real video (YouTube/Vimeo/`.mp4` link or a small upload) via Edit content. Links are
  **never invented**: a URL/video module only gets a link if the admin typed that exact address
  in their request; otherwise it's created empty, ready for a link to be pasted in. Generated
  files are ordinary modules afterwards — download them, edit them in Office, upload replacements.
  **By default every module is a PowerPoint deck, and each deck also gets a companion Word
  "Exercises" document** (4-6 practical activities plus a reflection, added as a second module
  right after it, e.g. "Grip and stance" then "Grip and stance — Exercises"). Both files are
  written by parallel AI calls, so a module takes about as long as one call. A plan is limited to
  8 AI-built files (`MAX_RICH_MODULES`), i.e. 4 modules with both a deck and exercises — the
  outline prompt asks for at most 4 modules; any beyond the cap, or anything that fails/times
  out, falls back to a clearly-marked text draft (a failed exercises sheet is simply skipped)
  rather than failing the whole plan. Run the dashboard's Generate with AI tool again to add more.
- **Video modules** — a new `VIDEO` module type: paste a YouTube, Vimeo or direct `.mp4/.webm`
  link (embed URLs are rebuilt from the validated video id, `src/lib/videoModule.ts`), or upload
  a small file (4MB max — Netlify's request-size limit) that plays inline with HTTP Range
  support. Anything bigger should be hosted on YouTube/Vimeo and linked.
- **Multi-tenant routing** — every academy lives under `/a/[slug]/...`; a `proxy.ts`
  (Next.js 16's renamed `middleware.ts`) guards `admin`/`instructor`/`learner` routes based on
  the signed session cookie.
- **Design templates** — 5 seeded templates (colour palette + typographic style); Academy
  Admins can switch templates any time from Branding, and the whole portal re-themes via CSS
  variables.
- **Academy Admin portal** — dashboard, course management, people management (add/suspend/
  remove instructors & learners, with plan-based seat limits enforced), branding, billing, and
  academy settings.
- **Academy Site** (`/a/[slug]/admin/site`) — a visual editor for the academy's public homepage.
  The homepage is deliberately minimal: the **headline**, the **tagline** and the published
  **courses** (one section per course type, each course a card with picture, level • modules • hours, and
  price). Nothing else appears by default. The business **logo** (PNG/JPG/GIF/WebP/SVG, ≤2MB) can be
  uploaded at sign-up or here; it shows in the header on a white chip and is served from
  `/api/academy-logo/[slug]`. Anything more is an optional **section** the admin adds under "Homepage
  content → Add a section" and orders with the arrows: **Text** (e.g. About us), **What you'll learn**
  (check-marked points, one per line), **Image**, **Video** and **News**; sections can be hidden and
  shown again. Academies that already had an About text or "What you'll learn" points keep them as
  *hidden* sections (one-time migration, `academies.home_sections_migrated`), so nothing is lost and
  nothing reappears unasked. Learning journeys are shown on the page only for academies that publish
  one. No contact email is shown anywhere on the page. A live preview sits under the form and the page
  can be Published/Unpublished with one click; unpublished academies show a simple "coming soon"
  placeholder instead of a 404. Tests: `npm run test:home-migration`, `npm run e2e:content-agent`.
- **Pictures for courses and modules** — admins and instructors can upload a picture for any course
  (course edit page) and any module (Modules page → Edit content → Module picture); PNG/JPG/GIF/WebP/SVG,
  ≤3MB, content-sniffed, served from `/api/courses/[id]/cover` and `/api/modules/[id]/image` (public only
  for published courses of a published academy). With no picture (and no emoji chosen) a default
  illustration matched to the title/category is shown instead — psychology → brain, counselling/leadership →
  conversation, business → chart, code, health, law/compliance, science, language, else a graduation cap
  (`lib/courseArt.ts` picks, `components/CourseArt.tsx` draws them in the academy's colours).
- **Course page** (`/a/[slug]/courses/[id]`) — a hero with breadcrumb, title, description, a cover image
  (optional; uploaded on the course edit page along with a free-text "Estimated" time) and two buttons:
  **Start Learning** and **Enrol**. For a signed-in learner: Start Learning opens the course (enrolling
  them first if needed; paid courses go to checkout) and Enrol enrols / goes to checkout (shows
  "✓ Enrolled" once done). Visitors are sent to sign in (Start Learning) or create an account (Enrol)
  and returned to the course afterwards via a validated `?next=` (see `lib/nextPath.ts`).
- **Instructor portal** — create courses, create modules (text / URL / video / uploaded file / SCORM), assign
  modules to one or more courses, add learners, and enrol them directly.
- **Course & module assignment** — academy admins and instructors can assign learners directly
  to a course (from the course page, the instructor's Learners page, or the admin People page),
  and can designate which instructor(s) are teaching a course or own a given module (from the
  course page, the Module Library, or the admin People page). Instructor assignment is
  organisational/reporting only — every instructor in an academy keeps full access to all of
  that academy's courses and modules regardless of assignment.
- **Learner portal** — browse the course catalog, enrol in free courses, buy paid courses
  through a simulated checkout, view/download module content, and mark modules complete
  (with a per-course progress bar).
- **Course & module model** — a course has many modules (via a join table, so a module can be
  reused across courses); each module is TEXT, URL, or an uploaded FILE (Word, PDF, PPT,
  or any document type).
- **Payments** — academy subscription billing runs through **real Stripe Checkout**
  (`src/lib/actions/billing.ts`): academy admins pay by card via Stripe's own hosted checkout
  page, subscription status and invoices update automatically via a signed webhook
  (`src/app/api/webhooks/stripe/route.ts`), and admins can update their card or view invoices
  through Stripe's Billing Portal. Money collected goes into the platform owner's own Stripe
  balance and pays out to their real business bank account on whatever schedule (e.g. monthly)
  is set in the Stripe Dashboard — see `DEPLOYMENT.md` and the Super Admin → Payouts page. This
  app never asks for or stores card numbers or bank account details itself. Without a
  `STRIPE_SECRET_KEY` configured, billing surfaces show a clear "not set up yet" message
  instead of erroring, which is the state this ships in by default. Course purchases
  (`src/lib/actions/learning.ts#checkoutCourse`) still use a **simulated** checkout (any
  card number/expiry/CVC in the right shape "succeeds") rather than real Stripe — the data
  model already supports wiring that up the same way if needed later.
- **Super Admin console** (`/super-admin`) — platform-wide dashboard (MRR estimate, trials
  ending soon), full academy list with delete/restore and inline plan/template/status editing,
  full CRUD on subscription plans (pricing, trial length, seat limits, feature bullets shown
  on the marketing site), and platform feature toggles. Deleting an academy is a soft delete —
  it disappears from the main list and from learners/admins but stays recoverable in a
  collapsed "Deleted academies" section, where it can either be restored or erased for good
  ("Delete Permanently", only offered on already-deleted academies, with an in-browser
  confirmation first) — permanent deletion removes the academy and everything it owns
  (courses, modules, enrollments, users, payments, etc.) from the database for good.
- **Auth** — every role (Super Admin, Academy Admin, Instructor, Learner) has its own login
  and logout, backed by bcrypt-hashed passwords and a signed JWT session cookie. Every new
  account, at every entry point (academy signup, an admin adding an instructor/learner, a
  learner self-registering), has its email address checked for a real, deliverable-looking
  domain via a DNS mail-record lookup (`src/lib/emailValidation.ts`) — not just a format regex
  — so obviously fake or mistyped addresses are rejected before an account is ever created.
  "Forgot your password?" on the login page works the same way for every role — Academy Admin,
  Instructor, and Learner all share one tenant login page and one reset-link flow
  (`src/lib/actions/passwordReset.ts`). When an academy admin adds a new instructor or learner
  from the People page, they can either email that person a "set your password" link (the
  default) or set the person's initial password themselves right there on the form, to hand
  over directly instead.
- **Academy sign-up needs a verified email, a telephone number and an address** — step 4 ("Your Account") asks for
  telephone and a structured postal address (all required except address line 2), and the creator must prove they
  control the email address *before* the academy can be created: **Send verification code** emails a 6-digit code (15 minutes,
  5 wrong tries, 30 s between requests, 5 codes an hour per address, 20 an hour per connection), they type it back, and the
  wizard holds a signed one-time proof that the server checks and uses up just before creating the academy
  (`lib/signupEmail.ts`, `lib/actions/signupEmail.ts`, table `signup_email_codes` with keyed hashes only; phone/address rules
  in `lib/contactDetails.ts`, saved in `academies.contact_phone` and `address_*`, shown on Super Admin → Academies and in the
  cancellation email). The admin account is created already verified, so no separate link is sent. For tests, start the app with
  `SIGNUP_CODE_WITHOUT_MAIL=1` and no `RESEND_API_KEY` and the code is read from the debug email file
  (`scripts/helpers/signup-account.mjs`). Tests: `npm run test:contact-details`, `npm run test:signup-verify`.

**Company name and Account Settings.** Step 4 of sign-up has an optional *Company name*. Academy admin → *Account Settings* (`/a/<slug>/admin/account`)
lets the admin update company name, their own name, the academy name, sign-in email, telephone and address. A changed email is saved only after the
admin types back a 6-digit code emailed to the NEW address (same code machinery as sign-up, `lib/actions/account.ts`); on success the academy's contact
email follows if it was the admin's address, the session cookie is reissued, and the old address is told. Test: `npm run test:account-settings`
(start the app with `SIGNUP_CODE_WITHOUT_MAIL=1` and no mail key).
- **Cancelling needs a reason** — the Billing → Cancel form and `requestCancellation` refuse an empty reason or one under 10
  characters (`lib/cancellationReason.ts`).
- **Email verification (everyone else)** — every other new tenant account (an admin adding an instructor/learner, a learner
  self-registering) is emailed a
  confirmation link. Clicking it is optional, not a login gate — it isn't checked anywhere in
  the login flow (`src/lib/actions/auth.ts#tenantLogin`, `src/lib/emailVerification.ts`), so
  everyone can log in (and is logged straight in at signup/registration) regardless of whether
  they've verified. Clicking a "set your password" welcome link (above) or a "reset your
  password" link also counts as verifying, since it already proves the person controls the
  inbox — only an admin-set-password account (where nothing else is emailed) gets a dedicated
  verification-only email. The link logs the person straight into their portal on success
  (`/a/[slug]/verify-email/confirm`), and anyone can request a fresh one from
  `/a/[slug]/verify-email`. Accounts that already existed before this feature shipped are
  grandfathered in as verified automatically (see the migration comment in `src/lib/db.ts`), and
  seeded demo accounts are pre-verified the same way — though none of that matters for logging
  in any more, since verification is purely optional now. This uses the same
  `RESEND_API_KEY`-backed email sending as password reset, so it's worth confirming that's set
  in production (see DEPLOYMENT.md) for the verification and password-reset/welcome emails to
  actually go out — without it, those emails only ever appear in server logs, but nobody is
  blocked from using the app either way.

## Project structure

```
src/
  app/
    (marketing)/         # Public marketing site + signup wizard (shares navy/gold theme)
    a/[slug]/             # Tenant-scoped routes: login, admin/*, instructor/*, learner/*
    super-admin/          # Platform admin console
    api/files/[moduleId]/ # Access-controlled file download endpoint
  components/              # Shared UI: PortalShell, forms, course/module views
  lib/
    db.ts                  # Postgres connection pool (pg) + schema, Netlify Database aware
    storage.ts               # File storage: Netlify Blobs in production, local-disk fallback for dev
    queries.ts              # Typed async data-access layer (no ORM)
    seed.ts                  # Idempotent demo-data seeding
    auth.ts / authz.ts        # Session cookies + route/role guards
    actions/                   # All Server Actions (mutations), grouped by feature
```

## Known limitations (by design, given the brief)

- Course purchases (as opposed to academy subscription billing, which is real Stripe) are
  still simulated, not wired to a real processor — see above.
- Netlify Database and Netlify Blobs are both managed services with usage limits on the free
  tier (300 monthly credits) — see `DEPLOYMENT.md` for what to watch as the academy grows.
- AI-generated PowerPoint/Word/SCORM content is a solid first draft written from a short module
  outline, not a substitute for subject-matter review — check facts (especially anything
  regulatory or safety-related) before publishing. Generated SCORM is a simple single-SCO
  lesson + multiple-choice check, not an Articulate-style authored course. Text modules from a
  plan are still outlines only.
- Netlify cuts any request off at about 30 seconds, so AI content is built in steps: applying
  a plan saves the theme/homepage/courses at once and queues every module (`ai_build_jobs`);
  the admin's browser then builds one module per short request (`components/PlanBuildProgress`,
  `lib/aiBuildJobs.ts`) with a progress bar, also after sign-up. Closing the page pauses it and
  it resumes on the dashboard. A module whose AI call doesn't fit its step becomes a text draft
  (the admin is told how many); failed modules can be retried from the progress card.
- Direct video uploads are capped at 4MB (serverless request limit); use a YouTube/Vimeo/`.mp4`
  link for real videos.


## Security and speed review (pass 50)

**Security.** Sign-in is throttled (`lib/rateLimit.ts`, table `auth_attempts`): 8 failed attempts per account and 100 per
visitor address in 15 minutes lock that account/address out for the rest of the window; the Super Admin sign-in allows 5 per
account and 15 per address. Password-reset emails are capped at 3 per address and 10 per visitor an hour, learner self-sign-up at
60 and academy sign-up at 10 per visitor address an hour. A missing account takes as long to answer as a wrong password.
Session cookies are pinned to HS256 and are re-checked against the database (cached for 30 seconds per server instance): a
deactivated account, or one whose password has changed or been reset, is signed out everywhere. The logout redirect only goes to
paths on this site. Password-reset and verification emails no longer build their links from an unchecked `Host` header.
The course share (Open Graph) image upload accepts only real PNG/JPG/GIF/WebP pictures under 5MB (it used to store any file,
including web pages, under its own name and serve it from our address) and the route only serves picture types with
`nosniff` and a sandboxing CSP. Every response now carries HSTS, `X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`,
Referrer-Policy, Permissions-Policy and COOP headers and `X-Powered-By` is removed (`next.config.ts`). Next.js was upgraded to
16.4.6 (critical advisory) and other vulnerable packages updated. **Set `AUTH_SECRET`**: without it a public key signs sessions;
the Super Admin System check page shows a red warning when it is missing. `npm run test:security` (browser) covers all of this.
Still open: `pptxgenjs` (via `image-size`) has a denial-of-service advisory with no stable fix; SCORM packages run on the same
address as the app (needed for the SCORM API) so only trusted instructors should upload them.

**Script policy (pass 66).** Every page response carries a Content-Security-Policy with a fresh per-request nonce (`proxy.ts`, `lib/csp.ts`): `script-src 'self' 'nonce-…' 'strict-dynamic'`, `script-src-attr 'none'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'self'`. Next.js stamps the nonce on its own scripts, so only those (and what they load) can run: an inline script or `onclick` attribute that gets into a page is refused by the browser. This needs every page rendered per request (the root layout is `force-dynamic`). API routes are not pages and keep their own sandbox policies; SCORM packages are separate documents and run as before. Back-out switch without a code change: set `CSP_SCRIPTS=report-only` (browser only logs violations) or `CSP_SCRIPTS=off` in Netlify. The cached marketing pages share one nonce for the 60 seconds the CDN keeps them. `npm run test:csp` covers it.

**Speed.** The platform home and sign-up/log-in pages now make 3 database queries instead of about 9 (shared per-request loaders,
and an academy count instead of loading every academy); academy home pages run their lookups in parallel and read the page design
once; new index on `users(academy_id, lower(email))` for sign-in.


## Terms & Conditions (pass 51)

Creating an academy now has five steps: Organisation, Design Template, Plan, Your Account and **Terms & Conditions**. Step 5 shows
the terms in a scrollable box, enables the tick box once the end has been reached, and only then enables **Create My Academy**.
The server refuses a sign-up without the tick or with an out-of-date version, and stores the accepted version, time and email on
the academy (`terms_version`, `terms_accepted_at`, `terms_accepted_by`, shown on Super Admin → Academies). The same text is public
at `/terms`. The wording lives in `lib/terms.ts` (England and Wales law; platform terms for organisations, including AI features,
payments by learners, UK GDPR controller/processor terms and the sub-processor list). **It is a draft: have a solicitor review it.**
Fill in the company details with `TERMS_COMPANY_NAME`, `TERMS_COMPANY_NUMBER`, `TERMS_COMPANY_ADDRESS` and `TERMS_CONTACT_EMAIL`
(optional `TERMS_EFFECTIVE_DATE`); until then the page shows bracketed placeholders and a draft notice, and the System check page
flags it. When the wording changes, bump `TERMS_VERSION`. Tests: `npm run test:terms` and `npm run test:terms-e2e`.


## Removed: SEO & Marketing (academy admin)

The academy admin's *SEO & Marketing* section (per-course search titles/descriptions, share images, structured data, UTM links, social-post and ad copy, plan-tier gating) and the per-academy `sitemap.xml` were removed. Public course pages now use an automatic title/description. The old `courses.seo_*` columns stay in existing databases, unused. The page designer's "Page title / Description" and the Super Admin Home editor are unchanged.


## Learners who register themselves must verify their email

A learner who creates their own account (`/a/<slug>/register`) is signed in but held on a "verify your email" page (`/a/<slug>/verify-email?needed=1`)
until they click the link we email them (valid 24 hours, "send me a new link" button: one a minute, five an hour). Until then every learner page,
server action and file/SCORM/submission route refuses them (`requireTenantSession` in `lib/authz.ts`, `lib/learnerAccess.ts`). The link remembers the
course they were heading for. Only accounts flagged `users.self_registered = 1` are held back: learners added by an admin, and anyone registered before
this rule, are not. Test: `npm run test:learner-verify` (start the app with no mail key, on a seeded database).


## Super Admin: change password

Super Admin → Platform Settings → *Change password*. Two proofs are needed: the **current password** (typed again, it is checked when the code is requested and again at the moment of change)
and a **6-digit code emailed to the owner's inbox** (same inbox as the sign-in code, 10 minutes, 5 tries, single use, a "password" code never works as a sign-in code and vice versa).
The new password must be 12+ characters with a letter and a number, differ from the old one and not contain the email name. On success every other signed-in session is signed
out (within 30 seconds, the normal session re-check) and a notice goes to the owner. Wrong current passwords are throttled (5 per 15 minutes). If email is not set up (no mail key on a live site),
the form says so rather than changing the password without the code. Test: `npm run test:superadmin-password` (fresh seeded database, `SUPER_ADMIN_2FA=on`, no mail key).


## Emailing learners and promoting courses

**Email learners** (`/a/<slug>/admin/messages`, `/a/<slug>/instructor/messages`): an academy admin writes to everyone in the academy or to the learners on one course; an instructor
only to the learners on courses they teach (`agentCoursesFor`). Each learner gets a personal email (first name, the sender's name, an unsubscribe link); replies go to the sender (`reply_to`).
"Send a test to me" first; sending is a two-step click; each send (up to 300 recipients, 10 sends an hour per person) is kept in `learner_messages` as the sent history.
Never emailed: unverified self-registered learners, inactive learners, other academies. Whole-academy emails and promotions also skip learners who unsubscribed (`users.email_unsubscribed_at`);
a course email still reaches them because it is about a course they are on. The unsubscribe link (`/a/<slug>/unsubscribe`) is signed per learner and asks for a click, so mail scanners can't trigger it.

**Promote** (`/a/<slug>/admin/promote`): a public link for each course and module with optional campaign tags (`utm_source/medium/campaign`), a downloadable QR code (`/api/a/<slug>/qr`, admin only,
built from a course id, not a general QR maker), and "email this course" to learners who aren't on it (with a button to the tagged course page). Public course pages have share buttons
(Facebook, LinkedIn, X, WhatsApp, email, copy link; no third-party scripts) and each module has an anchor (`#module-<id>`).
Tests: `npm run test:learner-mail` (runs its own fake mail server; start the app with `RESEND_API_KEY=re_fake RESEND_API_URL=http://localhost:4021/emails SUPER_ADMIN_2FA=off` on a seeded database).
Note: academies are responsible for having a lawful basis to email their learners; promotions are limited to people already in the academy and always carry an unsubscribe link.

**Plan gating.** The marketing tools (the Promote page, QR codes, promotion emails and the share buttons on public course pages) are included in the **Growth** and **Enterprise** plans only
(`lib/planFeatures.ts`). On Starter the Promote page shows an upgrade prompt, and the promotion send, the QR route and the share buttons are refused or hidden by the server as well. Emailing learners
(Email learners) stays available on every plan. To add or remove a plan, change `PROMOTION_PLANS` in that file.


## Content agent: reliability and interactive content (pass 68)

**Why files used to fail.** A whole slide deck or lesson was requested in one AI answer. A model needs 25–40 seconds to write that, but a build step has about 20 seconds
(the host cuts a request off at roughly 30), so long modules timed out — and every failure was shown as the same sentence. Now (`lib/aiModuleContent.ts`):

- A module is written as an **outline call** (a few seconds) followed by **small calls that write its parts at the same time** (3 slides, 2 sections, 2 lesson pages, …; at most 4 at once). Wall time is the outline plus the
  slowest part, however long the module is. All calls of one module count as **one AI action** (`meteredGroup` in `lib/aiUsage.ts`).
- Answers cut off at the length limit (`stop_reason: max_tokens`) are **errors, not half a module**; an empty or unusable answer is an error too.
- A brief failure — the service is busy (429) or briefly down (5xx) — is retried once inside the step; a timeout or unusable answer puts the job back in the queue up to **`MAX_AUTO_RETRIES` (2)** times before it is reported.
- The message the person sees now says **what actually went wrong** (`lib/aiFailure.ts`): too slow, answer cut off, AI service busy / unavailable, AI account out of credit, API key not accepted, model not available, request refused. The technical detail
  (HTTP status, error type) goes to the server log as `[ai] Build job … failed: …` — look there (Netlify → Logs → Functions) if a file keeps failing.
- `STEP_BUDGET_MS` is 22 s (was 21 s).

**Interactive content.** Ask the content agent for an animation, a story, flashcards, a matching game or a click-to-explore page ("make a branching story about handling a complaint") and it builds one as a **SCORM module** that plays in the normal lesson player:

| Format | What the learner does | Completes when | Score |
|---|---|---|---|
| Branching story (`STORY`) | reads a scenario and makes decisions, sees the consequences, gets an ending and a recap of their choices; can play again | an ending is reached | 100 / 70 / 40 for a good / mixed / poor ending |
| Animated explainer (`ANIMATION`) | watches scenes with moving steps, cycles, timelines, comparisons and counters; play/pause/back/next | the last scene has been seen | — |
| Flashcards (`FLASHCARDS`) | flips cards, marks "got it" or "practise again" (those come back) | every card is known | % known first time |
| Matching game (`MATCHING`) | pairs terms with meanings | every pair is matched | reduced by mistakes |
| Click-to-explore (`EXPLORE`) | opens topic cards one by one | every topic has been opened | 100 |

The AI only supplies **text and choices from fixed lists** (a mood, a kind of animation, an emoji); the pages come from our own templates (`lib/generators/interactive.ts`), so no AI-written code ever runs in a learner's browser, hostile text can't close the script tag
(`<` is escaped in the embedded data and everything is placed with `textContent`), pages respect "reduce motion", work on phones and are keyboard-usable. Stories are validated as a graph (`sanitizeStory`): unreachable scenes and choices that lead nowhere are dropped,
dead ends become endings, and every scene can reach an ending, so a learner can never be stuck. Interactive modules count as one generation each toward the request's cap of 8 and get a study time (6–12 minutes).
Tests: `npm run test:interactive` (unit + real-browser playing of all five formats against a fake SCORM LMS; seeded database) and `node scripts/content-agent-e2e.mjs` (whole flow in the app; needs a fresh seeded database and the fake AI server settings in that file's header).

**Follow-up (pass 69): "The AI ran out of room".** On the live model some interactive files (animation, story plan, explore page…) were cut off at their length limit. Every step now has twice the room it had (`TOKEN_HEADROOM` in `lib/aiModuleContent.ts`; the limit is only a ceiling, so nothing extra is paid for shorter answers), a call that still runs out is retried once inside the step with ~1.7× more room, and the prompts ask for concise text.

## AI allowance per academy (pass 70)

Each academy's monthly allowance of AI actions (content agent, branding agent, generators…) normally comes from its plan (Starter 30, Growth 150, Enterprise 600, or the number set on the plan under Super Admin → Plans).
Super Admin → Academies now has **"AI actions per month for this academy"** on every academy card: type a number to give that academy its own allowance (higher or lower than its plan), or leave it blank to use the plan's.
It applies straight away to new and existing academies (`academies.ai_limit_override`, NULL for all existing ones), the card shows "(custom)" next to the usage, and the academy's own pages show the new number. `0` blocks AI for that academy.
The cap is still enforced atomically when an action is reserved (`lib/aiUsage.ts`). Tests: `scripts/ai-agent-test.ts` (rules) and `npm run e2e:ai-limit` (Super Admin screen; app with `SUPER_ADMIN_2FA=off`, fresh seeded database).

## Re-ordering courses and modules (pass 71)

- **Modules in a course** (Academy Admin and Instructor → Courses → a course → Modules): each module has ↑ / ↓ buttons. The order is what learners see on the course page. Existing courses work as they are: the first time the order is changed it is rewritten as 1, 2, 3… (this also tidies old gaps and ties). Modules with sections already had their own move controls inside *Manage sections & content*.
- **Courses in an academy** (Academy Admin and Instructor → Courses): each course card has "↑ Earlier / ↓ Later". The courses are listed in groups by course type, so a course swaps places with its neighbour of the same type; the order is used on the Courses page, the public home page, the learner catalogue and the page designer preview. A new course still goes to the top.
- **Existing academies** keep exactly the order they have today (newest first): the schema adds `courses.sort_order` and numbers every academy's courses once in that order (`UPDATE … row_number()` in `lib/db.ts`, which only touches academies whose courses are all still 0, so it is safe to re-run). Order logic is in `lib/ordering.ts`; actions are `moveCourse` and `moveCourseModule` (`lib/actions/courses.ts`).
- Tests: `scripts/ordering-test.ts` (rules, stored order, migration backfill) and `node scripts/ordering-e2e.mjs` (browser: admin moves, public home, learner catalogue and course page, permissions, phone width; app on :3200, fresh seeded database).


## Digital Human tutor (pass 73)

> **Removed in pass 76.** Replaced by the Avatar studio below; this section is kept as history only. The old `tutor_*` tables are left in the database, unused.

A one-to-one tutor for **instructor-led** and **certification** courses, shown as an animated presenter that speaks and listens. Claude is the brain; the presenter is a face and a voice.

- **Learners** see "Your one-to-one tutor" at the top of the course page (only on those two course types, only once the academy has switched it on, only for learners enrolled and not awaiting payment). They can **talk** (browser speech recognition) or **type**, and the replies are **spoken** (the browser's own voices; mute button; works without a microphone or speaker). Modes: **Teach me**, **Quiz and coach me**, and on certification courses **Certification practice** (mock questions, honest readiness feedback; it never says anyone has passed or is certified and can't issue certificates). Ending a session shows the learner a short summary.
- **Teaches only from the course.** `lib/tutorCorpus.ts` builds numbered study notes from the course's modules (lesson text, PowerPoint and Word files, page/book/glossary activities, section contents, and only the *topics* a quiz asks about, never its answers). The prompt (`lib/tutorAi.ts`) says to answer only from those notes, to say when something isn't covered (the learner sees "This isn't covered in your course") and steer back, to treat notes and learner text as data (not instructions), to keep answers short and spoken-style, and to name the module to revisit (shown as a link to that module on the page). Replies come through a forced tool call (`tutor_reply`), so what the page receives is validated data: text cleaned of markdown/tags, an emotion (drives the avatar's face), module numbers that must exist, and an understanding level.
- **Session summaries for instructors.** When a session ends the tutor writes a short note (what was covered, struggles, strengths, next step, and for certification courses a readiness verdict). Instructors (Tutor sessions) and admins (Digital tutor) see the note, **never the conversation**; transcripts are kept only to run the session and are deleted after 30 days. A learner who closes the page without ending the session leaves a session with no summary.
- **Academy admin → Digital tutor.** Switch on (off for every existing academy until the admin does it), tutor name, one of four stock presenters, or the academy's own picture (PNG/JPG/WebP ≤2MB, with a confirmation that the academy has the right to use it; nothing clones a real person's likeness), the tutor-time bar, session summaries, and the optional video service.
- **Photoreal video (pluggable).** `lib/tutorProvider.ts` defines `AvatarProvider` (start a speech job; report pending / ready with an https video address / failed). **D-ID** is implemented (talks API: text in, video out, using the academy's own D-ID key and presenter picture). Add UNITH, HeyGen, Tavus… by writing one more object and adding it to `PROVIDERS`. The academy's key is stored encrypted (`lib/secretBox.ts`, AES-256-GCM keyed from `AUTH_SECRET`; entering `AUTH_SECRET` anew means re-entering keys) and used only on the server; the service address is fixed in code (`TUTOR_DID_BASE_URL` only for tests), so an admin can't point the server at an address of their choosing; the video text always comes from our own record of what the tutor said, one video per reply; a video address that isn't https is never passed on. If the video is slow or the service fails, the built-in presenter speaks the reply instead.
- **Its own allowance: tutor minutes.** Separate from AI actions, so learners chatting never use up what an admin needs to build courses. Plan figure (Starter 60, Growth 300, Enterprise 1200, other plans 60; editable on each plan: "Tutor minutes per month"), with a Super Admin override per academy (Super Admin → Academies → "Digital tutor minutes per month", blank = the plan's; existing academies unchanged). Time is counted per answered message: the time since the learner's last message, at least 20 s and at most 3 minutes (a walk-away isn't charged); a failed AI call is refunded. A single learner can use at most an hour a day. Sessions idle for 30 minutes end; 120 messages per session; one message at a time. The reservation is a single SQL statement (`lib/tutorStore.ts`).
- Model: the same Anthropic key as everything else (`ANTHROPIC_API_KEY`), optionally a different model for the tutor with `ANTHROPIC_TUTOR_MODEL`.
- Where: `lib/tutor.ts` (pure rules), `lib/tutorStore.ts` (database), `lib/tutorService.ts` (session rules), `lib/tutorAi.ts`, `lib/tutorCorpus.ts`, `lib/tutorProvider.ts`, `lib/actions/tutor.ts`, `components/TutorPanel.tsx` + `TutorAvatar.tsx`, pages `admin/tutor` and `instructor/tutor`, public picture route `api/tutor-image/[slug]`, wording in all five languages (`tutor_*` in `lib/i18n`).
- Tests: `npm run test:tutor` (82+ checks; fake Anthropic on :4041 and fake avatar service on :4042) and `npm run e2e:tutor` (real browser, 103 checks since pass 74; fake Anthropic :4051 and avatar service :4052; start the app as described at the top of `scripts/tutor-e2e.mjs`; a stand-in for the browser's speech engines is injected).
- Not verifiable without accounts: the live D-ID service (tested only against a simulation of its documented API), and the real quality of the browser voices and microphone on each device.
- Privacy note for academies: speech recognition is the learner's browser's own (Chrome and Edge send the audio to their vendor's speech service; Safari and Firefox behave differently), and the platform never receives the audio, only the text. Typing always works. A photoreal video service receives the tutor's replies (not the learner's words) and the presenter picture.

## Photo avatars: real photos that talk, with no outside service (pass 74)

> **Removed in pass 76.** Replaced by the Avatar studio below; this section is kept as history only. The old `tutor_*` tables are left in the database, unused.

The tutor can now be a **real photograph** that talks, blinks and nods in the learner's browser. Nothing is sent to any avatar service and nothing is paid for; the illustrated presenters remain as a fallback, and the D-ID adapter from pass 73 stays as an optional advanced upgrade.

- **What it actually is.** An *animated photograph*, not generated video: the photo is drawn on a canvas (`components/PhotoAvatar.tsx`); the lower face is moved down to open the jaw (with a dark mouth cavity, teeth and tongue drawn in), a skin-coloured lid blinks over each eye, and the head sways and nods a little (more when speaking, tilted while listening, tinted by the tutor's emotion). It looks best with a front-facing, evenly lit photo with the mouth closed, and the movement is deliberately small. It will not look like filmed video.
- **How the mouth follows the words.** `lib/avatarAnimation.ts`: text becomes one mouth shape per letter (lips closed for b/m/p, round for o/u/w, wide for a, stretched for i/e); a `MouthDriver` plays them in time with speech and re-aligns to the real position whenever the browser reports a word boundary, and follows the clock (about 15 characters a second, adjusted for speed) on voices that give no events. Pure functions, covered by `scripts/avatar-test.ts`.
- **Setting a photo up.** The photo has to be told where the face is: a *calibration* of five points (both eyes, both mouth corners, the chin) plus a square crop (zoom and centre). `components/FaceCalibrator.tsx` is a drag-the-dots editor (keyboard accessible) with a live preview, "Try it talking" and "Hold the mouth open". The points are stored as numbers on the photo (`tutor_photos.calib_json`); `sanitizeCalibration` falls back to a standard layout if they make no sense, so a bad calibration can't draw nonsense. There is no automatic face detection (no model is shipped), so the dots are placed by hand; it takes about a minute per photo.
- **Photos.** `tutor_photos` (`academy_id` empty = the platform library). **Super Admin → Tutor photos**: add up to 12 at a time (PNG/JPG/WebP, 4MB each, up to 60 in the library) with a confirmation that the platform holds the rights and a note on where they come from; they start **off** and only appear to academies after the Super Admin has set the face up and switched them on; switching one off sends academies using it back to an illustrated presenter, deleting one clears it everywhere. **Academy admins and instructors** can each add the academy's *own* photo (up to 12, with the same rights confirmation; usable immediately) and set it up. A photo is public at `/api/tutor-photo/<id>` (the learner's browser fetches it; a switched-off library photo is hidden from everyone except the Super Admin; served `nosniff` with a restrictive CSP), and the academy's chosen photo is at `/api/tutor-image/<slug>` for the optional video service. `resolvePhoto` is the one rule: a library photo must be on, an academy photo must belong to that academy. Pictures uploaded in pass 73 are migrated to the academy's own photos once.
- **Voices.** Each tutor has a voice setting: gender (the photo's gender is the default), a starting character (Warm, Clear, Bright, Deep), pitch (0.6 to 1.5), speed (0.7 to 1.3) and optionally a named voice. Voices are the *learner's browser's own*, so the picker lists the voices on the device you are using; a saved voice another device lacks falls back to the best match in the academy's language and gender (`chooseVoice`, matching well-known voice names, since browsers don't say a voice's gender). "Hear this voice" previews it.
- **Who can change what.** Look and voice (name, photo or illustration, voice, own photos): Academy Admin **and instructors** (their *Digital tutor* page). Switching the tutor on, the tutor-time allowance and the optional video service key: Academy Admin only. Super Admin: the photo library and the per-academy minutes.
- **Where.** `lib/avatarAnimation.ts`, `lib/tutorPhotos.ts`, `lib/actions/tutorPhotos.ts`, `components/{PhotoAvatar,FaceCalibrator,VoicePicker,TutorLookForm,TutorLookSection,TutorPhotoSetup}.tsx`, pages `admin|instructor/tutor/photo/[id]` and `super-admin/tutor-photos[/id]`.
- **Tests.** `npm run test:avatar` (calibration, crop, lip-sync, blinking, head movement, voice rules, the photo library, the migration) and the extended `npm run e2e:tutor` (uploads, dragging the dots, keyboard moves, measuring that the jaw really moves in the canvas pixels and that the eyes blink, voice choice reaching the speech engine, the instructor and Super Admin flows, hiding switched-off photos, deleting).
- **Not shipped, and not verifiable here.** *No real photos are included*: the library starts empty, and has to be filled with photos you are licensed to use or have consent for (a licensed stock set, or your own staff). The tests use a synthetic drawn face; the look on real photographs of real faces (hair, glasses, beards, a smile) could not be checked from the build environment, and some photos will look better than others. The real quality of device voices varies by device.

## Talking lessons: a built-in "AI tutor video" maker (pass 75)

> **Removed in pass 76.** Replaced by the Avatar studio below; this section is kept as history only. The old `tutor_*` tables are left in the database, unused.

The academy's own version of tools like VEED's AI Tutor (pick an avatar, paste a script, choose a voice, get a talking lesson), with **no avatar, voice or video service**. It is a new activity type, **Talking lesson**, in the normal "Add an activity or resource" picker (admins and instructors).

- **What staff do.** Choose who presents it: the academy's Digital tutor (default), a library photo, one of the academy's own photos, or an illustrated presenter; optionally a different voice for this lesson (the same voice picker as the tutor). Write the script as scenes (title and text; up to 40 scenes, 2,000 characters a scene, 15,000 in all, about 25 minutes spoken), or paste a finished script and split it at blank lines (`# Heading` names a scene), or **draft it with AI**: topic, audience, length and optional notes ("teach only from these") in, scenes out, placed in the editor for the author to read and change, with an Undo. A live preview plays exactly what learners will get.
- **What learners get.** `components/TalkingLessonPlayer.tsx`: the photo (or illustrated presenter) reads the script one sentence at a time with the browser's voice, the mouth follows the words (the Pass 74 engine), with captions, a progress bar, scene buttons, pause/resume, speed (0.75 to 1.5), mute and captions switches. A browser without a speech engine, or muted, runs it as timed captions. Reaching the end marks the module complete (a talking lesson is an auto-complete activity). The learner page is `/a/<slug>/learner/activity/<moduleId>`, like the other activities.
- **Settings.** Stored in `modules.config_json` as `{ scenes, look, voice, captions }` (`lib/talkingLesson.ts`: parsing, cleaning and limits; everything is cleaned on the way in and out). The look is `""` (the academy's tutor), `photo:<id>` or `presenter:<key>`; `lib/talkingLessonService.ts` applies the tutor's photo rule (a library photo must be on, an academy photo must belong to that academy; saving a lesson with a photo the academy can't use is refused, and a photo that is later deleted or switched off falls back to the tutor's look). The tutor's own course notes include a talking lesson's scenes.
- **AI use.** The draft is one AI action from the academy's monthly allowance (`source: generate`, label "Talking lesson script", `lib/aiLessonScript.ts`), refused with the usual allowance message at the cap. The learner never calls the AI: playing a lesson costs nothing.
- **Where.** `lib/talkingLesson.ts`, `lib/aiLessonScript.ts`, `lib/talkingLessonService.ts`, `lib/tutorLooks.ts`, `lib/talkingLabels.ts` (words in all five languages: `tl_*` and `act_TALKING_LESSON` in `lib/i18n`), `lib/actions/talkingLessons.ts` (the editor's face list and AI draft), `finishTalkingLessonAction` in `lib/actions/activityLearner.ts`, `components/{TalkingLessonFields,TalkingLessonPlayer,TalkingLessonLearner,LookTiles}.tsx`, hooks in `lib/activities.ts` and `lib/actions/activities.ts`.
- **Tests.** `npm run test:talking-lesson` (45 checks: script and sentence rules, stored settings, pasting, the AI draft against a fake model, face and voice rules, cross-academy safety) and `npm run e2e:talking-lesson` (46 checks in a real browser: the picker, scenes, paste, AI draft and its failure and allowance paths, face and voice choice, preview, saving, editing, the learner playing, pausing, jumping, speed, mute, captions, completion, a browser with no speech, falling back when the photo is deleted, instructors, refusing another academy's photo, and no cross-academy access).
- **Honest limits.** *There is no video file.* The lesson is played live in the learner's browser (animated photo plus the device's voice), so it can't be downloaded, shared outside the academy or posted to social media; producing an MP4 would need a rendering and speech service or a heavy self-hosted engine, which this deliberately avoids. The voice is each device's own voice and sounds different on different devices. As with the tutor, photos look best front-facing with a closed mouth, and the real-photo look was only checked with a drawn test face. The AI draft is a draft: it can be wrong, and the author is told to read it before saving. The preview uses the author's own device voice. The editor's list of faces is fetched when the form opens (one call per talking lesson shown on the library page).

## Avatar studio: rendered talking presenters (pass 76)

Replaces the Digital tutor, photo avatars and talking lessons. Presenters are a photo plus a voice; a script becomes a real **MP4** of that presenter speaking, made by **your own render worker** (`worker/`, see `worker/README.md`), with no third-party avatar service. Inspired by Synthesia and VEED, at an honest smaller scale.

- **Staff** (Academy Admin and instructors, menu **Avatar studio**): create presenters (platform photo or own upload, with a rights tick), write or AI-draft a script (split into scenes), place a session on a course intro or a module, press Render. **Generate a session for every module** drafts and queues one per module (modules with too little text are skipped). Course tab: switch on **Ask the presenter**.
- **Learners:** the video plays on the course page (intro) or in the module, with chapters and a transcript. With Ask the presenter on, they type a question; the answer comes from the course notes only (AI forced tool call, notes and question treated as data), shown as text at once and then as a short clip. 20 questions a day; clips deleted after 30 days. Only enrolled, non-unpaid learners and staff can fetch videos.
- **Minutes:** `subscription_plans.tutor_monthly_minutes` / `academies.tutor_minutes_override` now mean **avatar video minutes** (defaults 10 / 60 / 300). Usage is booked from the real rendered duration; queued jobs are reserved. Script drafting is one AI action; answers are not metered.
- **Render pipeline:** queue in Postgres (`avatar_jobs`, atomic `SKIP LOCKED` claim, stale after 10 min, 3 attempts); worker token `sa_avw_...` (hash stored; the Super Admin "Avatar engine" page that made them was removed in pass 82, the worker API stays for existing videos). Video bytes are stored in Postgres in 4 MiB parts and served with HTTP Range (`/api/avatar-video/[id]`).
- **Where:** `lib/avatar{Rules,Store,Service,Ai,Corpus,Photos,WorkerAuth,LearnerData}.ts`, `lib/actions/avatar{,Learner}.ts`, `app/api/avatar-{worker,video,photo}`, `components/Avatar*.tsx`, `AskPresenter.tsx`, pages `admin|instructor/avatar`.
- **Tests:** `npm run test:avatar` (126 checks), `npm run test:avatar-worker` (15), `npm run e2e:avatar` (retired in pass 78 with the studio screens it drove).
- **Honest limits.** Only the demo engines were run here; no GPU model was exercised, so real lip-sync quality is unverified. Ask-the-presenter is a text answer followed by a short rendered clip, not streaming live video. No library photos ship; the platform library starts empty. Storage in Postgres suits modest volume; move to object storage and a CDN for scale.

## Real-human avatars (Anam) in the Avatar studio (pass 77)

Pass 76's photo-and-GPU-worker presenters looked like a demo. Pass 77 adds a **library of real-human avatars** provided by [Anam](https://anam.ai), which academy staff pick, name and assign to a course or module. The own-worker path is kept (under "Advanced" in the studio) but is no longer the main one.

- **Lessons (pre-rendered).** A session of a library presenter is rendered once by Anam's Avatar Videos API (the scene texts become one script; titles are not spoken) and plays for every learner. The job lives in the same `avatar_jobs` queue (`provider = 'anam'`, `provider_ref` = Anam's video id). `lib/avatarAnam.ts` `advanceAnamJobs` submits queued jobs (Idempotency-Key = job id; "no free slot" leaves the job queued), polls the ones in flight and finishes them. It is driven by the studio's status poll and by `netlify/functions/avatar-sync.mjs` (every minute) calling `/api/avatar-sync` with the same bearer token as the other scheduled functions. The video stays on Anam; `/api/avatar-video/[id]` streams it with Range support (never handing out Anam's one-hour link), after the usual access check. Scene chapter times are **estimated** from how much each scene says (Anam doesn't report them).
- **Live Q&A.** With *Learners can ask the presenter questions* on, the learner page shows **Talk to the presenter** (`components/LiveAvatar.tsx`, `@anam-ai/js-sdk` loaded only on click). The server mints a one-use, 2-minute session token (`lib/anamApi.ts`; the API key never reaches a browser) for an inline persona with `llmId: CUSTOMER_CLIENT_V1`, so **our** server writes every answer from the course notes (`answerLive` -> `lib/avatarLive.ts` -> `answerQuestion`) and the browser only passes it to `talk()`. Limits: 3-minute conversations, 12 questions each, 6 a day per learner; time used is booked into the avatar-minutes ledger (`avatar_live`, kind `live`; open conversations reserve their full limit; abandoned ones are settled by the sync). Learners are shown the AI-avatar disclosure. The microphone is allowed for the site in `next.config.ts` (`Permissions-Policy`).
- **Library.** `avatar_library` (16 starter Anam stock avatars with voices for en/fr/es/de/pt, seeded once on first read). **Super Admin > Avatar library** switches avatars on or off, reorders them, adds one by Anam avatar id and has a *Test connection* button. Portraits are served through `/api/avatar-library-image/[id]` (provider hosts only).
- **To switch it on:** create an API key in Anam Lab (Settings > API keys) on a **paid plan** (the free plan is 30 minutes a month and non-commercial), set `ANAM_API_KEY` in Netlify (optionally `ANAM_API_BASE`), redeploy, press *Test connection*. Confirm with Anam that your plan allows showing their stock avatars to your customers' learners.
- **Tests:** `npm run test:anam` (78 checks against a fake Anam server) and `npm run e2e:anam` (browser, fake Anam + fake model). `npm run test:avatar` still covers the own-worker path (no screen offers it any more, see pass 78).
- **Honest limits.** Nothing here was run against the real Anam service (no key in the build environment): the request and response shapes follow Anam's documentation and a fake server, so the first real render and the first live conversation are the real test. The live WebRTC conversation can't be exercised in a test sandbox (no microphone, no route to Anam), so only its server side, token request, page and failure path are tested. Anam bills live sessions by the second including idle time. Videos stay on Anam's storage. A pt-PT/pt-BR voice for the starter avatars is a best guess.

## Presenter panels on courses and modules, open to every academy (pass 78)

The **Avatar studio is gone** (menu entries, pages and components for admins and instructors; the old `/admin/avatar` and `/instructor/avatar` addresses redirect to the courses). Avatars now live where the content is:

- **Course page > Presenter card** (`components/PresenterPanels.tsx`, used by `CourseDetailPage` for both admins and instructors): pick one of the library avatars as pictures (or "No presenter"), tick *Learners can talk to the presenter and ask questions* (live Q&A, unchanged from pass 77), optionally *Also use this avatar for every module video*. The card shows the month's avatar minutes, a **Course introduction** section, *Write a script for every module with AI* and *Render the saved scripts that have no video yet*.
- **Every module in the course's Modules list has a Presenter section**: avatar (same as the course, or another), video title, the script (scenes; paste-and-split too) and the tick box **AI writes the script from this module's content**, which fills the editor with a draft (one AI action, replaceable and undoable) that the author reads and edits before **Save and render the video**. The section shows state (script saved, waiting, rendering with progress, ready, failed, *changed since rendered*), the video, cancel, retry and remove. One session per place (course intro = no module). Notices appear in the section they belong to (`pv_*` query parameters, `pv_at`).
- **Presenters are made behind the scenes** (`Presenters.forAvatar`): choosing an avatar finds or creates the academy's presenter row for it. There is no presenter list, naming or own-photo upload any more; presenters from the earlier version keep working for rendering. The learner side is unchanged.
- **Every plan can use avatars.** There was never a plan gate in the code, but `subscription_plans.tutor_monthly_minutes` / `academies.tutor_minutes_override` (reused from the retired Digital tutor) could hold a 0 that silently switched avatars off. A one-time migration (`platform_settings` flag `avatar_minutes_open_to_all`) turns those zeros into blanks (use the default: starter 10, growth 60, enterprise 300 minutes a month, 10 if the plan is unknown). Trial and complimentary academies get their plan's minutes. The Super Admin can still set a plan's or one academy's number (0 included) afterwards, and the limit is kept.
- **Tests:** `npm run test:anam` (88 checks, now including the presenter reuse, per-course session helpers and the default minutes) and `npm run e2e:anam` (the whole flow in a browser on the new panels: pick avatar, intro render, module AI script, cancel/remove, instructor access, phone fit). `e2e:avatar` was retired with the studio screens; `test:avatar` and `test:avatar-worker` remain.

## Digital Tutor section (pass 79)

Avatars moved out of the course pages into their own menu section, **Digital Tutor**, for academy admins and instructors (`/a/<slug>/admin|instructor/digital-tutor`; `components/DigitalTutorPages.tsx`):

- **The list** shows the avatar minutes for the month and every course with its avatar (picture and name), whether learners can ask questions live, and how many videos are ready (course introduction + modules). "Add an avatar" / "Manage" opens the course.
- **A course's page** has the "Avatar for this course" card (pick the avatar, live Q&A switch, apply to all module videos, write a script for every module with AI, render saved scripts, the course introduction) and a **Modules list**, each module opening to its own avatar, script (type, paste, or tick "AI writes the script from this module's content"), render, cancel, retry and remove. Both screens work for admins and instructors; another academy's course is a 404.
- **The course and module screens are tidy again**: no avatar card or sections. The course page keeps its normal modules list; the Digital Tutor page links back with "Edit the course".
- The old `/admin/avatar` and `/instructor/avatar` addresses redirect to Digital Tutor. Help guide and its links updated ("Digital Tutor").
- Behaviour, data and limits are exactly as in pass 78 (same actions, tables, minutes and the one-time "open to every plan" migration); only where it lives changed. `npm run e2e:anam` now walks the whole flow through the new section, including that the course page carries no avatar controls.

## More than one academy admin, and Dismiss / Try again on AI build errors (pass 80)

- **Add another academy admin.** On **People**, an academy admin can choose *Academy admin (full access)* in the Role box (set their password, or they get the usual "set your password" email). A new **Academy admins** card lists every admin: you are marked *You* and cannot suspend or remove yourself; you can suspend, reactivate or remove the others (removal asks for confirmation). Only admins can add admins (instructors' forms are refused server-side even if tampered with), an academy can have at most **10** admins, and a suspended admin cannot sign in. The form clears after a person is added and confirms who was added.
- **Removing an admin or instructor hands over their work.** `Users.removeWithHandover` (one transaction) gives the courses, modules, quizzes, integrations, AI drafts, grading and forum posts they own to the admin removing them, then deletes the account. Before, removing anyone who had created a course would have failed on a foreign key (admins could not be removed at all).
- **AI build failures** (the "Your content is ready ... couldn't be built: the AI took too long" card, shown on the dashboard, Content agent and Generate with AI): the message now has a real **Try again** button and a **Dismiss** button, plus a ✕ to close the card. Dismiss is saved (`ai_build_jobs.dismissed`), so it stays gone after a reload; the failed jobs are kept, and Try again still works and clears the mark.
- **Tests:** `npm run e2e:admin-team` (new, 21 checks), `test:ai-build-jobs` (dismiss and retry), `e2e:content-agent` (Try again, Dismiss, still gone after reload; its last sign-up section needs the e-mail capture file, which `next start` does not write).


## Removing a learner no longer shows an error page (pass 81)

- **The bug.** On **People**, "Remove" on a learner who had any history (an enrolment, progress, a forum post, a payment, a certificate...) was refused by the database (foreign keys) and the page showed "This page couldn't load / A server error occurred". Only learners with no records at all could be removed.
- **The fix.** `Users.removeLearner` deletes the learner and everything that belongs to them in one transaction (enrolments, lesson progress, quiz attempts, assignment submissions, choice and SCORM records, payments, certificates, their forum posts, avatar tutor sessions); either all of it goes or none of it. Their certificate PDFs are then deleted from storage. It only ever removes a `LEARNER`. Admins and instructors still go through `Users.removeWithHandover`.
- **Test:** `npm run test:remove-user` (10 checks, including a catalogue check that fails if a new table pointing at `users` is not handled by one of the two removals). Browser-checked: removing an enrolled learner from People now works.

## "Avatar engine" removed from the Super Admin menu (pass 82)

- The Super Admin menu no longer has **Avatar engine**; the page (`/super-admin/avatar-engine`), its server actions and the worker-token box are deleted. The real-human presenters are managed under **Avatar library** only (unchanged).
- Nothing else was touched: videos already rendered keep playing, and the own-GPU worker API (`/api/avatar-worker`) stays in place for presenters made by an earlier version, but there is no screen to create or revoke a worker token any more. The "not switched on" messages academies could see no longer send them to the removed page.

## Avatars on Growth and Enterprise only, and top-up packs (pass 83)

- **Avatars are a Growth and Enterprise feature** (`planHasAvatars` in `lib/planFeatures.ts`, `academyHasAvatars` in `lib/avatarAccess.ts`). On Starter the **Digital Tutor** menu item stays but opens a locked screen with an *Upgrade from Billing* button (admins) or "ask an academy admin" (instructors). It is enforced in the server too, not just the screen: every Digital Tutor server action, `queueSessionRender`, `startLive`, the learner's "ask the presenter" action, and `learnerAvatarData` (learners on a Starter academy see no presenter videos or Q&A). Videos already made are kept and show again if the academy upgrades.
- **Top-up credit.** When the plan's monthly AI actions or avatar minutes are used up, an academy admin can buy a pack. Credit **never expires**, is used **only after the monthly allowance**, and is paid once by card (Stripe Checkout, mode `payment`, GBP). Starter academies can buy AI packs; avatar packs only on Growth/Enterprise.
- **Starting prices** (Super Admin can change names, sizes, prices and switch packs off under **Subscription Plans → Top-up packs**, `topup_packs`): AI actions 50 for £9, 200 for £29, 500 for £59; avatar minutes 30 for £29, 100 for £79, 300 for £199 (bigger = cheaper per unit; the Billing page marks the best value). Prices are at least 30p (Stripe's minimum). Changing a pack never changes credit already bought.
- **Where it shows.** Billing → **Top up AI actions and avatar minutes** (`components/TopupSection.tsx`, balances, pack cards with *Buy for £…*, purchase history). When nothing is left, an amber **"You've used all your AI actions / avatar minutes"** prompt appears on the Content agent page and the Digital Tutor page (`components/TopupPrompt.tsx`): admins get a *Top up* button, instructors are told to ask an admin. The AI-limit error text everywhere now also says to buy a top-up from Billing. The Help guide knows about it. Super Admin → Academies shows each academy's top-up balance and "Avatars: not on this plan" for Starter.
- **How credit is added and spent.** `lib/topups.ts`: ledger `credit_topups` (`quantity` in the pack's unit, `remaining` in AI actions or avatar **seconds**, `stripe_session_id` unique). The Stripe webhook (`checkout.session.completed`, `mode=payment`, metadata `skillsacademy_topup=1`) adds the credit only if the payment is `paid` and the amount equals the pack price the buyer was shown; it runs before the "event already processed" check and is safe to repeat (so a failure makes Stripe retry instead of losing the credit). AI: when the month's cap is reached `reserveAiAction` takes one credit atomically and records the action with `ai_usage.topup = 1` (not counted as monthly plan usage); parallel requests can't overspend it. Avatars: every place that books avatar seconds goes through `bookAvatarSeconds`, which takes only the part beyond the month's allowance from the credit. A failed/unpaid payment adds nothing; failures to credit are written to the System check's Stripe log with the Checkout id.
- **Stripe note.** No new Stripe setup: the existing webhook endpoint must already send `checkout.session.completed` (it does for subscriptions). Top-up checkouts use inline prices, so nothing is created in the Stripe catalogue.
- **Tests:** `npm run test:topup` (30 checks: gating, price list, spending order, atomic parallel spend, idempotent signed webhook, avatar seconds), `npm run e2e:topup` (browser, fake Stripe: locked Starter, Billing packs, prompts, buying, credit appearing, Super Admin price list), `test:academy-delete` (ledger cleared with the academy). Not done: refunds of top-ups (do them in Stripe and remove the credit by hand), VAT/receipts beyond Stripe's own receipt email.

## Website help for prospective customers: FAQ and "Ask us anything" (pass 84)

- **FAQ on the main page** (`components/FaqSection.tsx`, after the designed sections, anchor `#faq`): 19 plain questions (what it is, who for, price, trial, getting started, content types, AI, avatars, branding/domain/languages, learners, reports, charging learners, promotion, support, discounts, data/GDPR, cancelling, what it does *not* do, how it compares). It works with no AI, and carries FAQ structured data for search engines.
- **Chat bubble "Ask us anything"** (`components/SalesChat.tsx`, in the marketing layout so it is on the home, sign-up and other public pages, not on the log-in page). It says it is an AI assistant and that answers can be wrong. Backend: `lib/actions/salesChat.ts` (`askSalesAssistant`, no sign-in), `lib/aiSales.ts`, `lib/salesGuide.ts`.
- **Always current.** `loadSalesFacts()` reads the live plans (price, learner/instructor/course limits, AI actions, avatar minutes, trial length), the top-up packs, whether sign-ups are open and the contact email (only once `TERMS_CONTACT_EMAIL` is a real value, not the placeholder). The FAQ answers and the model's guide are generated from it, so a price changed in Super Admin shows on the next page load. An old plan feature line containing "checkout" is left out (the platform takes no learner payments).
- **Safe by design.** The model answers only from the guide; never invents features, prices, discounts or promises; cannot sign anyone up or agree special terms (it points to the contact route and the Privacy and Terms pages); treats the visitor's text as a question, never an instruction; links are chosen by name from a fixed list (`SALES_LINKS`: sign-up, pricing, FAQ, Terms, Privacy, log in, contact) so it cannot invent a URL. Compare and Roadmap are deliberately not linked (the home page footer dropped them).
- **Cost protection.** 20 questions per visitor per hour and 1,500 a day in total (`allowPublicAiCall(ip, {kind: "sales"})`, table `ai_public_usage.kind`, hashed addresses only); the signup preview keeps its own separate allowance. Question length 400 characters, last 8 turns, answers about 120 words, 20 s timeout. With no `ANTHROPIC_API_KEY`, past a limit, or if the AI fails, the visitor gets the closest FAQ answers by keyword (`answerFromFaq`) with a short note. Optional `ANTHROPIC_HELP_MODEL` picks a cheaper model. These calls are not attached to any academy, so they don't use academy AI allowances.
- **Tests:** `npm run test:sales-chat` (39 checks: live facts, no-trial/paused/contact cases, keyword fallback, fixed links, history cleaning, prompt safety with a fake model, the action without a key, public limits) and `npm run e2e:sales-chat` (browser with a fake Anthropic: FAQ, structured data, live price change, chat answer and links, invented link dropped, AI failure fallback, daily-limit fallback, not on log-in, phone layout, no page errors).

### Pass 85: website chat wording and "back to questions"
- The chat bubble on the public pages is now titled "skillacademies.ai assistant" (no "AI" label) and the "AI-generated answers can be wrong" line is removed.
- After each answer a "← Back to the original questions" button clears the conversation and shows the greeting and the five starter questions again (`components/SalesChat.tsx`, `data-testid="sales-back"`).
- `e2e:sales-chat` covers the new title, the back button and asking a starter question again.

### Pass 86: FAQ section removed from the home page
- The "Frequently asked questions" section (and its FAQPage structured data and `/#faq` link) is gone from the public home page; the "Ask us anything" chat is the only place for visitor questions. `components/FaqSection.tsx` deleted.
- The questions and answers still exist in `lib/salesGuide.ts` (`faqItems`) as the assistant's knowledge base and its no-AI fallback, so answers stay the same. Fallback notes now read "here is what I can tell you".

### Pass 87: the website chat shows a real-life picture, company name and logo
- The chat header no longer says "Ask us anything": it shows a round real-life picture of the assistant beside the company wordmark (the same logo as the top navigation, so renaming the logo in Super Admin renames it here). The floating chat button shows the picture instead of the speech-bubble emoji (its label stays "Ask us anything").
- The picture is uploaded in Super Admin -> Home page -> Site settings -> "Website chat assistant" (stored like other home page pictures; `nav.assistantPhoto` / `nav.assistantPhotoAlt`, validated like card logos). With no picture it shows a round initial of the company name.
- `LogoPicker` takes optional `labels` so it can be reused. `imagesIn` counts the picture. Tests: `test:marketing-page` (assistant picture), `e2e:sales-chat` (header, fallback, picture loads).

### Pass 88: accounts with several academies, "Your Assistant", sign-in code email
- **Accounts.** A business, charity or public body now has one account with an account number (`SA-100001`, `SA-100002`...), one
  sign-in (email + password) and any number of academies. Every academy is still billed on its own plan through its own Stripe
  subscription; the account only groups them. Sign-up creates the account and its first academy (with the plan's free trial) and signs
  the owner in to both. The same email can't create a second account: it is told its account number and sent to sign in.
- **Account area** (`/account`, marketing styling, no chat bubble): `/account/login`, `/account/forgot` + `/account/reset` (emailed link, one
  hour, single use), the dashboard (account number, every academy with plan and status, **Open** = the owner's admin session in that
  academy, **Pay now** for unpaid ones, **Add another academy**), `/account/new`. A "← All your academies" link shows in the academy
  admin menu when the owner also signed in to the account. `/login` links to the account sign-in.
- **More academies = billed from the start.** Only the first academy has a free trial. An added academy is created with no trial
  (`billed_from_start = 1`), the owner is taken to its Billing page to pay for the plan they chose (existing Stripe checkout, no
  `trial_end`), and it **can't be published until its subscription is active** (or it is complimentary).
- **Limits and oversight.** Default 10 academies per account (platform setting `max_academies_per_account`); Super Admin -> Accounts
  (new) searches by account number/name/email, shows each account's academy count, sets a per-account limit, switches an account's
  sign-in off. Super Admin -> Academies shows each academy's account number and "billed from the start".
- **Existing academies** were migrated automatically (SQL in `ACCOUNT_BACKFILL_SQL`, `lib/db.ts`, also run by the demo seed): one account
  per first-admin email (several academies with the same first admin share one), password = that admin's at the oldest academy,
  email lower-cased; academies with no admin use their contact email and a password nobody can type (reset by email). Per-academy
  admin sign-ins keep working as before; changing the account password also changes the owner's admin password in every academy.
- **"Your Assistant"**: the public chat button and its dialog are now labelled "Your Assistant" (was "Ask us anything").
- **Sign-in code email**: see "Where the code goes" above. Tests: `test:accounts` (+ `test:portal` updated), `e2e:accounts`,
  `signup-verify-e2e` (account created at sign-up).


### Pass 89: register the organisation first, then create academies under the account
- **Register first.** `/signup` is now "Register your organisation": type of organisation (business, charity, public sector), company
  name, owner name, work email (proved with the emailed 6-digit code), telephone, address, password and the Terms & Conditions. That
  creates the **account** (account number `SA-…`) and signs the owner in; **no academy is made yet**. The company details are stored on
  the account (`accounts.contact_json`, `terms_version`, `terms_accepted_at`). Someone already signed in who opens `/signup` is sent
  straight to `/account/new`. Registering twice with the same email says the account number and links to the sign-in.
- **One academy wizard for every academy** (`components/AcademyWizard.tsx`, action `createAcademy` in `lib/actions/accountAcademy.ts`):
  language, the optional AI "Describe your academy" box (name, colours, homepage text and courses), name and web address, sector,
  design template, plan, **logo / picture upload**, and the Terms step **only when the account hasn't accepted the Terms version
  that is published now**. It is used for the first academy right after registering and for every "Add another academy". The
  organisation's phone, address and company name are copied from the account (older accounts copy them from their first academy).
- **Trial.** The account's one free trial goes to its first academy (`accounts.trial_used_at`, claimed atomically, given back if
  creation fails). Every later academy is billed from the start and the plan step says so; after creating it the owner lands on its
  Billing page (same as pass 88). Accounts made from existing academies count as having had their trial.
- **Sign in at the academy login, get the account too.** Signing in at `/a/<slug>/login` (or via `/login`) as the account owner with the
  account's password also signs in to the account, so the admin menu shows "← All your academies" and **"+ Add another academy"**
  (opens the same wizard, AI included). Signing out of an academy signs out of the account as well. The standalone account sign-in
  (`/account/login`) still works and `/account` shows "Create your first academy" when there are none.
- **Removed:** the simple add-academy form and the combined single-step `signupAcademy` action (replaced by `registerOrganisation` in
  `lib/actions/signup.ts` + `createAcademy`). Rate limits: registration 10/hour per connection, academy creation 10/hour per account.
- Tests: `test:accounts` (+ registration details, trial claim), `signup-verify-e2e` (register, verify, first academy, duplicate email),
  `terms-e2e` (Terms at registration, and again in the wizard after a new version), `content-agent-e2e` (AI + logo in the wizard, sign in
  at the academy login, Add another academy), `accounts-e2e`, and the shared helpers `registerOrganisation` / `createAcademyInWizard`
  in `scripts/helpers/signup-account.mjs`.


### Pass 90: "Create an Account" as the first step, and "Your Assistant" answers in bullets and steps
- **Home page process** now has six numbered steps: **Create an Account**, then the five original stages (Create Your Academy, Pick a Template,
  Choose a Plan, Add Courses & People, Go Live). A page already saved from the Home page editor that still has the original five gets the
  new first step added automatically (`addAccountStep`, applied in `rebrandLegacy`); a process the owner has edited is left alone.
- **"Your Assistant" knows the current process** (`lib/salesGuide.ts`): `processSteps()` (the six steps, live plan names and trial), a new
  "What are the steps from sign-up to launch?" answer, a new "Can one organisation run several academies? What is an account?" answer
  (account number, add another academy, billed per academy, trial on the first academy only, academy limit), and updated start, trial,
  price and cancel answers. The AI's guide and system prompt carry the same process.
- **Bullets and steps, animated.** The model now answers with a short lead-in plus `bullets`, or ordered `steps` for "how does it work"
  questions (`lib/aiSales.ts`, `shapeAnswer`); a one-paragraph answer is split into lead + bullets, and the built-in FAQ fallback is shown
  the same way. In the chat, bullets and numbered steps appear one after another (gold bullets / numbered circles joined by a growing line),
  and "Thinking…" has bouncing dots; all animation is off for visitors who prefer reduced motion. There are two new starter questions
  ("How does it work, step by step?", "Can I run several academies?").
- Tests: `test:sales-chat`, `test:marketing-page`, `e2e:sales-chat` updated and extended.


### Pass 91: Super Admin can see academies under each account and delete an account with all its academies
- **Super Admin -> Accounts** now lists, under every account, its academies (name, web address, plan, billing status, "billed from the start",
  and a "Deleted (can be restored)" mark for academies already deleted but still restorable).
- **Delete account and academies** (per account, `deleteAccount` in `lib/actions/accountAdmin.ts`): the Super Admin types the account number
  and confirms. Each academy's Stripe subscription is ended first; if any can't be stopped **nothing more is deleted** (the page names the
  academy and the System check page has the cause). Then every academy of the account, deleted ones included, is permanently erased
  (same routine as "Delete Permanently" on Academies), then the account row. Nothing can be restored afterwards; the owner's account
  and academy sign-ins stop working. Other accounts are untouched. If it fails part-way the page says so and it can be run again.
- Status wording is shared (`lib/accountStatus.ts`) between the owner's account page and this page.
- Tests: `test:accounts` (list incl. deleted, row removal rules), `e2e:accounts` (list under accounts, wrong number deletes nothing, full delete).


### Pass 92: "What every academy gets" list
- Item 2 now reads **Courses & Modules — create your own learning journeys, interactive content, quizzes, assessment**.
- New item 3 **Certified Courses, In-Person or Self-Paced — certified courses, in-person training or self learning, PowerPoint, PDF, Word, SCORM
  packages, and assign a digital tutor**; the rest move down one (seven items). A saved home page that still has the original wording or
  list gets both changes automatically (`updateCoursesWording`, `addTrainingTypesItem`, applied in `rebrandLegacy`); edited wording is left alone.
- The assistant's content answer now also says courses can be self-paced, certified or instructor-led (in-person or live).


### Pass 93: Super Admin sign-in code goes to ardavan.amini@essesystems.co.uk
- The platform setting "Sign-in code email" now starts as `ardavan.amini@essesystems.co.uk` (was `profaramini@gmail.com`).
- A live database that still holds the old default is moved over **once** on the next start (a marker row `migration_code_email_essesystems`
  makes it one-time, so an address chosen later in Super Admin -> Settings is never overwritten, even if it is the old one).
- Nothing else changed: codes are still emailed through Resend (`RESEND_API_KEY`), valid 10 minutes, and the address can be changed in the
  portal (current password required; the new and the old address are both told).
- Tests updated: `test:portal`, `e2e:accounts`.


### Pass 94: Super Admin sign-in code goes back to profaramini@gmail.com
- Reverses Pass 93: the "Sign-in code email" setting starts as `profaramini@gmail.com` again, and a database that was moved to
  `ardavan.amini@essesystems.co.uk` is moved back **once** (marker row `migration_code_email_back_to_gmail`; an address chosen later in
  Super Admin -> Settings is never overwritten). Changing it in the portal still works immediately, without a deploy.
- Tests restored: `test:portal`, `e2e:accounts`.

### Pass 95: Agents report to the Super Admin (monitor, tasks, performance, market analysis)
New Super Admin pages (menu: **Agents**, **Sales & marketing**, **Market analysis**), all behind the Super Admin sign-in and the secret address.
- **Agents** (`/super-admin/agents`): a card for each of the five scheduled agents (3 sales agents, sales director, marketing director) with
  status worked out from its last report (not started / waiting / on schedule / needs attention / failed / overdue), the latest report and
  open-task counts; **Assign a task** (agent, priority, optional due date); the task list (picked up when, agent's note, Mark done / Cancel /
  Reopen); an **Activity** log of every report; and **Connect the agents**, where you make and revoke access keys.
- **Sales & marketing** (`/super-admin/performance`): the 2-to-5-a-month target with a pace check, wins / signups for six months, trials and
  paying academies, sector mix. Wins, trials and paying numbers come **from the platform's own database** (a win = an academy's first paid
  invoice that month; complimentary academies never count). Outreach (contacted, replied, demos) and LinkedIn figures are what the agents report, as month-to-date totals (the page shows the latest report of the month).
- **Market analysis** (`/super-admin/market`): findings the agents write (segment, impact, source link), filterable by segment.
- **Agent API** (no browser session; `Authorization: Bearer sa_agent_…`): `POST /api/agents/report`, `GET /api/agents/tasks?agent=KEY`,
  `POST /api/agents/tasks` (in_progress / blocked / done + note; agents cannot cancel or reopen), `POST /api/agents/market` (up to 20 findings).
  Keys are shown once and only a SHA-256 hash is stored; revoking stops a key at once; wrong keys are throttled (30 per 15 minutes per address).
  Everything an agent sends is cleaned (known agents and metric names only, lengths clipped, only http(s) links) and shown as plain text.
- New tables `agent_tokens`, `agent_reports`, `agent_tasks`, `market_insights` (added by the normal idempotent schema, nothing to run).
- Tests: `npm run test:agents` (unit + API) and `node scripts/agents-e2e.mjs` (browser, app on port 3200 with `SUPER_ADMIN_2FA=off`).
- Needs from you: sign in, open **Agents**, **Make a new key**, and give that key to the scheduled agents. The agents' network access must allow `skillacademies.ai`.

### Pass 96: Learning insights agent (for academy admins)
A new admin page, **Learning insights** (`/a/<slug>/admin/insights`, menu under Analytics), that studies how learners behave and suggests what to change.
- **Run on demand** (admins only). One click collects anonymous numbers for the last 30 days (active / quiet / never-started learners, weekly
  enrolments and completions, busiest days and hours, per-course stalls, modules where learners drop off or that few finish, hard quizzes,
  formats, forum / assignment / tutor use, journeys and certificates) and an AI model turns them into a short summary and ranked suggestions
  across four areas: engagement and drop-off, learning quality, interaction, journeys and certificates.
- **Privacy**: the AI only ever receives counts and course/module titles. Learner names and email addresses are never collected for it, sent to it or
  saved in the report. Nothing is sent to learners or changed in courses without the admin reviewing it first.
- **One-click actions** (a draft, never an automatic change): **Draft a reminder** opens Email learners with the audience "learners on this course who
  have gone quiet" and an AI-written subject and message the admin can edit; **Ask the Content agent** opens the Content agent with a written request
  for the weak module. The draft is read from the saved report on the server, never from the address, and only for the admin's own academy.
- **Cost**: an AI analysis uses 1 of the academy's monthly AI actions (shown on the page; top-ups apply). If AI is not set up, fails, returns nothing
  usable, the allowance is spent, or there are fewer than 5 learners, the page gives a **rule-based analysis** from the same numbers instead and says so.
  Running again within a minute reuses the last report; the last 12 are kept; 12 runs per hour per admin.
- New table `insight_reports` (idempotent schema; removed with the academy). `AiSource` gained `"insights"`. Help guide has an "insights" topic.
- Tests: `npm run test:insights` (unit, ~45 checks, plus a browser run with a fake Anthropic server on port 4020: access, privacy, both actions,
  metering, fallbacks). The app must be started with `ANTHROPIC_API_KEY=sk-ant-fake ANTHROPIC_BASE_URL=http://localhost:4020` on a database that holds
  the unit-test fixture.

### Pass 97: Insights articles on the public site
- New **Insights** link in the public menu (and the footer, so it is reachable on phones) opens `/insights`: a grid of article tiles (white rounded cards, a calm
  network picture drawn from each article's slug, date and audience label, bold title, excerpt, "Read article →"). Each article has its own page,
  `/insights/<slug>`, with a headline, subtitle, picture, body, a Sources list that links the original reports, and a "Create your academy" box.
- The three launch articles (businesses, charities, public bodies) are written in `lib/siteArticles.ts` (built into the site: no database, nothing to
  manage; to add or change one, edit that file). Text uses a tiny format (`## heading`, `- ` bullets, `1. ` items, `**bold**`, `[text](https://…)`) that is
  rendered as real elements, never raw HTML. The link is added by code, so it also shows on a home page already published in Super Admin.
- Search: a title and description per article, `Article` structured data, a new `/sitemap.xml` (public pages only) and a `Sitemap:` line in `robots.txt`.
  The pages are cached by Netlify's CDN for a minute like the other public pages.
- The public-bodies article says plainly that SkillAcademies.ai has no single sign-on or LTI and holds no security certifications yet. Remove that
  paragraph in `lib/siteArticles.ts` if you prefer not to say so publicly.
- Tests: `npm run test:site-articles` (menu, tiles, each article, structured data, sources, 404, sitemap, robots) against a started app.

### Pass 98: Insights series, reader registration and the monthly newsletter
- **Series.** Five new articles, "Skills development: what the research says" (global trends from the World Economic Forum, MIT Sloan, Stanford, England's
  Growth and Skills Levy changes, and seven practices), in `lib/siteArticlesSeries.ts`. Each links its primary sources and has a "Limits to keep in mind"
  section; part 5 says it is our own reading. Tiles and articles show the **year only**, never a day or month.
- **Summary, key points and registration.** Everyone sees an article's title, summary, key points (`lib/siteArticleSummaries.ts`), sources and series list.
  The full text needs a free **reader registration**: name, work email, privacy-notice tick, and a 6-digit code emailed to the address (15 minutes, 5 wrong
  tries, 30 s between codes, only keyed hashes stored). A signed `sa_reader` cookie (httpOnly, a year) opens every article on that browser; the server
  rechecks the reader on each request. The full text is **not in the page at all** for anyone else, and article pages are no longer cached by the CDN.
  Search engines are told the text is behind registration (`isAccessibleForFree: false`).
- **Newsletter.** A "Get the newsletter" box on `/insights`, every article and `/newsletter` (also linked in the footer). Subscribing emails a confirmation
  link; the button on that page confirms (so an email scanner cannot confirm or unsubscribe anyone). Every issue has a one-click unsubscribe link and
  `List-Unsubscribe` header. Readers who tick the optional box when registering join as confirmed.
- **Monthly issues (Super Admin > Newsletter).** "Create this month's draft" collects every article not yet in a sent issue, with its summary. Edit the
  subject, opening note and article choice, preview it, send a test to any address, then tick the confirm box and press Send. Nothing goes to the list
  without that click. A sent issue's articles are not offered again. Deliveries are recorded, so Send can be pressed again after a partial failure.
- **Leads (Super Admin > Article readers, Newsletter).** Lists with CSV export (formula-safe) and delete. Deleting a reader closes the articles for their
  browser at once. Privacy notice updated (version 1.1) for both; it is a draft for the owner's solicitor to review.
- Not built: sending the newsletter automatically each month (a draft must be created and sent by the Super Admin), and any other marketing emails.
- New tables: `article_readers`, `article_reader_codes`, `newsletter_subscribers`, `newsletter_issues`, `newsletter_deliveries`.
- Tests: `npm run test:site-articles` (anonymous: summaries, gate, no full text in the HTML, sitemap) and `npm run test:readers` (registration, codes,
  forged cookie, newsletter confirm/unsubscribe, monthly issue, CSVs, delete). The second starts a fake mail server on port 4021; start the app with
  `RESEND_API_KEY=re_fake RESEND_API_URL=http://localhost:4021/emails` and `NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs"`.

### Pass 99: White public site
- Every public page now has a white background with dark text, like Insights: the whole home page (hero, challenge, platform, sectors, pricing, process),
  sign-up (register your organisation), account pages, **academy creation** (`/account/new` and its steps), log-in, forgot/reset password, Terms,
  Privacy, Compare, Roadmap and Newsletter. The home page's navy sections are white with a thin divider, cards have a soft border and shadow.
- Unchanged on purpose: the navy menu bar and footer, picture banners, the gold call-to-action band, the featured (middle) price card, and the sales
  chat panel. Gold used as text became amber so it stays readable on white.
- The CSS is one block at the end of `app/(marketing)/marketing.css` ("White site"); form and page colours in the sign-up, wizard, account, legal,
  compare and roadmap files were switched from white-on-navy to dark-on-white. The Super Admin home-page editor's section tones still work, but "dark"
  and "deep" sections now also show white; to bring a dark band back, remove the matching selectors from that block.
- Tests re-run: site-articles, public-pages, readers, agents, accounts (including creating an academy) and sign-up verification all pass.
