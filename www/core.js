// Borewell Khata: business rules and data safety. No screen code here, so all of it is covered by `npm test`.
'use strict';

const SCHEMA = 2;
const LABOUR = ['Salary', 'Worker advance'];
const MAX_AMOUNT = 10000000000;          // ₹10 crore in paise: anything above is a typing mistake
const BIG_AMOUNT = 50000000;             // ₹5 lakh: ask "are you sure?" above this

/* ---------- money (always whole paise, never floating rupees) ---------- */
function toPaise(v) {
  const n = Math.round(parseFloat(v) * 100);
  return Number.isFinite(n) ? n : NaN;
}
function rs(p) {
  return (p < 0 ? '−' : '') + '₹' + Math.abs(p / 100).toLocaleString('en-IN', {minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2});
}
function amountError(p) {
  if (!(p > 0)) return 'Enter the amount';
  if (p > MAX_AMOUNT) return 'Amount is too large. Check the number of zeros.';
  return '';
}
const sum = l => l.reduce((s, e) => s + e.amt, 0);

/* ---------- reports ---------- */
function groupBy(list, key) {
  const m = {};
  for (const e of list) { const k = e[key] || '—'; m[k] = (m[k] || 0) + e.amt; }
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
function boreStats(b, entries) {
  const mine = entries.filter(e => e.bore === b.id);
  const got = sum(mine.filter(e => e.kind === 'in'));
  return {got, spent: sum(mine.filter(e => e.kind === 'out')), due: b.bill - got};
}
// money given to one worker (salary + advances)
function workerStats(w, entries, month) {
  const mine = entries.filter(e => e.wk === w.id && e.kind === 'out');
  return {mine, total: sum(mine), month: sum(mine.filter(e => e.date.startsWith(month))),
    salary: sum(mine.filter(e => e.cat === 'Salary')), advance: sum(mine.filter(e => e.cat !== 'Salary'))};
}
// one diesel fill and the points drilled on it
function fillStats(fill, bores) {
  const pts = bores.filter(b => b.fill === fill.id);
  const bill = pts.reduce((s, b) => s + b.bill, 0), feet = pts.reduce((s, b) => s + (b.feet || 0), 0);
  return {pts, bill, feet, casing: pts.reduce((s, b) => s + (b.casing || 0), 0), earned: bill - fill.amt,
    perRupee: fill.amt ? bill / fill.amt : 0, dieselPerFt: feet ? fill.amt / 100 / feet : 0};
}

// Everyone who was paid salary/advance, with every payment. Payments to someone not in the worker list
// (typed name, or worker deleted) are grouped by name so no rupee is left out of the report.
function labourReport(db, month) {
  const pay = db.entries.filter(e => e.kind === 'out' && LABOUR.includes(e.cat));
  const live = new Set(db.workers.map(w => w.id));
  const people = db.workers.map(w => ({name: w.name, joined: w.joined, phone: w.phone, note: w.note, payments: pay.filter(e => e.wk === w.id)}));
  for (const e of pay.filter(e => !live.has(e.wk))) {
    const name = e.name || '(no name)';
    let p = people.find(x => x.extra && x.name === name);
    if (!p) people.push(p = {name, joined: '', phone: '', note: 'not in list', payments: [], extra: true});
    p.payments.push(e);
  }
  for (const p of people) {
    p.payments.sort((a, b) => a.date.localeCompare(b.date) || (a.at || 0) - (b.at || 0));
    p.total = sum(p.payments);
    p.month = sum(p.payments.filter(e => e.date.startsWith(month)));
    p.salary = sum(p.payments.filter(e => e.cat === 'Salary'));
    p.advance = p.total - p.salary;
  }
  people.sort((a, b) => a.name.localeCompare(b.name));
  return {people, total: sum(pay), month: sum(pay.filter(e => e.date.startsWith(month)))};
}

/* ---------- PDF: one full-page JPEG per page (the phone draws the page, so ₹ and any script print right) ---------- */
function makePdf(pages) {
  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0;
  const add = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
  const draw = 'q 595 0 0 842 0 0 cm /Im Do Q';   // A4, image stretched to the full page
  add('%PDF-1.4\n');
  obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => add(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`));
  pages.forEach((pg, i) => {
    const p = 3 + i * 3;
    obj(p, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`));
    obj(p + 1, () => add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    obj(p + 2, () => {
      add(`<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`);
      add(pg.jpeg);
      add('\nendstream');
    });
  });
  const size = 3 + pages.length * 3, xref = len;
  add(`xref\n0 ${size}\n0000000000 65535 f \n` + offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
  add(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}

/* ---------- stored data ---------- */
function emptyDb() {
  return {v: SCHEMA, rev: 0, entries: [], bores: [], workers: [], trash: [], log: [], lastBackup: 0, lastAutoBackup: ''};
}
// Bring any older saved data up to the current shape. Never drops a record; returns null if it isn't our data at all.
function migrate(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.entries) || !Array.isArray(d.bores)) return null;
  const db = {...emptyDb(), ...d};
  for (const k of ['workers', 'trash', 'log']) if (!Array.isArray(db[k])) db[k] = [];
  delete db.outbox; delete db.pulledAt;   // left over from the old sign-in/sync version
  db.v = SCHEMA;
  db.rev = Number(d.rev) || 0;
  return db;
}
// The app keeps several copies of the data. Use the newest one that can still be read.
function pickNewest(texts) {
  let best = null;
  for (const t of texts) {
    if (!t) continue;
    let d;
    try { d = migrate(JSON.parse(t)); } catch { continue; }
    if (d && (!best || d.rev > best.rev)) best = d;
  }
  return best;
}

/* ---------- changes: every one is recorded, nothing is ever lost ---------- */
const listOf = (db, type) => ({entry: db.entries, bore: db.bores, worker: db.workers})[type];

function upsert(db, type, rec, now) {
  const l = listOf(db, type), i = l.findIndex(x => x.id === rec.id);
  const before = i >= 0 ? l[i] : null;
  const next = {...rec, at: (before && before.at) || rec.at || now, upd: now};   // `at` = first entered, never changes
  if (i >= 0) l[i] = next; else l.push(next);
  db.log.push({t: now, op: before ? 'edit' : 'add', type, id: next.id, before, after: next});
  return next;
}
// "Delete" only moves the record to the recycle bin
function softDelete(db, type, id, now) {
  const l = listOf(db, type), i = l.findIndex(x => x.id === id);
  if (i < 0) return false;
  const [rec] = l.splice(i, 1);
  db.trash.push({type, rec, deletedAt: now});
  db.log.push({t: now, op: 'delete', type, id, before: rec, after: null});
  return true;
}
function restoreFromTrash(db, id, now) {
  const i = db.trash.findIndex(x => x.rec.id === id);
  if (i < 0) return false;
  const [{type, rec}] = db.trash.splice(i, 1);
  listOf(db, type).push(rec);
  db.log.push({t: now, op: 'restore', type, id, before: null, after: rec});
  return true;
}
// Removes it from the bin. The history log still keeps a copy.
function purge(db, id, now) {
  const i = db.trash.findIndex(x => x.rec.id === id);
  if (i < 0) return false;
  const [{type, rec}] = db.trash.splice(i, 1);
  db.log.push({t: now, op: 'purge', type, id, before: rec, after: null});
  return true;
}

const FIELDS = {kind: 'Type', amt: 'Amount', date: 'Date', cat: 'Category', wk: 'Worker', name: 'Name', qty: 'Qty', mode: 'Paid by',
  bore: 'Point', note: 'Note', customer: 'Customer', village: 'Village', phone: 'Phone', feet: 'Depth (ft)', rate: 'Rate/ft',
  casing: 'Casing (ft)', crate: 'Casing rate/ft', bill: 'Bill', fill: 'Diesel fill', joined: 'Came on'};
// which fields an edit changed: [[field, old, new], ...]
function changes(before, after) {
  const out = [];
  for (const k of Object.keys(FIELDS)) {
    const a = before ? before[k] : undefined, b = after ? after[k] : undefined;
    if ((a ?? '') !== (b ?? '')) out.push([k, a, b]);
  }
  return out;
}

// rows → CSV text that Excel / Google Sheets open correctly (UTF-8 mark for ₹ and Marathi/Hindi names).
// A text cell starting with = + - @ is prefixed with ' so a spreadsheet never runs it as a formula.
function toCsv(rows) {
  const cell = v => typeof v === 'number' ? String(v)
    : '"' + String(v ?? '').replace(/^([=+\-@])/, "'$1").replace(/"/g, '""') + '"';
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
}

// how many records a backup or database holds
const countRecords = d => d ? ['entries', 'bores', 'workers'].reduce((n, k) => n + (d[k] || []).length, 0) : 0;
// Daily backup name. `install` differs for every installation, so a reinstalled, still empty app can never
// write over the good backup its predecessor left behind on the same day.
// The date comes first because phones cut long file names short.
const backupName = (day, install) => `${day} khata-${install}.json`;

// backup files to delete so only the newest `keep` remain, by the date in the name (older versions put it elsewhere)
function pruneList(names, keep) {
  const key = n => (n.match(/\d{4}-\d{2}-\d{2}/) || [''])[0] + n;
  const sorted = names.filter(n => n.endsWith('.json')).sort((a, b) => key(a) < key(b) ? -1 : 1);
  return sorted.slice(0, Math.max(0, sorted.length - keep));
}

const api = {SCHEMA, LABOUR, MAX_AMOUNT, BIG_AMOUNT, FIELDS, toPaise, rs, amountError, sum, groupBy, boreStats, workerStats, fillStats, labourReport, makePdf,
  emptyDb, migrate, pickNewest, listOf, upsert, softDelete, restoreFromTrash, purge, changes, toCsv, countRecords, backupName, pruneList};
if (typeof module === 'object') module.exports = api;
