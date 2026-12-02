# PostgreSQL 18 Debian scan findings

The Trivy report contains 101 high or critical package findings across the Debian packages and the Go standard library embedded in `gosu`. The table preserves per-package rows, including duplicates across packages. A dash in the fix column means the scan printed no fixed version for that row. These are component advisories. Reachability through CloudForge or the database container has not been established for individual rows. Keep the database network private and limit database and container access while the Debian profile remains in service.

The Debian listing includes operating-system utilities and libraries. The Go listing belongs to the bundled privilege helper `gosu`. The critical rows apply to Debian `libxml2` and the Go runtime embedded in `gosu`, respectively. The scan did not identify either critical row as a PostgreSQL server package finding. [Baseline Trivy job](https://github.com/mdelphia85/CloudForge/actions/runs/46284877481/job/141415125509)

| Component | Severity | Package | Advisory | Installed | Fixed in scan |
| --- | --- | --- | --- | --- | --- |
| Debian 13 | HIGH | bsdutils | CVE-2026-76642 | 1:2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | bsdutils | CVE-2026-78408 | 1:2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | bsdutils | CVE-2026-78409 | 1:2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | bsdutils | CVE-2026-78410 | 1:2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | dirmngr | CVE-2026-24882 | 2.4.7-21+deb13u1+b5 | — |
| Debian 13 | HIGH | gnupg | CVE-2026-24882 | 2.4.7-21+deb13u1 | — |
| Debian 13 | HIGH | gnupg-l10n | CVE-2026-24882 | 2.4.7-21+deb13u1 | — |
| Debian 13 | HIGH | gpg | CVE-2026-24882 | 2.4.7-21+deb13u1+b5 | — |
| Debian 13 | HIGH | gpg-agent | CVE-2026-24882 | 2.4.7-21+deb13u1+b5 | — |
| Debian 13 | HIGH | gpgconf | CVE-2026-24882 | 2.4.7-21+deb13u1+b5 | — |
| Debian 13 | HIGH | gpgsm | CVE-2026-24882 | 2.4.7-21+deb13u1+b5 | — |
| Debian 13 | HIGH | libacl1 | CVE-2026-54369 | 2.3.2-2+b1 | — |
| Debian 13 | HIGH | libblkid1 | CVE-2026-76642 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libblkid1 | CVE-2026-78408 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libblkid1 | CVE-2026-78409 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libblkid1 | CVE-2026-78410 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | liblastlog2-2 | CVE-2026-76642 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | liblastlog2-2 | CVE-2026-78408 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | liblastlog2-2 | CVE-2026-78409 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | liblastlog2-2 | CVE-2026-78410 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libmount1 | CVE-2026-76642 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libmount1 | CVE-2026-78408 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libmount1 | CVE-2026-78409 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libmount1 | CVE-2026-78410 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libncursesw6 | CVE-2025-69720 | 6.5+20250216-2 | — |
| Debian 13 | HIGH | libperl5.40 | CVE-2026-9538 | 5.40.1-6+deb13u1 | — |
| Debian 13 | HIGH | libsmartcols1 | CVE-2026-76642 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libsmartcols1 | CVE-2026-78408 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libsmartcols1 | CVE-2026-78409 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libsmartcols1 | CVE-2026-78410 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libsqlite3-0 | CVE-2026-119373 | 3.46.1-7+deb13u2 | — |
| Debian 13 | HIGH | libsqlite3-0 | CVE-2026-119374 | 3.46.1-7+deb13u2 | — |
| Debian 13 | HIGH | libsqlite3-0 | CVE-2026-119379 | 3.46.1-7+deb13u2 | — |
| Debian 13 | HIGH | libssl3t64 | CVE-2026-107494 | 3.5.9-1~deb13u1 | — |
| Debian 13 | HIGH | libssl3t64 | CVE-2026-124709 | 3.5.9-1~deb13u1 | — |
| Debian 13 | HIGH | libsystemd-shared | CVE-2026-16742 | 257.13-1~deb13u1 | — |
| Debian 13 | HIGH | libsystemd0 | CVE-2026-16742 | 257.13-1~deb13u1 | — |
| Debian 13 | HIGH | libtinfo6 | CVE-2025-69720 | 6.5+20250216-2 | — |
| Debian 13 | HIGH | libudev1 | CVE-2026-16742 | 257.13-1~deb13u1 | — |
| Debian 13 | HIGH | libuuid1 | CVE-2026-76642 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libuuid1 | CVE-2026-78408 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libuuid1 | CVE-2026-78409 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | libuuid1 | CVE-2026-78410 | 2.41.5-0+deb13u1 | — |
| Debian 13 | CRITICAL | libxml2 | CVE-2026-6653 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libxml2 | CVE-2026-74860 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libxml2 | CVE-2026-86138 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libxml2 | CVE-2026-86139 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libxml2 | CVE-2026-86140 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libxml2 | CVE-2026-86142 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libxml2 | CVE-2026-86143 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libxml2 | CVE-2026-86144 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | — |
| Debian 13 | HIGH | libzstd1 | CVE-2026-124851 | 1.5.7+dfsg-1 | 1.5.7+dfsg-1+deb13u1 |
| Debian 13 | HIGH | login | CVE-2026-76642 | 1:4.16.0-2+really2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | login | CVE-2026-78408 | 1:4.16.0-2+really2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | login | CVE-2026-78409 | 1:4.16.0-2+really2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | login | CVE-2026-78410 | 1:4.16.0-2+really2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | mount | CVE-2026-76642 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | mount | CVE-2026-78408 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | mount | CVE-2026-78409 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | mount | CVE-2026-78410 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | ncurses-base | CVE-2025-69720 | 6.5+20250216-2 | — |
| Debian 13 | HIGH | ncurses-bin | CVE-2025-69720 | 6.5+20250216-2 | — |
| Debian 13 | HIGH | openssl | CVE-2026-107494 | 3.5.9-1~deb13u1 | — |
| Debian 13 | HIGH | openssl | CVE-2026-124709 | 3.5.9-1~deb13u1 | — |
| Debian 13 | HIGH | openssl-provider-legacy | CVE-2026-107494 | 3.5.9-1~deb13u1 | — |
| Debian 13 | HIGH | openssl-provider-legacy | CVE-2026-124709 | 3.5.9-1~deb13u1 | — |
| Debian 13 | HIGH | perl | CVE-2026-9538 | 5.40.1-6+deb13u1 | — |
| Debian 13 | HIGH | perl-base | CVE-2026-9538 | 5.40.1-6+deb13u1 | — |
| Debian 13 | HIGH | perl-modules-5.40 | CVE-2026-9538 | 5.40.1-6+deb13u1 | — |
| Debian 13 | HIGH | systemd | CVE-2026-16742 | 257.13-1~deb13u1 | — |
| Debian 13 | HIGH | util-linux | CVE-2026-76642 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | util-linux | CVE-2026-78408 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | util-linux | CVE-2026-78409 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | util-linux | CVE-2026-78410 | 2.41.5-0+deb13u1 | — |
| Debian 13 | HIGH | zstd | CVE-2026-124851 | 1.5.7+dfsg-1 | 1.5.7+dfsg-1+deb13u1 |
| gosu (Go) | CRITICAL | stdlib | CVE-2025-68121 | v1.24.6 | 1.24.13, 1.25.7, 1.26.0-rc.3 |
| gosu (Go) | HIGH | stdlib | CVE-2025-61726 | v1.24.6 | 1.24.12, 1.25.6 |
| gosu (Go) | HIGH | stdlib | CVE-2025-61729 | v1.24.6 | 1.24.11, 1.25.5 |
| gosu (Go) | HIGH | stdlib | CVE-2026-111943 | v1.24.6 | 1.26.10, 1.27.3 |
| gosu (Go) | HIGH | stdlib | CVE-2026-25679 | v1.24.6 | 1.25.8, 1.26.1 |
| gosu (Go) | HIGH | stdlib | CVE-2026-27145 | v1.24.6 | 1.25.11, 1.26.4 |
| gosu (Go) | HIGH | stdlib | CVE-2026-32280 | v1.24.6 | 1.25.9, 1.26.2 |
| gosu (Go) | HIGH | stdlib | CVE-2026-32281 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-32283 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-33811 | v1.24.6 | 1.25.10, 1.26.3 |
| gosu (Go) | HIGH | stdlib | CVE-2026-33814 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-33818 | v1.24.6 | 1.25.13, 1.26.6, 1.27.0-rc.3 |
| gosu (Go) | HIGH | stdlib | CVE-2026-39820 | v1.24.6 | 1.25.10, 1.26.3 |
| gosu (Go) | HIGH | stdlib | CVE-2026-39821 | v1.24.6 | 1.25.13, 1.26.6, 1.27.0-rc.3 |
| gosu (Go) | HIGH | stdlib | CVE-2026-39822 | v1.24.6 | 1.25.12, 1.26.5, 1.27.0-rc.2 |
| gosu (Go) | HIGH | stdlib | CVE-2026-39836 | v1.24.6 | 1.25.10, 1.26.3 |
| gosu (Go) | HIGH | stdlib | CVE-2026-42499 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-42504 | v1.24.6 | 1.25.11, 1.26.4 |
| gosu (Go) | HIGH | stdlib | CVE-2026-56853 | v1.24.6 | 1.25.13, 1.26.6, 1.27.0-rc.3 |
| gosu (Go) | HIGH | stdlib | CVE-2026-56858 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-56859 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-56860 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-56862 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-78667 | v1.24.6 | 1.26.9, 1.27.2 |
| gosu (Go) | HIGH | stdlib | CVE-2026-78669 | v1.24.6 | — |
| gosu (Go) | HIGH | stdlib | CVE-2026-97031 | v1.24.6 | — |

## Debian remediation availability check

The Debian amd64 Trixie package index still lists libxml2
`2.12.7+dfsg+really2.9.14-2.1+deb13u3`, the version reported for
CVE-2026-6653 in the baseline. The security index lists
`2.12.7+dfsg+really2.9.14-2.1+deb13u1`. Those indexes did not supply a
newer libxml2 package for this Debian baseline. The candidate selects
the validated Alpine image for fresh on-premises deployments. Existing
Debian data can originate a logical migration rehearsal. [Debian package index](https://deb.debian.org/debian/dists/trixie/main/binary-amd64/Packages.xz)
[Debian security package index](https://security.debian.org/debian-security/dists/trixie-security/main/binary-amd64/Packages.xz)

## Low and medium findings from the baseline Alpine images

Trivy reported the OpenSSL rows for both `libcrypto3` and `libssl3`
in the app and database images, and the zlib row for the application
image. The Alpine 3.24 package index supplies the fixed versions below.
Exposure notes describe affected library features. Application reachability
and exploitability have not been demonstrated.

| Advisory | Package | Baseline | Alpine fix | Runtime exposure and potential impact |
| --- | --- | --- | --- | --- |
| CVE-2026-107496 | libcrypto3, libssl3 | 3.5.9-r0 | 3.5.9-r1 | CMS certificate processing can cause denial of service. No CloudForge CMS workflow was identified. |
| CVE-2026-95691 | libcrypto3, libssl3 | 3.5.9-r0 | 3.5.9-r1 | OpenSSL QUIC processing can cause denial of service. The supplied application and database listeners use TCP. |
| CVE-2026-95692 | libcrypto3, libssl3 | 3.5.9-r0 | 3.5.9-r1 | OpenSSL out-of-bounds read can deny service in the affected code path. Runtime reachability was not established. |
| CVE-2026-88822 | libcrypto3, libssl3 | 3.5.9-r0 | 3.5.9-r1 | The advisory describes possible disclosure from uninitialized memory in affected cryptographic processing. Runtime reachability was not established. |
| CVE-2026-88823 | libcrypto3, libssl3 | 3.5.9-r0 | 3.5.9-r1 | Affected OpenSSL processing may bypass message authentication. Runtime reachability was not established. |
| CVE-2026-4738 | zlib | 1.3.2-r1 | 1.4-r0 | The advisory describes a memory-buffer bounds defect. The affected dependency is present in the application image. Runtime reachability was not established. |

The image recipes install those Alpine revisions from the distribution
repository. The container rescan determines closure. Findings that remain
after rescanning require explicit residual-risk review by the security and
release owners.
[Baseline vulnerability table](https://github.com/mdelphia85/CloudForge/actions/runs/46342851457/job/141598287753)

The pinned OpenSSL revision failed to resolve in a later hosted APK index
even though Alpine's official CDN still served the signed `3.5.9-r1`
artifacts. The build now fetches those pinned packages from Alpine and
lets APK verify their signatures against the base-image trust store.
It checks both installed versions before packaging. The security revision
and vulnerability gates remain unchanged.

The same stale-index error affected the application runtime base. Both image
builds now use one signed-package installation script with the same pinned
revision and post-install checks.

CI [46661708021](https://github.com/mdelphia85/CloudForge/actions/runs/46661708021)
later reported two high and two low OpenSSL findings per image in the
application, PostgreSQL, and upstream ClamAV images. Both shared-library
packages were installed at `3.5.9-r1`. Alpine lists `3.5.9-r2` as the fix
for CVE-2026-124709 and CVE-2026-107493. The shared signed-package
installer now pins `3.5.9-r2`. The ClamAV image is built from the
upstream digest identified in the scan and uses that same installer.
CI uses the derived image for scanning, bundled-signature operation,
offline packaging, and recovery. The image gate continues to fail on
high or critical findings.

CI [46791250569](https://github.com/mdelphia85/CloudForge/actions/runs/46791250569)
reported a later OpenSSL advisory against 3.5.9-r2 and a BusyBox advisory
against 1.37.0-r31. The shared Alpine installer pins signed OpenSSL
3.5.10-r0 for CVE-2026-107494 and BusyBox 1.37.0-r32 for CVE-2026-140044.
The image gate continues to fail on high and critical findings.
