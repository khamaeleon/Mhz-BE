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

/** 어드민 페이지 CSP. 웹 앱 주소만 iframe 으로 넣을 수 있고, 어드민 자체는 다른 곳에 넣을 수 없다 */
export function adminCsp(webOrigin) {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    `frame-src ${webOrigin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}
