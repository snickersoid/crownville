FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY index.js ./
COPY start-art ./start-art

EXPOSE 3003

CMD ["node", "index.js"]
