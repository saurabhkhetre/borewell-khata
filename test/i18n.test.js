// Every piece of text the app can show must be translated in every language, with its {placeholders} intact.
// Run with: npm test      List what a language is missing: node test/i18n.test.js mr
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const www = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(www, f), 'utf8');
const unq = s => s.replace(/\\(['"])/g, '$1');

function keys() {
  const app = read('app.js'), core = read('core.js');
  let html = read('index.html');
  const found = new Set();
  // t('...') and t("...") calls; t(cond ? 'a' : 'b') lists both
  for (const m of app.matchAll(/\bt\(((?:[^()'"]|'(?:\\.|[^'])*'|"(?:\\.|[^"])*")*)[,)]/g))
    for (const s of m[1].matchAll(/'((?:\\.|[^'])*)'|"((?:\\.|[^"])*)"/g)) found.add(unq(s[1] ?? s[2]));
  // lists of headings translated together: head([...]) and [...].map(h => t(h))
  for (const m of app.matchAll(/(?:head\(\[|\[)([^\[\]]*)\](?:\)|\.map\(h => t\(h\)\))/g))
    if (/head\(\[|map\(h => t/.test(m[0])) for (const s of m[1].matchAll(/'([^']+)'/g)) found.add(s[1]);
  // values that are stored in English and shown with t(value)
  const list = (src, name) => (src.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`)) || ['', ''])[1].match(/'[^']*'/g).map(s => s.slice(1, -1));
  for (const k of [...list(app, 'OUT'), ...list(app, 'IN'), 'Cash', 'UPI', 'Bank', 'L', 'ft', 'this phone', 'another app', 'Google Drive']) found.add(k);
  for (const m of core.matchAll(/return '([^']+)';/g)) found.add(m[1]);                                 // amountError messages
  for (const m of core.match(/const FIELDS = \{([^}]*)\}/)[1].matchAll(/'([^']+)'/g)) found.add(m[1]);
  for (const m of app.match(/const OPS = \{([^}]*)\}/)[1].matchAll(/: '([^']+)'/g)) found.add(m[1]);
  // fixed text in index.html (not in <style>, <script>, icons or blocks marked data-keep)
  html = html.replace(/<(style|script|svg)[\s\S]*?<\/\1>/g, '').replace(/<[^>]*data-keep[^>]*>[\s\S]*?<\/(div|b)>/g, '');
  for (const m of html.matchAll(/>([^<]+)</g)) { const s = m[1].trim(); if (/[A-Za-z]/.test(s)) found.add(s.replace(/&amp;/g, '&')); }
  for (const m of html.matchAll(/(?:placeholder|aria-label)="([^"]+)"/g)) found.add(m[1]);
  found.delete(''); found.delete('Borewell Khata ');
  return [...found].filter(k => /[A-Za-z]/.test(k)).sort();
}
function languages() {
  const ctx = {LANG: {}};
  for (const f of fs.readdirSync(path.join(www, 'lang'))) vm.runInNewContext(fs.readFileSync(path.join(www, 'lang', f), 'utf8'), ctx);
  return ctx.LANG;
}
const holes = s => (s.match(/\{\w+\}/g) || []).sort().join();

if (require.main === module && !process.env.NODE_TEST_CONTEXT) {
  const want = process.argv[2], all = keys(), have = want ? languages()[want] || {} : {};
  for (const k of all) if (!have[k]) console.log(JSON.stringify(k));
  console.error(`${all.length} keys${want ? `, ${all.filter(k => !have[k]).length} missing in ${want}` : ''}`);
} else {
  const all = keys(), langs = languages();
  test('all five languages are present', () => assert.deepEqual(Object.keys(langs).sort(), ['hi', 'kn', 'mr', 'ta', 'te']));
  for (const [code, dict] of Object.entries(langs)) {
    test(`${code}: every text is translated, placeholders intact, nothing stale`, () => {
      assert.deepEqual(all.filter(k => !dict[k]), [], 'missing translations');
      assert.deepEqual(Object.keys(dict).filter(k => holes(k) !== holes(dict[k])), [], 'placeholders changed');
      assert.deepEqual(Object.keys(dict).filter(k => !all.includes(k)), [], 'translations for text the app no longer shows');
    });
  }
}
