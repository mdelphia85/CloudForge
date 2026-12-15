FROM postgres:18.7-alpine3.24@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71 AS patched

# Direct package paths avoid a stale Alpine index without weakening APK verification.
RUN --mount=type=bind,source=install-pinned-openssl.sh,target=/tmp/install-pinned-openssl.sh \
    sh /tmp/install-pinned-openssl.sh 'libxml2=2.13.9-r5' 'su-exec=0.3-r0' 'krb5-libs=1.22.4-r0' \
    && sed -i 's/exec gosu postgres/exec su-exec postgres/' /usr/local/bin/docker-entrypoint.sh \
    && grep -Fq 'exec su-exec postgres' /usr/local/bin/docker-entrypoint.sh \
    && rm /usr/local/bin/gosu

# Export the patched filesystem only, so the image archive does not ship
# the original gosu executable in an inherited layer.
FROM scratch
COPY --from=patched / /
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    LANG=en_US.utf8 \
    PG_MAJOR=18 \
    PG_VERSION=18.7 \
    PGDATA=/var/lib/postgresql/18/docker
VOLUME ["/var/lib/postgresql"]
EXPOSE 5432
STOPSIGNAL SIGINT
COPY --chmod=755 postgres-entrypoint.sh /usr/local/bin/cloudforge-postgres-entrypoint
COPY --chmod=755 postgres-init-marker.sh /docker-entrypoint-initdb.d/90-cloudforge-storage-profile.sh
ENTRYPOINT ["cloudforge-postgres-entrypoint"]
CMD ["postgres"]
