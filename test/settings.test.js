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
