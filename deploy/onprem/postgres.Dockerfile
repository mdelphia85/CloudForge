FROM postgres:18.7-alpine3.24@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71

# The upstream entrypoint calls gosu only to switch to the postgres user.
# Alpine's packaged su-exec provides the same command form without a Go runtime.
RUN apk add --no-cache 'libxml2=2.13.9-r5' 'su-exec=0.3-r0' \
    && rm /usr/local/bin/gosu \
    && ln -s "$(command -v su-exec)" /usr/local/bin/gosu
