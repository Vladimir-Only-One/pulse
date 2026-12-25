const test = require('node:test');
const assert = require('node:assert/strict');
const { validDay } = require('../server');
const day = { date:'2026-12-18', steps:57, calories:12.5, heart:[{time:'2026-12-18T12:00:00Z',bpm:72}] };
test('accepts a valid daily snapshot', () => assert.equal(validDay(day), true));
test('rejects invalid dates and negative metrics', () => {
  for (const change of [{date:'2026-02-31'}, {steps:-1}, {steps:1.5}, {calories:-3}, {heart:[{time:'bad',bpm:72}]}])
    assert.equal(validDay({...day,...change}), false);
});

test('validates individual heart rate samples', () => {
  assert.equal(validDay({...day, heartSamples:[{time:'2026-12-18T12:00:15Z',bpm:145}]}), true);
  assert.equal(validDay({...day, heartSamples:[{time:'bad',bpm:145}]}), false);
  assert.equal(validDay({...day, heartSamples:[{time:'2026-12-18T12:00:15Z',bpm:500}]}), false);
});
