FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4
WORKDIR /app
COPY server.mjs ./
COPY public ./public
RUN mkdir /app/data && chown node:node /app/data && chmod 700 /app/data
ENV PORT=8081 DB_PATH=/app/data/amigo.sqlite
USER node
EXPOSE 8081
CMD ["node", "server.mjs"]
