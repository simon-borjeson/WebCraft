FROM node:20-alpine
WORKDIR /app
COPY server/package*.json ./server/
RUN cd server && npm install
COPY server ./server
COPY client ./client
COPY shared ./shared
EXPOSE 3000
CMD ["node", "server/src/index.js"]
