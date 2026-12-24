FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y ffmpeg tesseract-ocr && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm test && npm prune --omit=dev
USER node
CMD ["npm", "start"]
