const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');
const { setImmediate: settle } = require('node:timers/promises');

// Run the page handlers without loading the CDN or contacting the worker.
const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const clickHandler = html.match(/<button\b[^>]*\bonclick="([^"]+)"/)[1];

function page() {
  let keypress;
  const url = { value: 'https://example.invalid/first', addEventListener(event, listener) {
    if (event === 'keypress') keypress = listener;
  } };
  const result = { innerHTML: '' };
  const submitBtn = { disabled: false };
  const requests = [];
  const context = createContext({
    document: { getElementById: id => ({ url, result, submitBtn })[id] },
    marked: { parse: value => value },
    fetch: (_endpoint, options) => new Promise((resolve, reject) => {
      requests.push({ body: JSON.parse(options.body), resolve, reject });
    })
  });
  runInContext(script, context);
  return { url, result, submitBtn, requests, enter: () => keypress({ key: 'Enter' }),
    click() { if (!submitBtn.disabled) runInContext(clickHandler, context); } };
}

test('only one request while pending; Enter and click work again after completion', async () => {
  const p = page();
  p.enter();
  p.enter();
  p.click();
  assert.equal(p.requests.length, 1);
  assert.equal(p.submitBtn.disabled, true);
  p.requests[0].resolve({ ok: true, text: async () => '{"summary":"first done"}' });
  await settle();
  assert.match(p.result.innerHTML, /first done/);
  assert.equal(p.submitBtn.disabled, false);

  p.url.value = 'https://example.invalid/next';
  p.click();
  p.enter();
  assert.equal(p.requests.length, 2);
  assert.equal(p.requests[1].body.url, p.url.value);
  p.requests[1].reject(new Error('test failure'));
  await settle();
  assert.match(p.result.innerHTML, /test failure/);
  assert.equal(p.submitBtn.disabled, false);
  p.enter();
  assert.equal(p.requests.length, 3);
  p.requests[2].resolve({ ok: true, text: async () => '{"summary":"retry worked"}' });
  await settle();
  assert.match(p.result.innerHTML, /retry worked/);
});

test('empty input validates locally; editing while pending does not replace the loading state', () => {
  const p = page();
  p.url.value = ' ';
  p.enter();
  assert.equal(p.requests.length, 0);
  assert.match(p.result.innerHTML, /URLを入力してください/);
  p.url.value = 'https://example.invalid/test';
  p.enter();
  const loading = p.result.innerHTML;
  p.url.value = '';
  p.enter();
  assert.equal(p.requests.length, 1);
  assert.equal(p.result.innerHTML, loading);
});
