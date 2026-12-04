const test = require('node:test');
const assert = require('node:assert/strict');
const { validateUrl } = require('../src/services/youtube');

test('YouTube links are accepted with or without https://', () => {
  assert.equal(validateUrl('www.youtube.com/watch?v=p6z3AECTDtU'), 'https://www.youtube.com/watch?v=p6z3AECTDtU');
  assert.equal(validateUrl('  youtu.be/p6z3AECTDtU '), 'https://youtu.be/p6z3AECTDtU');
  assert.equal(validateUrl('https://m.youtube.com/shorts/abc'), 'https://m.youtube.com/shorts/abc');
  assert.equal(validateUrl('http://youtube.com/watch?v=x'), 'http://youtube.com/watch?v=x');
  assert.throws(() => validateUrl('example.com/watch?v=x'), /youtube\.com или youtu\.be/);
  assert.throws(() => validateUrl('ftp://youtube.com/x'), /youtube\.com или youtu\.be/);
  assert.throws(() => validateUrl(''), /Вставь ссылку/);
});
