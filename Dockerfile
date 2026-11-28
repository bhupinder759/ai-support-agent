FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm i tsx@4 --no-save
COPY tsconfig.json ./
COPY src ./src
COPY public ./public
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/app.db
VOLUME /data
EXPOSE 3000
USER node
CMD ["npx", "tsx", "src/index.ts"]
