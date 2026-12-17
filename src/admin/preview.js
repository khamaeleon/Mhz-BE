// 어드민 왼쪽 모바일 미리보기: 웹 앱(MHz-FE 웹 버전)을 iframe 으로 띄운다.
// 주소는 .env 의 WEB_APP_URL(없거나 잘못되면 기본 주소). iframe 은 이 주소만 허용한다(CSP frame-src).

export const DEFAULT_WEB_APP_ORIGIN = 'https://mhz.adpilot.co.kr';

/** http(s) 주소면 그 origin(스킴·호스트·포트), 아니면 기본 주소 */
export function webAppOrigin(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch {}
  return DEFAULT_WEB_APP_ORIGIN;
}

// 여러 앱 어드민을 한 화면에 모은 허브(admin-hub)만 이 어드민을 iframe 으로 띄울 수 있다.
// .env 의 ADMIN_HUB_ORIGINS(공백·쉼표 구분 https 주소)로 바꿀 수 있다.
export const DEFAULT_HUB_ORIGINS = ['https://admin.adpilot.co.kr'];

/** 허브 주소 목록: https origin 만 남긴다. 없거나 모두 잘못되면 기본 주소 */
export function hubOrigins(value) {
  const list = String(value ?? '').split(/[\s,]+/).flatMap((v) => {
    try {
      const url = new URL(v);
      return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1' ? [url.origin] : [];
    } catch { return []; }
  });
  return list.length ? [...new Set(list)] : DEFAULT_HUB_ORIGINS;
}

/** 어드민 페이지 CSP. 웹 앱 주소와 같은 서버(스플래시 시안 /design/splash)만 iframe 으로 넣을 수 있고, 어드민 자체는 허브에만 넣을 수 있다 */
export function adminCsp(webOrigin, hubs = DEFAULT_HUB_ORIGINS) {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    `frame-src 'self' ${webOrigin}`,
    `frame-ancestors 'self' ${hubs.join(' ')}`,
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}
