FROM node:20-alpine

RUN apk add --no-cache fontconfig font-noto

WORKDIR /app

COPY client/package.json client/package-lock.json* ./client/
RUN cd client && npm ci

COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm ci --omit=dev

COPY client/ ./client/
ARG VITE_ARTIFACTS_ENABLED=false
ENV VITE_ARTIFACTS_ENABLED=$VITE_ARTIFACTS_ENABLED
RUN cd client && npm run build

COPY server/ ./server/

RUN mkdir -p /app/server/data

EXPOSE 3001

WORKDIR /app/server
CMD ["node", "index.js"]
