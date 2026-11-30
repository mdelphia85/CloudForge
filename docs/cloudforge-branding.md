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
