// Languages. Each file in www/lang/ adds one: LANG.mr = {'English text': 'मराठी मजकूर', ...}.
// The English text itself is the key, and anything not yet translated simply shows in English.
// Stored data never changes with the language: categories etc. are saved in English and only shown translated.
'use strict';
const LANG = {};
const LANGS = [['mr', 'मराठी'], ['hi', 'हिन्दी'], ['ta', 'தமிழ்'], ['te', 'తెలుగు'], ['kn', 'ಕನ್ನಡ'], ['en', 'English']];
const LANG_KEY = 'borewell-khata-lang';
let lang = localStorage.getItem(LANG_KEY) || '';

function t(text, vars) {
  let out = (LANG[lang] && LANG[lang][text]) || text;
  for (const k in vars || {}) out = out.split('{' + k + '}').join(vars[k]);
  return out;
}
// dates and month names in the chosen language, digits always 0-9
const locale = () => ({mr: 'mr-IN', hi: 'hi-IN', ta: 'ta-IN', te: 'te-IN', kn: 'kn-IN'}[lang] || 'en-IN') + '-u-nu-latn';

// The fixed text in index.html: remember each English original once, before any data is drawn,
// then translate those exact spots whenever the language changes (so a customer named "Other" is never touched).
const staticText = [];
function captureStatic() {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.nodeValue.trim() && !n.parentElement.closest('script,style,svg,[data-keep]') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT});
  for (let n; (n = walk.nextNode());) staticText.push([n, n.nodeValue.trim()]);
  for (const a of ['placeholder', 'aria-label']) document.querySelectorAll(`[${a}]`).forEach(el => staticText.push([el, el.getAttribute(a), a]));
}
function translateStatic() {
  document.documentElement.lang = lang || 'en';
  for (const [node, en, attr] of staticText) {
    if (attr) node.setAttribute(attr, t(en));
    else node.nodeValue = node.nodeValue.replace(node.nodeValue.trim(), t(en));
  }
}
