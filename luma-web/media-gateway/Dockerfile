FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/* && mkdir /work && chown node:node /work
WORKDIR /app
COPY server.mjs config.mjs protocol.mjs upstream.mjs hls.mjs safari-hls.mjs convert.mjs sources.koyeb.json ./
USER node
ENV PORT=8080 LUMA_MEDIA_CONFIG=/run/secrets/luma-media-config.json
EXPOSE 8080
CMD ["node", "server.mjs"]
