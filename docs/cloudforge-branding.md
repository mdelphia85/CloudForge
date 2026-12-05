# Official CloudForge branding

The owner-provided JPEG is preserved byte-for-byte at
`public/branding/cloudforge-master.jpg`. The local WebP full artwork and
wordmark use deterministic crops and resizes of that source. A padded icon,
favicon, emblem and social image preserve the original visual identity.
The full WebP is about 73 KB and the compact wordmark is about 9 KB.

The shared brand component covers the inventory entry, authentication,
MFA, invitation, inventory and operations navigation, equipment, member
administration, and platform licensing. Site-wide metadata uses the official
tagline, and the layout credits Delphia Designs. The repository serves the
application entry and protected workspaces. Separately hosted marketing
pages are outside this branch's verification.

The disposable on-premises CI browser job checks the actual assets and
captures login and dashboard screenshots at 320, 375, 390, 768, 1024,
1440 and 1920 pixels. Review the cloudforge-branding artifact and browser
logs for the exact proposed commit. The artwork is bundled locally and
requires no image-optimization service at runtime.

The shared footer displays “Built to Connect. Engineered to Perform.” above
“Developed by Delphia Designs.” as HTML text. Chromium verified the login and
invitation entry pages at all seven widths, with the full and compact artwork
respectively. At 320 pixels the tagline remained visible after Chromium blocked
the full artwork request. The local run used the Next.js development server
without PostgreSQL and covered the public rendering only. The exact-commit
CI artifact contains screenshots from the disposable authenticated environment.

Use [draft PR #25 checks](https://github.com/mdelphia85/CloudForge/pull/25/checks)
to select the CI run for the commit being reviewed.

## CloudForge.live source

Read-only Railway metadata maps the custom domain to the CloudForge
production service. Its GitHub source is `mdelphia85/CloudForge`, branch
`main`. The main source tree exposes the application root, operations and
equipment routes. The inspected production project lists CloudForge and
Postgres services. No separate marketing service was identified in that
project. The branding draft remains a separate branch.

The authenticated screenshot suite also exercises the MFA enrollment
entry, recovery entry and member administration at all seven viewport
widths. Screenshots precede display of MFA secrets and recovery codes.

The branding branch incorporates the candidate's shared request-local tenant
context correction. The hosted browser suite covers invitation entry at all
seven widths, verifies the missing-token alert and disabled submit action,
and checks keyboard focus on the named password field. The screenshot test
does not submit an invitation or expose an invitation token.

The branch also incorporates the candidate's tenant-partitioned inventory
query improvement. Chromium with axe-core 4.10.3 flagged contrast in the
login subtitle and security note at 320 px. A scoped color correction
cleared those findings. The local retest had zero automated violations
or incomplete findings in 14 scans covering both the login and missing
invitation-token screens at all seven viewport widths. The local run
exercised rendering with a development server. Hosted CI covers actual
authenticated browser workflows in an isolated production-mode stack.
Manual assistive-technology evaluation and full lifecycle coverage remain
open.

The browser lifecycle suite issues a viewer invitation through the isolated
organization API. It accepts the invitation in a fresh browser context,
captures the confirmation state, and verifies the new viewer can sign in
without the administrator controls. It also checks the platform licensing
entry when signed out, including the backend 401 and accessible alert.
Both surfaces have seven-width screenshot assertions.

The extended MFA browser case completes authenticator replacement after
recovery-code sign-in, verifies replay denial and prior-session revocation,
and captures enrollment and replacement confirmation at all seven widths.
The screenshot mask covers the recovery-code field before each snapshot.

Viewer coverage now includes branded operations navigation and the
equipment header at every supported width. The operations test verifies
keyboard-visible focus from Projects to Tasks & milestones. Scoped
axe-core assertions cover contrast, accessible control names and image
alternative text for the operations sidebar and equipment header. The
muted operations sidebar label uses a lighter foreground against the
existing dark background. These checks complement the earlier account
and MFA coverage. Manual assistive-technology acceptance remains open.

### Consumed invitation error state

The hosted browser harness now uses a second isolated browser session
after accepting a synthetic invitation. It checks the consumed link's
400 response and visible error banner. The error state participates in
the seven-width compact logo, footer and control-fit checks and the
same scoped axe policy as the other account surfaces. The screenshot
masks the password field. Manual assistive-technology review remains
separate.

## Visual qualification and screenshot index

The approved master has SHA-256
`dc7f5563643a3ceb8b50ad85849b65e1c1f1d2effb851a264bb3eb0f3338df4a`.
Visual inspection of [CI artifact 15563150903](https://github.com/mdelphia85/CloudForge/actions/runs/46793290351/artifacts/15563150903)
at `e1f483e9d7d3365e70da951839b4d42c8822f21b` matched the master to the
uncropped 390 px and 1440 px public entry screenshots. The mobile
dashboard showed the compact wordmark above the main navigation. The
same screenshot exposed account actions overflowing the mobile header.
The header wraps those actions within the available width, and the
browser suite checks action fit and horizontal overflow at each width.

The signed-out operations and manufacturing screens, authenticated
manufacturing header, and 404 page use the existing approved compact
wordmark. The browser suite checks the signed-out equipment surface as
well. The `cloudforge-branding` CI artifact includes
`screenshot-index.csv` with filename, screen, viewport, exact tested SHA,
artwork variant, expected appearance, and observed result. The public
entry checks also verify the social image and favicon references.

The local Chromium fixture passed 49 checks across seven widths on the
public landing page, three sign-in-required views, the 404 page, the
authenticated dashboard, and the Phase 3 navigation. Scoped axe checks
passed at 390 and 1440 px for each surface. The hosted artifact remains
the source for exact-commit production-build evidence.

The read-only public HTTPS comparison found the production title
`Cloud Forge | Inventory`, no image in the initial HTML, and HTTP 404
from `/branding/cloudforge.webp`. The fetched production page and the
draft branch show different release states. Production observations
were checked from HTTPS responses because local Chromium could not
validate the execution environment's TLS chain. Draft screenshot
verification used the disposable application environment. Production
publication and owner visual acceptance remain separate release steps.

### Commercial candidate integration

The branding integration includes the commercial fixes from
`353fc092b22b2eed00aa68e5c36c157ca8ecc070`. The approved JPEG and generated
assets retain their previous bytes. The merge keeps the compact artwork,
footer, focus and screenshot checks alongside the corrected inventory-bin,
purchase receipt retry, maintenance and module entitlement behavior.
The branding CI run for this merge verifies the combined application on
its own exact commit. Verify screenshot/index SHA agreement before review.

The `2e5c305` screenshot ZIP showed Phase 3 and equipment document widths
of 822 px and 818 px at a 320 px viewport. The previous browser assertion
had measured the logo and controls, so that CI reported success while the
documents overflowed. The follow-up applies the commercial panel sizing
fix and verifies the document width before saving each compact-logo
screenshot. Wide data tables can still scroll inside their own panels.
The browser suite also blocks the full artwork at each of the seven
viewport widths and checks that the exact tagline and credit remain
visible with no document overflow.

### Required industrial workspaces

This branding update incorporates commercial candidate
`286735add94ac4427d5b3213955656c8956106a2`, which passed all five jobs in
[commercial CI 46988638112](https://github.com/mdelphia85/CloudForge/actions/runs/46988638112).
PLC Live Monitoring, SOP Builder and Remote Diagnostics share the approved
compact wordmark and the global footer. Original artwork
`public/branding/cloudforge-master.jpg` and all optimized variants remain
byte-identical to the prior branding revision.

Local Chromium verified a published SOP and the procedure controls,
polled simulator observations, and a TOTP-authenticated diagnostics
session over the private loopback TLS proxy. At 320, 375, 390, 768, 1024,
1440 and 1920 px, each workspace used the approved image, retained
“Built to Connect. Engineered to Perform.” and “Developed by Delphia Designs.”,
and fit the viewport. Scoped axe WCAG checks covered the SOP and diagnostics
workspaces and the PLC monitoring header. Blocking all branding images at
390 px on the SOP page left both footer lines visible.

The hosted branding regression captures separate indexed screenshots of the
SOP draft, PLC monitoring and the diagnostics secure-address-required
state. It checks compact image sizing, reflow, footer text and relevant
controls. The local HTTPS evidence captures actual authorized diagnostics;
the hosted HTTP snapshot captures its secure-address requirement. Local
screenshots and audit results are in
`/workspace/shared/cloudforge-production-verification/emergency-qualification`.
Refer to draft PR #25 for the exact branding SHA, run and screenshot artifact.
Manual assistive-technology and owner visual reviews remain open.

### Diagnostic read-lock regression

This revision incorporates the diagnostic snapshot lock correction from
`7026867a5e767d6cf8430482cd05a162158082ca`. [Commercial CI 46991968333](https://github.com/mdelphia85/CloudForge/actions/runs/46991968333)
passed all five jobs. The correction changes the server-side locking path.
Local production-build checks reverified simultaneous reads, exclusive
revocation, the active HTTPS/TOTP workflow, 21 viewport and scoped axe
checks, and the 390 px image-blocked footer. The preceding branded commit
`df87a9c76d0c1b6baafe7d9c743ee76d18f5d108` has 168 indexed screenshots.
The new branding CI records a separate artifact against this integration.
[Previous screenshot artifact](https://github.com/mdelphia85/CloudForge/actions/runs/46990422206/artifacts/15664033337).

### Customers and controlled maintenance

This branding integration includes commercial candidate
`5239fc228035a9fc82784e4e2826b942219a6f11`, which passed all five jobs in
[commercial CI 47108837931](https://github.com/mdelphia85/CloudForge/actions/runs/47108837931).
The compact artwork is reused in Customers & CRM. The Equipment and
maintenance link and workspace retain the approved visual identity.
The commercial fix increases contrast in data headers and adds focusable,
named regions for scrollable telemetry and maintenance records. Logo
artwork, tagline, developer credit, favicon and sharing assets are unchanged.

The hosted responsive suite exercises a persisted customer record and a
restricted viewer at all seven viewport widths. Local Chromium uses the
standalone production build on loopback TLS and a disposable PostgreSQL
18.7 database to verify customer and quote entry, project conversion,
controlled maintenance and retained persistence. It captures new screenshots
at 320, 375, 390, 768, 1024, 1440 and 1920 px and checks axe against both
workspaces. A blocked-artwork image at 390 px in the CRM workspace checks
both shared footer lines. The on-device dictation interface is exercised
with a deterministic browser adapter. Real microphone and language-pack
acceptance remain open.

The evidence is in
`/workspace/shared/cloudforge-production-verification/cmms-crm-qualification`.
See [draft PR #25](https://github.com/mdelphia85/CloudForge/pull/25) for the
exact branding SHA, hosted results and screenshot artifact. Manual
assistive-technology and owner visual acceptance remain open.

### Accepted quote to Field Service

The branding build incorporates commercial candidate
`8503355f48bf48206f998e869f25995381aec2f1`. A Chromium fixture running
against disposable PostgreSQL 18.7 exercised approved quote conversion to
an existing customer asset, reloaded the customer record and checked the
persisted Field Service job. The CRM and maintenance views fit all seven
widths without a scoped axe violation. With branding assets blocked at
390 px, the shared footer kept the exact tagline and developer credit.
The responsive proof files use the `branding-quote-service` prefix in
the CMMS and CRM evidence directory. The approved artwork is unchanged.

### Work-order evidence and published procedures

Commercial source `40d53ea6cfeba4a98d0dbca14c35fd30ee028161` adds the
maintenance attachment form and links published procedures to their exact
SOP revisions. The Chromium proof uses a disposable PostgreSQL 18.7
database. It creates and approves a procedure, follows the work-order link,
uploads and downloads evidence, verifies closure, and checks the linked
CRM workflow. The four tested views fit 320, 375, 390, 768, 1024, 1440 and
1920 px without scoped axe violations. The 390 px artwork-blocked test
retains the approved tagline and developer credit. The branded local
captures are in the master qualification evidence directory. Follow the
[draft PR #25 checks](https://github.com/mdelphia85/CloudForge/pull/25) for
the exact branding SHA and hosted screenshot artifact.

The follow-up commercial runtime at
`f317f15014b50bba34e8f3fa3b77ae66d05a2778` optimizes the two aggregate
operations APIs. The approved artwork and view files are identical to
the preceding responsive checkpoint. The exact branding run continues
to exercise the aggregate operation and capture the seven-width evidence.

### Customer agreements

Commercial source `df24a557dddb55f72a6f8dda69298c34eb3b4c45` adds contracts,
service agreements, maintenance agreements and warranties to the authenticated
customer workspace. The branded browser suite opens the draft by keyboard,
verifies that draft authors lack the approval control, and approves a saved
revision in a separate administrator session. It checks the agreement form
and approved view at 320, 375, 390, 768, 1024, 1440 and 1920 px. Screenshot
indexes record the exact branded commit and supplement the historical
189-image evidence. Artwork, footer and social metadata remain unchanged.

### Customer Portal

The branding branch incorporates the dedicated customer portal from commercial
candidate `a1f648ab9ea06640b66e4ccb923766b5713fb1a5`. It uses the approved
compact logo, global footer, browser metadata and sharing artwork.
The hosted responsive suite exercises the sign-in-required state. The
isolated browser workflow exercises invitation, authenticator enrollment,
scoped equipment, persisted service request and revocation. It checks
the authenticated portal at the seven supported widths and checks the exact
footer tagline and developer credit with branding images blocked.
See draft PR #25 for the exact hosted SHA, run and image index. Manual
assistive-technology and owner visual acceptance remain open.
