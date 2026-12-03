FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY scripts ./scripts
COPY db ./db
# 어드민 '채널 URL' 탭이 docs/channels-sample.md 를 읽는다 (.dockerignore 의 *.md 는 루트 파일만 뺀다)
COPY docs ./docs

# 테스트 APK 보관 폴더(docker-compose 의 apk 볼륨). 볼륨을 처음 만들 때 이 소유자(node)를 물려받는다
RUN mkdir -p /app/downloads && chown node:node /app/downloads

USER node
EXPOSE 4100
CMD ["node", "src/server.js"]
