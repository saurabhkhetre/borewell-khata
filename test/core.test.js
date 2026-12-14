// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const k = require('../www/core.js');

test('money is kept in whole paise with no rounding drift', () => {
  assert.equal(k.toPaise('5432.50'), 543250);
  assert.equal(k.toPaise('0.1') + k.toPaise('0.2'), 30);
  assert.ok(Number.isNaN(k.toPaise('abc')));
  assert.equal(k.rs(865050), '₹8,650.50');
  assert.equal(k.rs(-6300000), '−₹63,000');
  assert.equal(k.rs(21000000), '₹2,10,000');
});

test('amount checks catch empty and absurd amounts', () => {
  assert.equal(k.amountError(0), 'Enter the amount');
  assert.equal(k.amountError(NaN), 'Enter the amount');
  assert.match(k.amountError(k.MAX_AMOUNT + 1), /too large/);
  assert.equal(k.amountError(100), '');
});

test('point: bill minus payments is what is due', () => {
  const s = k.boreStats({id: 'b', bill: 10000000}, [
    {bore: 'b', kind: 'in', amt: 3000000}, {bore: 'b', kind: 'in', amt: 2000000},
    {bore: 'b', kind: 'out', amt: 500000}, {bore: 'x', kind: 'in', amt: 99}]);
  assert.deepEqual(s, {got: 5000000, spent: 500000, due: 5000000});
});

test('diesel fill: ₹50,000 diesel, 3 points, ₹2,10,000 bill', () => {
  const s = k.fillStats({id: 'f', amt: 5000000}, [
    {fill: 'f', bill: 8000000, feet: 400, casing: 40}, {fill: 'f', bill: 7000000, feet: 350, casing: 0},
    {fill: 'f', bill: 6000000, feet: 250, casing: 20}, {fill: 'g', bill: 999, feet: 1}]);
  assert.equal(s.pts.length, 3);
  assert.equal(s.bill, 21000000);
  assert.equal(s.earned, 16000000);
  assert.equal(s.feet, 1000);
  assert.equal(s.casing, 60);
  assert.equal(s.perRupee.toFixed(2), '4.20');
  assert.equal(s.dieselPerFt, 50);
  assert.equal(k.fillStats({id: 'f', amt: 0}, []).perRupee, 0);   // no divide-by-zero
});

test('worker totals: all time, this month, salary vs advance', () => {
  const s = k.workerStats({id: 'w'}, [
    {wk: 'w', kind: 'out', cat: 'Worker advance', amt: 100000, date: '2026-11-03'},
    {wk: 'w', kind: 'out', cat: 'Salary', amt: 1500000, date: '2026-10-31'},
    {wk: 'x', kind: 'out', cat: 'Salary', amt: 7, date: '2026-11-03'}], '2026-11');
  assert.equal(s.total, 1600000);
  assert.equal(s.month, 100000);
  assert.equal(s.salary, 1500000);
  assert.equal(s.advance, 100000);
});

test('groupBy sorts biggest first', () => {
  assert.deepEqual(k.groupBy([{cat: 'Diesel', amt: 5}, {cat: 'Diesel', amt: 7}, {cat: 'Tyres', amt: 20}], 'cat'),
    [['Tyres', 20], ['Diesel', 12]]);
});

test('old saved data is upgraded without losing a single record', () => {
  const old = {entries: [{id: 'e1', amt: 5}], bores: [{id: 'b1', bill: 9}], lastBackup: 7, outbox: {e1: {}}, pulledAt: 'x'};
  const db = k.migrate(old);
  assert.equal(db.v, k.SCHEMA);
  assert.deepEqual(db.entries, old.entries);
  assert.deepEqual(db.bores, old.bores);
  assert.deepEqual(db.workers, []);
  assert.deepEqual(db.trash, []);
  assert.equal(db.lastBackup, 7);
  assert.equal('outbox' in db, false);
  assert.equal(k.migrate({hello: 1}), null);
  assert.equal(k.migrate(null), null);
});

test('loading picks the newest readable copy and survives a corrupt one', () => {
  const a = JSON.stringify({...k.emptyDb(), rev: 5, entries: [{id: 'old'}]});
  const b = JSON.stringify({...k.emptyDb(), rev: 6, entries: [{id: 'new'}]});
  const broken = b.slice(0, 20);   // half-written file
  assert.equal(k.pickNewest([a, b]).entries[0].id, 'new');
  assert.equal(k.pickNewest([broken, a]).entries[0].id, 'old');
  assert.equal(k.pickNewest([null, '', broken]), null);
});

test('add and edit are logged; first-entered time never changes', () => {
  const db = k.emptyDb();
  k.upsert(db, 'entry', {id: 'e', amt: 100}, 1000);
  k.upsert(db, 'entry', {id: 'e', amt: 150}, 2000);
  assert.equal(db.entries.length, 1);
  assert.equal(db.entries[0].amt, 150);
  assert.equal(db.entries[0].at, 1000);
  assert.equal(db.entries[0].upd, 2000);
  assert.deepEqual(db.log.map(l => l.op), ['add', 'edit']);
  assert.deepEqual(k.changes(db.log[1].before, db.log[1].after), [['amt', 100, 150]]);
});

test('delete goes to the recycle bin and can be restored exactly', () => {
  const db = k.emptyDb();
  const rec = k.upsert(db, 'worker', {id: 'w', name: 'Suresh'}, 1);
  assert.equal(k.softDelete(db, 'worker', 'w', 2), true);
  assert.equal(db.workers.length, 0);
  assert.equal(db.trash.length, 1);
  assert.equal(k.restoreFromTrash(db, 'w', 3), true);
  assert.deepEqual(db.workers[0], rec);
  assert.equal(db.trash.length, 0);
  assert.equal(k.softDelete(db, 'worker', 'nope', 4), false);
});

test('removing from the bin still leaves a copy in history', () => {
  const db = k.emptyDb();
  k.upsert(db, 'bore', {id: 'b', customer: 'Ganesh', bill: 100}, 1);
  k.softDelete(db, 'bore', 'b', 2);
  assert.equal(k.purge(db, 'b', 3), true);
  assert.equal(db.trash.length, 0);
  assert.equal(db.log.at(-1).op, 'purge');
  assert.equal(db.log.at(-1).before.customer, 'Ganesh');
});

test('labour report: every payment counted, even to people not in the worker list', () => {
  const db = k.emptyDb();
  db.workers = [{id: 'w1', name: 'Suresh', joined: '2026-11-02'}, {id: 'w2', name: 'Raju', joined: '2026-10-15'}];
  db.entries = [
    {id: 'a', wk: 'w1', kind: 'out', cat: 'Worker advance', amt: 100000, date: '2026-11-05', at: 2},
    {id: 'b', wk: 'w1', kind: 'out', cat: 'Salary', amt: 1500000, date: '2026-10-31', at: 1},
    {id: 'c', wk: '', name: 'Mahesh', kind: 'out', cat: 'Worker advance', amt: 50000, date: '2026-11-01'},
    {id: 'd', wk: 'gone', name: 'Mahesh', kind: 'out', cat: 'Salary', amt: 70000, date: '2026-11-02'},
    {id: 'e', kind: 'out', cat: 'Diesel', amt: 999999, date: '2026-11-02'},
  ];
  const r = k.labourReport(db, '2026-11');
  assert.deepEqual(r.people.map(p => p.name), ['Mahesh', 'Raju', 'Suresh']);
  const [mahesh, raju, suresh] = r.people;
  assert.deepEqual(suresh.payments.map(e => e.id), ['b', 'a']);   // oldest first
  assert.equal(suresh.total, 1600000);
  assert.equal(suresh.month, 100000);
  assert.equal(suresh.salary, 1500000);
  assert.equal(suresh.advance, 100000);
  assert.equal(raju.total, 0);
  assert.equal(mahesh.extra, true);
  assert.equal(mahesh.total, 120000);
  assert.equal(r.total, 1720000);            // diesel not included
  assert.equal(r.month, 220000);
});

test('PDF file structure is valid (byte offsets, page count, ending)', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const pdf = k.makePdf([{jpeg: fakeJpeg, width: 1240, height: 1754}, {jpeg: fakeJpeg, width: 1240, height: 1754}]);
  const s = Buffer.from(pdf).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4\n'));
  assert.ok(s.endsWith('%%EOF\n'));
  assert.match(s, /\/Count 2/);
  const xref = Number(s.match(/startxref\n(\d+)/)[1]);
  assert.ok(s.startsWith('xref\n', xref));
  const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
  assert.equal(offsets.length, 8);           // catalog, pages, and 3 objects per page
  offsets.forEach((o, i) => assert.ok(s.startsWith(`${i + 1} 0 obj`, o), `object ${i + 1} offset`));
  assert.ok(s.includes('/Length 7 >>\nstream\n\xff\xd8'));   // image bytes are embedded unchanged
});

test('sheets open safely in Excel', () => {
  const csv = k.toCsv([['Name', 'Amount'], ['Ramesh "Bhau"', 520.5], ['=HYPERLINK("x")', 1], [null, 0]]);
  assert.ok(csv.startsWith('﻿'));
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], '"Name","Amount"');
  assert.equal(lines[1], '"Ramesh ""Bhau""",520.5');
  assert.equal(lines[2], `"'=HYPERLINK(""x"")",1`);   // formula neutralised
  assert.equal(lines[3], '"",0');
});

test('only the 30 newest backups are kept', () => {
  const names = Array.from({length: 33}, (_, i) => `khata-2026-11-${String(i + 1).padStart(2, '0')}.json`);
  const del = k.pruneList([...names, 'notes.txt'], 30);
  assert.deepEqual(del, names.slice(0, 3));
  assert.deepEqual(k.pruneList(names.slice(0, 5), 30), []);
});

test('a restored backup brings back every record with its original dates and entry times', () => {
  const db = k.emptyDb();
  k.upsert(db, 'worker', {id: 'w', name: 'गणेश', joined: '2026-01-05'}, Date.parse('2026-01-05T10:00'));
  for (let i = 0; i < 500; i++) {
    k.upsert(db, 'entry', {id: 'e' + i, kind: 'out', date: `2026-0${1 + i % 9}-15`, amt: 100 + i, cat: 'Worker advance', wk: 'w', note: '₹ "quoted", कारण'}, 1.7e12 + i * 1000);
  }
  k.upsert(db, 'bore', {id: 'b', date: '2026-02-01', customer: 'A', bill: 5}, 1.7e12);
  k.softDelete(db, 'entry', 'e7', 1.8e12);
  const back = k.pickNewest([JSON.stringify(db)]);
  assert.deepEqual(back, db);   // dates, first-entered times, recycle bin and history included
  assert.equal(k.countRecords(back), 501);
});

test('a reinstalled app can never write over the backup left by the previous install', () => {
  assert.notEqual(k.backupName('2026-12-15', 'aaaa'), k.backupName('2026-12-15', 'bbbb'));
  assert.equal(k.countRecords(k.emptyDb()), 0);
  assert.equal(k.countRecords(null), 0);
  const mixed = ['khata-2026-12-15-aaaa.json', 'khata-2026-11-01.json', 'khata-2026-12-14-zzzz.json'];
  assert.deepEqual(k.pruneList(mixed, 2), ['khata-2026-11-01.json']);   // oldest day goes first, old and new names alike
});
