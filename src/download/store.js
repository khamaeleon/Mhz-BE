// 테스트용 Android APK 보관소.
// 파일은 APK_DIR(기본 /app/downloads — docker-compose 의 apk 볼륨)에 mhz.apk + meta.json 으로 둔다.
// 어드민 'APK 배포' 탭이 조각으로 올리고(routes.js), 공개 페이지 GET /download 가 내려준다.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const APK_DIR = process.env.APK_DIR || '/app/downloads';
const APK_PATH = join(APK_DIR, 'mhz.apk');
const META_PATH = join(APK_DIR, 'meta.json');

/** 조각 하나의 최대 크기. nginx 기본 요청 크기 제한(1MB)보다 작게 */
export const CHUNK_MAX = 768 * 1024;
export const APK_MAX = 300 * 1024 * 1024;
export const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.\-_ ()]{0,39}$/;

/** 지금 올라가 있는 APK 정보 (없으면 null) */
export async function currentApk() {
  try {
    const meta = JSON.parse(await readFile(META_PATH, 'utf8'));
    await stat(APK_PATH);
    return meta;
  } catch {
    return null;
  }
}

export function apkStream() {
  return createReadStream(APK_PATH);
}

/* ---------- 조각 업로드 (한 번에 하나) ---------- */

let upload = null; // { id, version, size, received, path, hash, startedAt }

export async function startUpload({ size, version }) {
  if (!Number.isInteger(size) || size <= 0 || size > APK_MAX) return { error: `파일 크기가 올바르지 않아요 (최대 ${APK_MAX / 1024 / 1024}MB)` };
  if (typeof version !== 'string' || !VERSION_RE.test(version.trim())) return { error: '버전을 1.0.0 처럼 넣어 주세요' };
  await cancelUpload(); // 끝나지 않은 이전 업로드는 버린다
  await mkdir(APK_DIR, { recursive: true });
  const id = createHash('sha256').update(`${Date.now()}:${Math.random()}`).digest('hex').slice(0, 16);
  const path = join(APK_DIR, `.upload-${id}`);
  await writeFile(path, '');
  upload = { id, version: version.trim(), size, received: 0, path, hash: createHash('sha256'), startedAt: Date.now() };
  return { id, chunkSize: CHUNK_MAX };
}

export async function appendChunk(id, offset, buf) {
  if (!upload || upload.id !== id) return { error: '업로드가 없어요. 처음부터 다시 올려 주세요' };
  if (offset !== upload.received) return { error: `조각 순서가 맞지 않아요 (받은 크기 ${upload.received})` };
  if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > CHUNK_MAX) return { error: '조각 크기가 올바르지 않아요' };
  if (upload.received + buf.length > upload.size) return { error: '파일 크기보다 많이 받았어요' };
  if (offset === 0 && !(buf[0] === 0x50 && buf[1] === 0x4b)) return { error: 'APK(zip) 파일이 아니에요' };
  const fh = await open(upload.path, 'a');
  try {
    await fh.write(buf);
  } finally {
    await fh.close();
  }
  upload.hash.update(buf);
  upload.received += buf.length;
  return { received: upload.received };
}

export async function finishUpload(id) {
  if (!upload || upload.id !== id) return { error: '업로드가 없어요. 처음부터 다시 올려 주세요' };
  if (upload.received !== upload.size) return { error: `아직 다 받지 못했어요 (${upload.received}/${upload.size})` };
  const meta = {
    version: upload.version,
    size: upload.size,
    sha256: upload.hash.digest('hex'),
    uploadedAt: new Date().toISOString(),
  };
  await rename(upload.path, APK_PATH);
  await writeFile(META_PATH, JSON.stringify(meta));
  upload = null;
  return { meta };
}

export async function cancelUpload() {
  if (!upload) return;
  await rm(upload.path, { force: true });
  upload = null;
}
