FROM clamav/clamav:stable@sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56

RUN --mount=type=bind,source=install-pinned-openssl.sh,target=/tmp/install-pinned-openssl.sh \
    sh /tmp/install-pinned-openssl.sh
