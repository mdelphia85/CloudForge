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
