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
