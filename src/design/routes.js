// 디자인 시안 공개 페이지 (로그인 없음 — 시안을 밖에 전달하려고 어드민과 분리, 2026-12-17)
//
// GET /design/splash               앱 스플래시 시안(1·3·4번) 페이지
// GET /design/splash?download=1    같은 파일 내려받기
//
// 파일은 배경·로고를 안에 넣은 단일 HTML(MHz-FE assets/design/splash-bg/splash-options-1-3-4.html 복사본).
// 시안을 바꾸면 그 파일을 다시 복사한다. 어드민 '가이드 > 스플래시 시안' 탭도 이 주소를 iframe 으로 띄운다.

import { readFileSync } from 'node:fs';

const SPLASH = readFileSync(new URL('./splash-options.html', import.meta.url));
export const SPLASH_PATH = '/design/splash';
// 스크립트·스타일·이미지를 모두 안에 담고 있어 밖으로 나가는 요청이 없다. 같은 주소(어드민) iframe 에만 넣을 수 있다
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

export default async function designRoutes(app) {
  app.get(SPLASH_PATH, async (req, reply) => {
    reply
      .header('content-security-policy', CSP)
      .header('x-frame-options', 'SAMEORIGIN')
      .header('x-content-type-options', 'nosniff')
      .header('x-robots-tag', 'noindex, nofollow') // 검색에는 나오지 않게
      .header('cache-control', 'public, max-age=300');
    if (req.query?.download === '1') reply.header('content-disposition', 'attachment; filename="mhz-splash-options-1-3-4.html"');
    return reply.type('text/html; charset=utf-8').send(SPLASH);
  });
}
