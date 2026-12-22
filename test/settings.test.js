import { test } from 'node:test';
import assert from 'node:assert/strict';

import { validate, withDefaults } from '../src/admin/settings.js';

const unit = 'ca-app-pub-9915958496688455/4704201060';
const body = (live, banner) => ({
  live_native: { ...live, ios: unit, android: unit },
  schedule_banner: { ...banner, ios: unit, android: unit },
});

test('admob_units: 영역별 사용 여부를 저장한다', () => {
  const { value } = validate('admob_units', body({ enabled: false }, { enabled: true }));
  assert.equal(value.live_native.enabled, false);
  assert.equal(value.schedule_banner.enabled, true);
  assert.equal(value.live_native.ios, unit);
});

test('admob_units: 사용 여부가 없으면(예전 형식) 켜짐', () => {
  const { value } = validate('admob_units', body({}, {}));
  assert.equal(value.live_native.enabled, true);
  assert.equal(value.schedule_banner.enabled, true);
});

test('admob_units: 사용 여부가 불린이 아니면 400', () => {
  assert.match(validate('admob_units', body({ enabled: 'no' }, {})).error, /사용 여부/);
});

test('admob_units: 예전에 저장된 값에도 enabled 기본값(켜짐)이 붙는다', () => {
  const v = withDefaults('admob_units', { live_native: { ios: unit, android: unit } });
  assert.equal(v.live_native.enabled, true);
  assert.equal(v.schedule_banner.enabled, true);
});

for (const key of ['music_audio_ads', 'youtube_audio_ads']) {
  test(`${key}: 독립 지면·횟수 제한·기본값과 입력 검사`, () => {
    const id = key === 'music_audio_ads' ? 'inlive-61539' : 'youtube-video-abcdefghijk';
    const value = { preroll: { enabled: false, media_script_no: 'default-slot', min_interval_sec: 90, channels: { [id]: ' channel-slot ' } } };
    assert.deepEqual(validate(key, value).value.preroll, { ...value.preroll, channels: { [id]: 'channel-slot' } });
    assert.equal(withDefaults(key, undefined).preroll.min_interval_sec, 10);
    for (const interval of [-1, 1.5, 86401, '10']) assert.ok(validate(key, { preroll: { ...value.preroll, min_interval_sec: interval } }).error);
    assert.ok(validate(key, { preroll: { ...value.preroll, channels: { 'kbs-1radio': 'wrong-group' } } }).error);
    assert.ok(validate(key, { preroll: { ...value.preroll, channels: { [id]: 'bad slot!' } } }).error);
    assert.deepEqual(validate(key, { preroll: { ...value.preroll, channels: { [id]: '' } } }).value.preroll.channels, {});
  });
}

test('뮤직 라이브 방송국 지면은 방송 종료 후에도 유효하며 라디오 설정과 섞이지 않는다', () => {
  const preroll = { enabled: true, media_script_no: 'default', min_interval_sec: 0, channels: { 'inlive-live-station1': 'live-slot' } };
  assert.equal(validate('music_audio_ads', { preroll }).value.preroll.channels['inlive-live-station1'], 'live-slot');
  assert.ok(validate('youtube_audio_ads', { preroll }).error);
  assert.ok(validate('audio_ads', { launch: { enabled: true, media_script_no: 'launch' }, preroll }, { channelIds: ['kbs-1radio'] }).error);
});


test('팟캐스트 광고(asmr_audio_ads)는 팟캐스트 채널 지면만 허용하고 라이브·유튜브와 독립적으로 저장한다', () => {
  const preroll = { enabled: false, media_script_no: 'asmr-default', min_interval_sec: 120, channels: { 'inlive-61545': 'rain-slot', 'podcast-3': 'economy-slot' } };
  assert.deepEqual(validate('asmr_audio_ads', { preroll }).value.preroll, preroll);
  assert.ok(validate('asmr_audio_ads', { preroll: { ...preroll, channels: { 'inlive-live-station1': 'live-slot' } } }).error);
  assert.ok(validate('asmr_audio_ads', { preroll: { ...preroll, min_interval_sec: -1 } }).error);
  assert.equal(withDefaults('asmr_audio_ads', undefined).preroll.min_interval_sec, 10);
  const inherited = withDefaults('asmr_audio_ads', { preroll: { ...preroll, channels: { 'inlive-61545': 'rain-slot', 'inlive-live-station1': 'live-slot' } } });
  assert.deepEqual(inherited.preroll.channels, { 'inlive-61545': 'rain-slot' });
  assert.equal(inherited.preroll.min_interval_sec, 120);
});
