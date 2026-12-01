// 테스트용 Android APK 공개 다운로드 (로그인 없음)
//
// GET /download          다운로드 페이지(휴대폰: 내려받기 버튼, PC: 휴대폰으로 찍을 QR 코드)
// GET /download/mhz.apk  APK 파일
// GET /download/info     지금 올라간 APK 정보(JSON)
//
// 파일은 어드민 'APK 배포' 탭에서 올린다(src/admin/routes.js → store.js).

import { readFileSync } from 'node:fs';

import { apkStream, currentApk } from './store.js';

const PAGE = readFileSync(new URL('./page.html', import.meta.url), 'utf8');

export default async function downloadRoutes(app) {
  app.addHook('onSend', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
  });

  app.get('/download', async (_req, reply) => {
    reply.header(
      'content-security-policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
    );
    return reply.type('text/html; charset=utf-8').send(PAGE);
  });
  app.get('/download/', async (_req, reply) => reply.redirect('/download'));

  app.get('/download/info', async () => ({ apk: await currentApk() }));

  app.get('/download/mhz.apk', async (_req, reply) => {
    const meta = await currentApk();
    if (!meta) return reply.code(404).send({ error: '아직 올라간 APK 가 없어요' });
    const name = `mhz-${meta.version.replace(/[^0-9A-Za-z.]+/g, '-').replace(/^-|-$/g, '')}.apk`;
    reply
      .type('application/vnd.android.package-archive')
      .header('content-length', meta.size)
      .header('content-disposition', `attachment; filename="${name}"`);
    return reply.send(apkStream());
  });
}
