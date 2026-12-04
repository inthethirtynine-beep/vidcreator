const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, fitClip } = require('../public/js/ad-schedule');

const picture = { id: 'p', animated: false };
const clip = { id: 'v', animated: true, duration: 10 };
const lookup = id => ({ p: picture, v: clip }[id] || null);
const base = { enabled: true, assetIds: ['p'], count: 2, duration: 6, firstStart: 26, minGap: 8, endPadding: 3, freezeOnAd: false };

// Fit the shared settings to every video of a pack, then schedule them all at once like the renderer.
function schedule(config, durations) {
  const segments = durations.map((duration, index) => ({ index, start: 0, end: duration, duration }));
  const clips = Object.fromEntries(durations.map((d, i) => [i, fitClip(config, d, lookup)]));
  return plan({ ...config, clips }, segments, lookup);
}

test('a pack of videos of any length is scheduled without errors', () => {
  const plans = schedule(base, [600, 90, 30, 12, 5]);
  assert.equal(plans[0].length, 2, 'long video keeps both shows');
  assert.equal(plans[0][0].start, 26, 'long video keeps the chosen first show');
  assert.equal(plans[1].length, 2);
  assert.ok(plans[2][0].start < 26, 'first show moves earlier on a short video');
  assert.equal(plans[3].length, 1, '12 s video has room for one show only');
  for (const [i, events] of plans.entries()) assert.ok(events.length >= 1, `video ${i} still gets a banner`);
  assert.ok(plans[4][0].duration < 6, 'a picture banner gets shorter on a 5 s video');
});

test('a video banner longer than the video is skipped unless the frame freezes', () => {
  const config = { ...base, assetIds: ['v'] };
  assert.equal(schedule(config, [6])[0].length, 0);
  const frozen = schedule({ ...config, freezeOnAd: true }, [6, 300]);
  assert.equal(frozen[0].length, 1, 'with the freeze the 10 s banner fits a 6 s video');
  assert.equal(frozen[1].length, 2);
});

test('banners rotate across the videos of a pack', () => {
  const plans = schedule({ ...base, assetIds: ['p', 'v'], rotation: 'clip' }, [120, 120, 120]);
  assert.deepEqual(plans.map(events => events[0].assetId), ['p', 'v', 'p']);
});
