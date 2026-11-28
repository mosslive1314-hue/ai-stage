FROM alpine:3.24.4
RUN apk add --no-cache bash ca-certificates nginx openssh-client gettext-envsubst \
    && adduser -D -u 1000 stage
WORKDIR /app
COPY nginx.conf /app/nginx.conf
COPY publicAssets.tar.gz /app/publicAssets.tar.gz
RUN mkdir /app/web && tar -xzf /app/publicAssets.tar.gz -C /app/web \
    && find /app/web/assets -type f \( -name '*.js' -o -name '*.css' -o -name '*.svg' \) -exec gzip -k -9 {} \;
COPY --chmod=755 startGateway.sh /app/startGateway.sh
USER stage
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=6s --start-period=45s \
    CMD wget -q -T 5 -O /dev/null http://127.0.0.1:7860/ || exit 1
ENTRYPOINT ["/app/startGateway.sh"]
