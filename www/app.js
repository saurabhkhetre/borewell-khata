// Borewell Khata: screens and phone storage. Business rules live in core.js.
'use strict';

const OUT = ['Diesel','Casing pipe','Bit / Hammer','Drill rod / pipe','Oil & Grease','Filters','Repair & Spares','Tyres','Salary','Worker advance','Food / Bhatta','Agent commission','Toll & Travel','Vehicle EMI','Other'];
const IN = ['Bore payment','Other income'];
const UNIT = {'Diesel': 'L', 'Casing pipe': 'ft'};
const KEY = 'borewell-khata-v1';                  // same key as earlier versions, so old data loads
const FILES = ['khata-a.json', 'khata-b.json'];   // saves alternate between these: a crash mid-write can only hurt one
const KEEP_BACKUPS = 30;

const Native = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins : null;
const FS = Native?.Filesystem;

const $ = id => document.getElementById(id);
const today = () => new Date().toLocaleDateString('en-CA');
const uid = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmtDate = d => d ? new Date(d + 'T00:00').toLocaleDateString(locale(), {day: 'numeric', month: 'short', year: '2-digit'}) : '—';
const fmtTime = ms => new Date(ms).toLocaleString(locale(), {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'});
const daysFrom = d => Math.max(0, Math.round((Date.parse(today() + 'T00:00') - Date.parse(d + 'T00:00')) / 864e5));
const kind = () => document.querySelector('[name=kind]:checked').value;
const current = () => document.querySelector('section.on').id;

let db, editE = null, editB = null, editW = null, openW = null;
let saveError = '', backupInfo = '', backupAt = 0, histLimit = 100;

/* ---------- storage: every save goes to 3 places ---------- */
const readFile = async (path, directory = 'DATA') => {
  try { return (await FS.readFile({path, directory, encoding: 'utf8'})).data; } catch { return null; }
};
const writeFile = (path, data, directory = 'DATA') => FS.writeFile({path, data, directory, encoding: 'utf8', recursive: true});

async function load() {
  const texts = [localStorage.getItem(KEY)];
  if (FS) for (const f of FILES) texts.push(await readFile(f));
  const d = pickNewest(texts);
  if (!d && texts.some(Boolean)) {
    // Something is saved but can't be read. Put it aside untouched rather than ever writing over it.
    const stamp = Date.now();
    texts.forEach((t, i) => {
      if (!t) return;
      try { localStorage.setItem(`${KEY}-unreadable-${stamp}-${i}`, t); } catch { /* the file copy below still has it */ }
      if (FS) writeFile(`unreadable/${stamp}-${i}.json`, t).catch(() => {});
    });
    alert(t('Saved data could not be read. It was kept aside safely. Restore your latest backup from More → Restore.'));
  }
  return d || emptyDb();
}

let writing = Promise.resolve();
function save() {
  db.rev++;
  const json = JSON.stringify(db);
  let stored = false;
  try { localStorage.setItem(KEY, json); stored = true; } catch { /* full: the file copy carries it */ }
  if (FS) {
    const file = FILES[db.rev % 2];
    writing = writing.then(() => writeFile(file, json))
      .then(() => { saveError = ''; }, e => { saveError = t('Could not save to phone storage.') + ' ' + e.message; })
      .finally(showSaveState);
  } else if (!stored) saveError = t('Phone storage is full. Send a backup now from More.');
  showSaveState();
}
// header pill: calm reassurance normally, loud red only if a save failed
function showSaveState() {
  const el = $('save-st');
  el.classList.toggle('bad', !!saveError);
  el.textContent = saveError ? t('Not saved!') : cloudSafe() && !cloudError ? t('Backed up to {place}', {place: cloud.place === 'Google Drive' ? 'Drive' : t(cloud.place)}) : backupAt
    ? t('Backed up {time}', {time: new Date(backupAt).toLocaleTimeString(locale(), {hour: 'numeric', minute: '2-digit'})}) : t('Saved on phone');
}
$('save-st').onclick = () => saveError ? alert(saveError) : tab('more');

// Today's backup file is refreshed a few seconds after each change, inside the app and in Documents/BorewellKhata
// (the Documents copy stays even if the app is uninstalled). Older days are kept for 30 days.
let backupTimer, askedPermission = false;
const scheduleBackup = () => { clearTimeout(backupTimer); backupTimer = setTimeout(autoBackup, 3000); };
// leaving the app: don't wait for the timer, Android may stop us any moment
document.addEventListener('visibilitychange', () => { if (document.hidden && backupTimer) autoBackup(); });
const INSTALL = 'borewell-khata-install';
function installId(renew) {
  let id = localStorage.getItem(INSTALL);
  if (!id || renew) localStorage.setItem(INSTALL, id = Math.random().toString(36).slice(2, 6).padEnd(4, '0'));
  return id;
}
async function autoBackup() {
  clearTimeout(backupTimer); backupTimer = null;
  if (!FS || !countRecords(db)) return;   // an empty app never writes a backup
  const json = JSON.stringify(db), name = `khata-${today()}.json`, done = [];
  cloudBackup(json, db.rev);
  let problem = '';
  try { await writeFile(`snapshots/${name}`, json); await prune('snapshots', 'DATA'); done.push(t('in the app')); }
  catch (e) { problem = e.message; }
  try {
    if (!askedPermission && (await FS.checkPermissions()).publicStorage !== 'granted') { askedPermission = true; await FS.requestPermissions(); }
    const save = renew => writeFile(`BorewellKhata/auto/${backupName(today(), installId(renew))}`, json, 'DOCUMENTS');
    // a file left by an earlier install can't be written to: use a new name and leave the old one alone
    await save().catch(() => save(true));
    await prune('BorewellKhata/auto', 'DOCUMENTS');
    done.push(t('in Documents/BorewellKhata'));
  } catch (e) { problem = e.message; }
  backupInfo = done.length ? t('Automatic backup saved {time} ({where}).', {time: fmtTime(Date.now()), where: done.join(', ')}) : '';
  if (done.length) { backupAt = Date.now(); showSaveState(); }
  if (done.length < 2) backupInfo += ' ' + t('Problem with one backup copy:') + ' ' + problem;
  if (current() === 'more') renderMore();
}
// ---- automatic copy off the phone (Google Drive or similar), see BackupPlugin.java ----
const Cloud = Native?.Backup;
let cloud = {on: false}, cloudError = '', cloudBusy = false, cloudNext = null;
const cloudSafe = () => !!(cloud.on && cloud.offPhone && cloud.at && Date.now() - cloud.at < 7 * 864e5);
async function cloudBackup(json, rev) {
  if (!cloud.on || cloud.rev === rev) return;
  if (cloudBusy) { cloudNext = [json, rev]; return; }   // one write at a time; only the newest waits
  cloudBusy = true;
  try { cloud = await Cloud.write({data: json, rev}); cloudError = ''; }
  catch (e) { cloudError = e.message; cloud = await Cloud.status().catch(() => cloud); }
  cloudBusy = false;
  const next = cloudNext; cloudNext = null;
  showSaveState(); renderWarn();
  if (current() === 'more') renderMore();
  if (next) cloudBackup(...next);
}
async function turnOnCloud() {
  let r;
  try { r = await Cloud.choose({name: 'Borewell-Khata-backup.json'}); } catch (e) { return alert(e.message); }
  if (r.cancelled) return;
  const old = pickNewest([r.existing]);
  // an existing backup was picked and it holds more than this phone does: that's a reinstall, not a new backup
  if (countRecords(old) > countRecords(db)) {
    if (!await restoreData(old, t('the file you picked'))) { cloud = await Cloud.off(); renderMore(); return alert(t('Automatic backup was not turned on, so that backup stays untouched.')); }
  }
  cloud = r; cloud.rev = -1; cloudError = '';
  if (!cloud.offPhone) alert(t("This file is on the phone itself, so it won't help if the phone is lost. To be safe, turn this off and choose Google Drive."));
  if (countRecords(db)) await cloudBackup(JSON.stringify(db), db.rev);
  showSaveState(); renderWarn(); renderMore();
}
async function prune(path, directory) {
  const {files} = await FS.readdir({path, directory});
  for (const n of pruneList(files.map(f => f.name ?? f), KEEP_BACKUPS)) await FS.deleteFile({path: `${path}/${n}`, directory});
}
async function safetyCopy(tag) {
  const json = JSON.stringify(db), stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (FS) await writeFile(`snapshots/khata-${today()}-${tag}-${stamp}.json`, json);
  else try { localStorage.setItem(`${KEY}-${tag}-${stamp}`, json); } catch { /* browser-only fallback */ }
}

const commit = () => { save(); render(); scheduleBackup(); };

/* ---------- screens ---------- */
function toast(t) {
  const el = $('toast'); el.textContent = t; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 1600);
}
function tab(name) {
  document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.id === name));
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  if (name === 'more') renderMore();
  scrollTo(0, 0);
}
document.querySelector('nav').onclick = e => { const b = e.target.closest('button'); if (b) tab(b.dataset.tab); };

// forms open as bottom sheets (<dialog>); closing one always clears what was being edited
const openSheet = id => { if (!$(id).open) $(id).showModal(); };
const closeSheet = id => { if ($(id).open) $(id).close(); };
document.querySelectorAll('dialog.sheet').forEach(d => d.addEventListener('click', e => { if (e.target === d && (d.id !== 'lang-sheet' || lang)) d.close(); }));
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
const graphemes = new Intl.Segmenter();
function initials(text) {
  const w = String(text || '?').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  if (!w.length) return '?';
  if (!/^[A-Za-z0-9]/.test(w[0])) return [...graphemes.segment(w[0])][0].segment;
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
}
function dayLabel(d) {
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (d === today()) return t('Today');
  if (d === y.toLocaleDateString('en-CA')) return t('Yesterday');
  return new Date(d + 'T00:00').toLocaleDateString(locale(), {weekday: 'short', day: 'numeric', month: 'short'});
}

// a link to a worker/point/diesel that is now in the recycle bin isn't in the dropdown; keep it rather than silently drop it
const keepLink = (picked, original, live) => picked || (original && !live.some(x => x.id === original) ? original : '');
const findAny = id => [...db.entries, ...db.bores, ...db.workers, ...db.trash.map(x => x.rec)].find(x => x.id === id);
function label(type, r) {
  if (!r) return '';
  if (type === 'entry') return `${t(r.cat)} ${rs(r.amt)}${r.name ? ' · ' + r.name : ''} (${fmtDate(r.date)})`;
  if (type === 'bore') return `${t('Point')} · ${r.customer}${r.village ? ', ' + r.village : ''} (${fmtDate(r.date)})`;
  return `${t('Worker')} · ${r.name}`;
}
function confirmAmount(p) {
  const err = amountError(p);
  if (err) { alert(t(err)); return false; }
  return p < BIG_AMOUNT || confirm(t('{amount} is a big amount. Is it correct?', {amount: rs(p)}));
}

/* ---------- entries ---------- */
function fillCats(sel) {
  const cats = kind() === 'in' ? IN : OUT;
  $('e-cat').innerHTML = cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  if (sel) $('e-cat').value = sel;
  $('e-cats').innerHTML = cats.map(c => `<button type="button" class="chip" role="radio" data-cat="${esc(c)}">${esc(t(c))}</button>`).join('');
  markChips(); showWk();
}
// categories and "paid by" are tap-chips; the hidden <select>s keep holding the value
function markChips() {
  document.querySelectorAll('#e-cats .chip').forEach(b => b.setAttribute('aria-checked', b.dataset.cat === $('e-cat').value));
  document.querySelectorAll('#e-modes .chip').forEach(b => b.setAttribute('aria-checked', b.dataset.mode === $('e-mode').value));
  $('e-title').textContent = editE ? t('Edit entry') : kind() === 'in' ? t('Money in') : t('Money out');
}
$('e-cats').onclick = e => { const b = e.target.closest('[data-cat]'); if (b) { $('e-cat').value = b.dataset.cat; markChips(); showWk(); } };
$('e-modes').onclick = e => { const b = e.target.closest('[data-mode]'); if (b) { $('e-mode').value = b.dataset.mode; markChips(); } };
function openEntry(k, cat) {
  resetEntry(); $('e-date').value = today();
  document.querySelector(`[name=kind][value=${k}]`).checked = true;
  fillCats(cat); openSheet('e-sheet'); $('e-amt').focus();
}
// the big amount field grows with the digits, so "₹ 1,500" stays centred
function fitAmount() { $('e-amt').style.width = Math.max(1, $('e-amt').value.length) + 0.7 + 'ch'; }
$('e-amt').addEventListener('input', fitAmount);
$('go-out').onclick = () => openEntry('out');
$('go-in').onclick = () => openEntry('in');
$('e-sheet').addEventListener('close', () => { resetEntry(); $('e-date').value = today(); });
// labour entries pick a worker from the list; the free-text name box is only for someone not added yet
const showWk = () => {
  $('e-wk-row').hidden = !LABOUR.includes($('e-cat').value);
  $('e-name-row').hidden = !$('e-wk-row').hidden && !!$('e-wk').value;
};
$('e-cat').onchange = $('e-wk').onchange = showWk;
document.querySelectorAll('[name=kind]').forEach(r => r.onchange = () => fillCats());

function resetEntry() {
  editE = null;
  ['e-amt', 'e-name', 'e-qty', 'e-note', 'e-bore', 'e-wk'].forEach(id => $(id).value = '');
  $('e-mode').value = 'Cash';
  $('e-save').textContent = t('Save'); $('e-editbar').hidden = true;
  markChips(); showWk(); fitAmount();
}
$('ef').onsubmit = ev => {
  ev.preventDefault();
  const amt = toPaise($('e-amt').value), cat = $('e-cat').value, date = $('e-date').value;
  if (!confirmAmount(amt)) return;
  if (date > today() && !confirm(t('This date is in the future. Save anyway?'))) return;
  const orig = db.entries.find(x => x.id === editE);
  const wk = LABOUR.includes(cat) ? keepLink($('e-wk').value, orig?.wk, db.workers) : '';
  const worker = db.workers.find(w => w.id === wk);
  const name = worker ? worker.name : $('e-name').value.trim() || (wk && orig?.name) || '';
  if (LABOUR.includes(cat) && !name) return alert(t('Pick the worker (add them in the Labour tab first).'));
  upsert(db, 'entry', {...orig, id: editE || uid(), kind: kind(), date, amt, cat, wk, name,
    qty: $('e-qty').value ? +$('e-qty').value : null, mode: $('e-mode').value,
    bore: keepLink($('e-bore').value, orig?.bore, db.bores), note: $('e-note').value.trim()}, Date.now());
  toast(t(editE ? 'Updated' : 'Saved')); resetEntry(); commit(); closeSheet('e-sheet');
};
function editEntry(id) {
  const en = db.entries.find(x => x.id === id);
  if (!en) return;
  editE = id;
  document.querySelector(`[name=kind][value=${en.kind}]`).checked = true;
  fillCats(en.cat);
  $('e-amt').value = en.amt / 100; $('e-date').value = en.date; $('e-name').value = en.name || '';
  $('e-qty').value = en.qty ?? ''; $('e-mode').value = en.mode; $('e-bore').value = en.bore || ''; $('e-note').value = en.note || '';
  $('e-wk').value = en.wk || ''; showWk();
  $('e-save').textContent = t('Update'); $('e-editbar').hidden = false;
  markChips(); fitAmount(); openSheet('e-sheet');
}
$('e-cancel').onclick = () => closeSheet('e-sheet');
$('e-del').onclick = () => {
  if (!confirm(t('Delete this entry? It goes to the Recycle bin (More tab) and can be brought back.'))) return;
  softDelete(db, 'entry', editE, Date.now());
  resetEntry(); commit(); closeSheet('e-sheet'); toast(t('Moved to Recycle bin'));
};
$('e-list').onclick = e => {
  if (e.target.closest('[data-recover]')) return pickBackup();
  const it = e.target.closest('.item'); if (it) editEntry(it.dataset.id); };
$('f-month').oninput = $('f-q').oninput = () => renderEntries();

function renderEntries() {
  const m = $('f-month').value, q = $('f-q').value.toLowerCase();
  const inMonth = db.entries.filter(e => !m || e.date.startsWith(m));
  const tin = sum(inMonth.filter(e => e.kind === 'in')), tout = sum(inMonth.filter(e => e.kind === 'out'));
  $('hm-in').textContent = rs(tin); $('hm-out').textContent = rs(tout);
  $('hm-label').textContent = !m ? t('Balance, all time') : m === today().slice(0, 7) ? t('Balance this month')
    : t('Balance in {month}', {month: new Date(m + '-01T00:00').toLocaleDateString(locale(), {month: 'long', year: 'numeric'})});
  $('hm-net').textContent = rs(tin - tout); $('hm-net').className = 'num' + (tin - tout < 0 ? ' out' : '');
  const l = inMonth.filter(e => !q || [e.cat, t(e.cat), e.name, e.note].join(' ').toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0));
  if (!l.length) {
    $('e-list').innerHTML = !countRecords(db) ? `<div class="empty"><b>${t('Welcome')}</b>${t('Tap Money out or Money in to add your first entry.')}
        <p style="margin:18px 0 0"><b>${t('Used this app before?')}</b>${t('Get everything back with its original dates. Pick the file with the newest date. Do this before adding anything.')}</p>
        <button type="button" class="btn ghost" data-recover>${t('Bring back my data')}</button></div>`
      : q ? `<div class="empty"><b>${t('No matches')}</b>${t('Try a different word.')}</div>`
      : `<div class="empty"><b>${t('No entries yet')}</b>${t('Tap Money out or Money in to add the first one.')}</div>`;
    return;
  }
  const dayNet = {};
  for (const e of l) dayNet[e.date] = (dayNet[e.date] || 0) + (e.kind === 'in' ? e.amt : -e.amt);
  let html = '', day = '';
  for (const e of l) {
    if (e.date !== day) {
      day = e.date;
      html += `<div class="day"><span>${dayLabel(day)}</span><span class="num">${dayNet[day] > 0 ? '+' : ''}${rs(dayNet[day])}</span></div>`;
    }
    const sub = [e.name ? t(e.cat) : '', e.qty ? e.qty + ' ' + t(UNIT[e.cat] || '') : '', e.note, t(e.mode)].filter(Boolean).join(' · ');
    html += `<div class="item" data-id="${esc(e.id)}"><div class="tile ${e.kind === 'in' ? 'in' : 'out'}">${esc(initials(t(e.cat)))}</div>
      <div class="grow"><div class="t1">${esc(e.name || t(e.cat))}</div><div class="t2">${esc(sub)}</div></div>
      <div class="end"><div class="amt num ${e.kind === 'in' ? 'in' : ''}">${e.kind === 'in' ? '+' : '−'}${rs(e.amt)}</div></div></div>`;
  }
  $('e-list').innerHTML = html;
}

/* ---------- labour ---------- */
function resetWorker() {
  editW = null; $('wf').reset(); $('w-joined').value = today();
  $('w-save').textContent = t('Save worker'); $('w-title').textContent = t('New worker'); $('w-editbar').hidden = true;
}
$('wf').onsubmit = ev => {
  ev.preventDefault();
  const old = db.workers.find(x => x.id === editW), now = Date.now();
  const w = upsert(db, 'worker', {...old, id: editW || uid(), name: $('w-name').value.trim(), joined: $('w-joined').value,
    phone: $('w-phone').value.trim(), note: $('w-note').value.trim()}, now);
  if (old && old.name !== w.name) db.entries.filter(e => e.wk === w.id).forEach(e => upsert(db, 'entry', {...e, name: w.name}, now));
  toast(t('Worker saved')); resetWorker(); closeSheet('w-box'); commit();
};
function editWorker(id) {
  const w = db.workers.find(x => x.id === id);
  editW = id;
  $('w-name').value = w.name; $('w-joined').value = w.joined; $('w-phone').value = w.phone || ''; $('w-note').value = w.note || '';
  $('w-save').textContent = t('Update worker'); $('w-title').textContent = t('Edit worker'); $('w-editbar').hidden = false;
  openSheet('w-box');
}
$('w-cancel').onclick = () => closeSheet('w-box');
$('w-add').onclick = () => { resetWorker(); openSheet('w-box'); };
$('w-box').addEventListener('close', resetWorker);
$('w-del').onclick = () => {
  if (!confirm(t('Delete this worker? They go to the Recycle bin. Money already given stays in entries.'))) return;
  softDelete(db, 'worker', editW, Date.now());
  if (openW === editW) openW = null;
  resetWorker(); closeSheet('w-box'); commit(); toast(t('Moved to Recycle bin'));
};
function giveMoney(id) {
  openEntry('out', 'Worker advance');
  $('e-wk').value = id; showWk();
}
$('w-list').onclick = e => {
  const give = e.target.closest('[data-give]');
  if (give) return giveMoney(give.dataset.give);
  const it = e.target.closest('.item'); if (it) { openW = it.dataset.id; renderWorkers(); scrollTo(0, 0); }
};
$('w-detail').onclick = e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'back') { openW = null; renderWorkers(); }
  else if (act === 'give') giveMoney(openW);
  else if (act === 'edit') editWorker(openW);
  else { const it = e.target.closest('.item'); if (it) editEntry(it.dataset.id); }
};

function renderWorkers() {
  const month = today().slice(0, 7), w = db.workers.find(x => x.id === openW);
  $('w-listcard').hidden = !!w; $('w-detail').hidden = !w; $('w-add').hidden = !!w;
  if (w) {
    const s = workerStats(w, db.entries, month);
    const pays = s.mine.sort((a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0));
    $('w-detail').innerHTML = `<div class="card">
        <button type="button" class="btn small ghost" data-act="back" style="margin:0 0 14px">← ${t('All workers')}</button>
        <h1 style="font-size:24px">${esc(w.name)}</h1>
        <div class="muted" style="margin-top:4px">${t('Came on {date}', {date: fmtDate(w.joined)})} · ${t('{n} days', {n: daysFrom(w.joined)})}${w.note ? ' · ' + esc(w.note) : ''}${w.phone ? ' · ' + esc(w.phone) : ''}</div>
        <div class="stats" style="margin-top:16px">
          <div>${t('Total given')}<b class="num out">${rs(s.total)}</b></div><div>${t('This month')}<b class="num">${rs(s.month)}</b></div>
          <div>${t('Salary')}<b class="num">${rs(s.salary)}</b></div><div>${t('Advance')}<b class="num">${rs(s.advance)}</b></div>
        </div>
        <div class="row"><button type="button" class="btn" data-act="give">+ ${t('Give money')}</button><button type="button" class="btn ghost" data-act="edit">${t('Edit')}</button></div>
      </div>
      <div class="sec-head"><h2>${t('Payments')}</h2><small>${pays.length}</small></div>
      <div class="card flush">${pays.map(e => `<div class="item" data-id="${esc(e.id)}"><div class="tile out">${esc(initials(t(e.cat)))}</div>
        <div class="grow"><div class="t1">${esc(e.note || t(e.cat))}</div><div class="t2">${esc(t(e.cat))} · ${fmtDate(e.date)} · ${esc(t(e.mode))}</div>
        <div class="t2">${t('Entered {time}', {time: e.at ? fmtTime(e.at) : '—'})}</div></div>
        <div class="end"><div class="amt num">${rs(e.amt)}</div></div></div>`).join('') || `<div class="empty"><b>${t('No money given yet')}</b>${t('Tap Give money to add the first payment.')}</div>`}</div>`;
    return;
  }
  const l = db.workers.map(x => ({...x, ...workerStats(x, db.entries, month)})).sort((a, b) => a.name.localeCompare(b.name));
  $('w-list').innerHTML = !l.length ? `<div class="empty"><b>${t('No workers yet')}</b>${t('Tap Add worker to start keeping their account.')}</div>` :
    `<div class="day"><span>${t('Workers: {n}', {n: l.length})}</span><span class="num">${t('{amount} this month', {amount: rs(l.reduce((s, x) => s + x.month, 0))})}</span></div>` +
    l.map(x => `<div class="item" data-id="${esc(x.id)}"><div class="tile">${esc(initials(x.name))}</div>
      <div class="grow"><div class="t1">${esc(x.name)}</div><div class="t2">${[x.note && esc(x.note), t('{n} days', {n: daysFrom(x.joined)})].filter(Boolean).join(' · ')}</div></div>
      <div class="end"><div class="amt num">${rs(x.total)}</div><div class="t2 num">${t('{amount} this month', {amount: rs(x.month)})}</div></div></div>`).join('');
}

/* ---------- points (bores) ---------- */
const dieselFills = () => db.entries.filter(e => e.cat === 'Diesel' && e.kind === 'out')
  .sort((a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0));
const calcBill = () => (+$('b-feet').value || 0) * (+$('b-rate').value || 0) + (+$('b-casing').value || 0) * (+$('b-crate').value || 0);
// the bill follows the rates until the user types their own bill (clearing it goes back to automatic)
['b-feet', 'b-rate', 'b-casing', 'b-crate'].forEach(id => $(id).oninput = () => {
  if (!$('b-bill').dataset.manual && calcBill()) $('b-bill').value = Math.round(calcBill() * 100) / 100;
});
$('b-bill').oninput = () => { $('b-bill').dataset.manual = $('b-bill').value ? '1' : ''; };
$('b-add').onclick = () => { resetBore(); $('b-fill').value = dieselFills()[0]?.id || ''; openSheet('b-box'); };
$('b-box').addEventListener('close', resetBore);

function resetBore() {
  editB = null; $('bf').reset(); $('b-date').value = today(); $('b-bill').dataset.manual = '';
  $('b-save').textContent = t('Save point'); $('b-title').textContent = t('New point'); $('b-editbar').hidden = true;
}
$('bf').onsubmit = ev => {
  ev.preventDefault();
  const bill = toPaise($('b-bill').value) || 0;
  if (bill > 0 && !confirmAmount(bill)) return;
  const orig = db.bores.find(x => x.id === editB);
  upsert(db, 'bore', {...orig, id: editB || uid(), date: $('b-date').value, customer: $('b-cust').value.trim(),
    village: $('b-vil').value.trim(), phone: $('b-phone').value.trim(), feet: +$('b-feet').value || 0, rate: +$('b-rate').value || 0,
    casing: +$('b-casing').value || 0, crate: +$('b-crate').value || 0, bill,
    fill: keepLink($('b-fill').value, orig?.fill, dieselFills()), note: $('b-note').value.trim()}, Date.now());
  toast(t('Point saved')); resetBore(); closeSheet('b-box'); commit();
};
function editBore(id) {
  const b = db.bores.find(x => x.id === id);
  editB = id;
  $('b-date').value = b.date; $('b-cust').value = b.customer; $('b-vil').value = b.village || ''; $('b-phone').value = b.phone || '';
  $('b-feet').value = b.feet || ''; $('b-rate').value = b.rate || ''; $('b-casing').value = b.casing || ''; $('b-crate').value = b.crate || '';
  $('b-bill').value = b.bill / 100; $('b-fill').value = b.fill || ''; $('b-note').value = b.note || '';
  $('b-bill').dataset.manual = toPaise(calcBill()) === b.bill ? '' : '1';   // a hand-typed bill stays as typed
  $('b-save').textContent = t('Update point'); $('b-title').textContent = t('Edit point'); $('b-editbar').hidden = false;
  openSheet('b-box');
}
$('b-cancel').onclick = () => closeSheet('b-box');
$('b-del').onclick = () => {
  if (!confirm(t('Delete this point? It goes to the Recycle bin (More tab) and can be brought back.'))) return;
  softDelete(db, 'bore', editB, Date.now());
  resetBore(); closeSheet('b-box'); commit(); toast(t('Moved to Recycle bin'));
};
$('b-list').onclick = e => {
  const pay = e.target.closest('[data-pay]');
  if (pay) {
    const b = db.bores.find(x => x.id === pay.dataset.pay);
    openEntry('in', 'Bore payment');
    $('e-name').value = b.customer; $('e-bore').value = b.id;
    return;
  }
  const it = e.target.closest('.item'); if (it) editBore(it.dataset.id);
};
$('b-dueonly').onchange = () => renderBores();

function renderBores() {
  const l = db.bores.map(b => ({...b, ...boreStats(b, db.entries)}))
    .filter(b => !$('b-dueonly').checked || b.due > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  const due = l.reduce((t, b) => t + Math.max(0, b.due), 0);
  $('b-list').innerHTML = !l.length ? `<div class="empty"><b>${t('No points yet')}</b>${t('Tap New point after drilling a bore.')}</div>` :
    `<div class="day"><span>${t('Points: {n}', {n: l.length})}</span><span class="num">${due ? t('{amount} pending', {amount: rs(due)}) : t('All paid')}</span></div>` +
    l.map(b => `<div class="item" data-id="${esc(b.id)}"><div class="tile">${esc(initials(b.customer))}</div>
    <div class="grow"><div class="t1">${esc(b.customer)}</div>
      <div class="t2">${b.village ? esc(b.village) + ' · ' : ''}${fmtDate(b.date)}</div>
      <div class="t2" style="white-space:normal">${[b.feet && b.feet + ' ' + t('ft') + (b.rate ? ' @ ₹' + b.rate : ''), b.casing && t('casing {n} ft', {n: b.casing})].filter(Boolean).join(' · ')}</div>
      ${b.due > 0 ? `<button type="button" class="btn small ghost" data-pay="${esc(b.id)}">+ ${t('Payment')}</button>` : ''}</div>
    <div class="end"><div class="amt num">${rs(b.bill)}</div><div class="t2 num ${b.due > 0 ? 'out' : 'in'}">${b.due > 0 ? t('Due {amount}', {amount: rs(b.due)}) : t('Paid')}</div></div></div>`).join('');
}

/* ---------- report ---------- */
$('r-month').oninput = () => renderReport();
function renderReport() {
  const m = $('r-month').value;
  const l = db.entries.filter(e => !m || e.date.startsWith(m));
  const tin = sum(l.filter(e => e.kind === 'in')), tout = sum(l.filter(e => e.kind === 'out'));
  $('r-in').textContent = rs(tin); $('r-out').textContent = rs(tout);
  $('r-net').textContent = rs(tin - tout); $('r-net').className = 'num ' + (tin - tout < 0 ? 'out' : 'in');

  const fills = dieselFills().filter(f => !m || f.date.startsWith(m)).map(f => ({f, ...fillStats(f, db.bores)})).filter(x => x.pts.length);
  const fd = sum(fills.map(x => x.f)), fb = fills.reduce((t, x) => t + x.bill, 0);
  $('r-diesel').innerHTML = !fills.length ? `<p class="muted">${t('No points linked to a diesel fill yet. When you save a point, pick which diesel fill it was drilled on.')}</p>` :
    `<div class="stats" style="margin-top:0">
      <div>${t('Diesel')}<b class="out">${rs(fd)}</b></div><div>${t('Bill')}<b>${rs(fb)}</b></div><div>${t('After diesel')}<b class="${fb - fd < 0 ? 'out' : 'in'}">${rs(fb - fd)}</b></div>
    </div>` +
    fills.map(x => `<div class="line block"><b>${t('Diesel')} ${fmtDate(x.f.date)}</b> · ${rs(x.f.amt)}${x.f.qty ? ' · ' + x.f.qty + ' ' + t('L') : ''}<br>
      <small>${x.pts.map(b => esc(b.customer)).join(', ')}</small><br>
      <small>${t('Points: {n}', {n: x.pts.length})} · ${x.feet} ${t('ft')}${x.casing ? ' · ' + t('casing {n} ft', {n: x.casing}) : ''} · ${t('Bill')} ${rs(x.bill)}</small><br>
      <small>${t('₹{n} bill for every ₹1 of diesel', {n: x.perRupee.toFixed(2)})}${x.dieselPerFt ? ' · ' + t('diesel ₹{n} per ft', {n: x.dieselPerFt.toFixed(0)}) : ''}</small><br>
      ${t('After diesel')} <b class="${x.earned < 0 ? 'out' : 'in'}">${rs(x.earned)}</b></div>`).join('') +
    `<p class="muted">${t('"After diesel" is bill minus diesel only. Salary, bits, oil and other costs are not taken out here.')}</p>`;

  const outs = l.filter(e => e.kind === 'out');
  const cats = groupBy(outs, 'cat');
  $('r-cat').innerHTML = cats.map(([c, a]) => {
    const qty = outs.filter(e => e.cat === c).reduce((s, e) => s + (e.qty || 0), 0);
    return `<div class="line block"><div style="display:flex;justify-content:space-between;gap:12px"><span>${esc(t(c))}${qty ? ` <small class="num">${qty} ${t(UNIT[c] || '')}</small>` : ''}</span><b class="num">${rs(a)}</b></div>
      <div class="bar"><i style="width:${Math.max(2, Math.round(a / cats[0][1] * 100))}%"></i></div></div>`;
  }).join('') || `<p class="muted" style="margin:0">${t('Nothing spent')}</p>`;

  const staff = {};
  for (const e of outs.filter(e => LABOUR.includes(e.cat))) {
    const s = staff[e.name || t('(no name)')] ??= {sal: 0, adv: 0};
    if (e.cat === 'Salary') s.sal += e.amt; else s.adv += e.amt;
  }
  $('r-staff').innerHTML = Object.entries(staff).sort().map(([n, s]) =>
    `<div class="line"><span>${esc(n)}<br><small>${t('Salary')} ${rs(s.sal)} · ${t('Advance')} ${rs(s.adv)}</small></span><b>${rs(s.sal + s.adv)}</b></div>`
  ).join('') || `<p class="muted">${t('No salary or advance entries')}</p>`;

  const dues = db.bores.map(b => ({...b, ...boreStats(b, db.entries)})).filter(b => b.due > 0).sort((a, b) => b.due - a.due);
  $('r-due').innerHTML = dues.length
    ? `<div class="line"><b>${t('Total pending')}</b><b class="out">${rs(dues.reduce((s, b) => s + b.due, 0))}</b></div>` +
      dues.map(b => `<div class="line"><span>${esc(b.customer)}${b.village ? ' · ' + esc(b.village) : ''}<br><small>${fmtDate(b.date)}${b.phone ? ' · ' + esc(b.phone) : ''}</small></span><span class="out">${rs(b.due)}</span></div>`).join('')
    : `<p class="muted">${t('Nothing pending')}</p>`;
}

/* ---------- more: backups, restore, recycle bin, history ---------- */
function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// share several files in one go (WhatsApp, Drive, Gmail…); returns false if the person cancelled
// each file has either `text` or binary `bytes`
const bytesToB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
async function shareFiles(files) {
  if (FS && Native.Share) {
    const uris = [];
    for (const f of files) {
      const write = f.bytes ? {data: bytesToB64(f.bytes)} : {data: f.text, encoding: 'utf8'};
      uris.push((await FS.writeFile({path: f.name, directory: 'CACHE', ...write})).uri);
    }
    try { await Native.Share.share({title: 'Borewell Khata', files: uris}); return true; }
    catch (e) { if (/cancel/i.test(e.message)) return false; throw e; }
  }
  const list = files.map(f => new File([f.bytes ?? f.text], f.name, {type: f.type}));
  if (navigator.canShare?.({files: list})) { try { await navigator.share({files: list}); return true; } catch { return false; } }
  list.forEach(download); return true;
}

// Everything, readable: 3 sheets that open in Excel / Google Sheets, plus the backup file the app can restore from.
function allDataFiles() {
  const d = today(), month = d.slice(0, 7);
  const pointName = id => { const b = findAny(id); return b ? `${b.customer} ${b.village || ''}`.trim() : ''; };
  const fillName = id => { const f = findAny(id); return f ? `${f.date} ₹${f.amt / 100}` : ''; };
  const head = l => l.map(h => t(h));
  const entries = [head(['Date', 'Type', 'Category', 'Amount (₹)', 'Name', 'Qty', 'Paid by', 'Point', 'Note / reason', 'Entered at']),
    ...[...db.entries].sort((a, b) => a.date.localeCompare(b.date) || (a.at || 0) - (b.at || 0))
      .map(e => [e.date, e.kind === 'in' ? t('Money in') : t('Money out'), t(e.cat), e.amt / 100, e.name, e.qty ?? '', t(e.mode), pointName(e.bore), e.note, e.at ? fmtTime(e.at) : ''])];
  const points = [head(['Date', 'Customer', 'Village', 'Phone', 'Depth (ft)', 'Rate ₹/ft', 'Casing (ft)', 'Casing ₹/ft', 'Bill (₹)', 'Received (₹)', 'Due (₹)', 'Diesel used', 'Note']),
    ...[...db.bores].sort((a, b) => a.date.localeCompare(b.date)).map(b => {
      const s = boreStats(b, db.entries);
      return [b.date, b.customer, b.village, b.phone, b.feet || 0, b.rate || 0, b.casing || 0, b.crate || 0, b.bill / 100, s.got / 100, s.due / 100, fillName(b.fill), b.note];
    })];
  const labour = [head(['Worker', 'Came on', 'Phone', 'Work', 'Total given (₹)', 'This month (₹)', 'Salary (₹)', 'Advance (₹)']),
    ...[...db.workers].sort((a, b) => a.name.localeCompare(b.name)).map(w => {
      const s = workerStats(w, db.entries, month);
      return [w.name, w.joined, w.phone, w.note, s.total / 100, s.month / 100, s.salary / 100, s.advance / 100];
    })];
  return [
    {name: `borewell-entries-${d}.csv`, text: toCsv(entries), type: 'text/csv'},
    {name: `borewell-points-${d}.csv`, text: toCsv(points), type: 'text/csv'},
    {name: `borewell-labour-${d}.csv`, text: toCsv(labour), type: 'text/csv'},
    {name: `borewell-backup-${d}.json`, text: JSON.stringify(db), type: 'application/json'},
  ];
}
async function sendAll() {
  try {
    if (await shareFiles(allDataFiles())) { db.lastBackup = Date.now(); save(); render(); }
  } catch (e) { alert(t('Could not send the data.') + ' ' + e.message); }
}
$('k-export').onclick = $('r-send').onclick = sendAll;

// Labour report pages, drawn on A4-shaped canvases (1240×1754 px ≈ 150 dpi) by the phone's own fonts.
function labourReportPages() {
  const r = labourReport(db, today().slice(0, 7));
  const W = 1240, H = 1754, M = 70, pages = [];
  let ctx, y, header = null;
  const font = (size, bold) => { ctx.font = `${bold ? 'bold ' : ''}${size}px Plex, system-ui, "Noto Sans", Roboto, sans-serif`; };
  const fit = (t, w) => {
    t = String(t ?? '');
    if (ctx.measureText(t).width <= w) return t;
    while (t && ctx.measureText(t + '…').width > w) t = t.slice(0, -1);
    return t + '…';
  };
  const newPage = () => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    pages.push(c); y = M;
  };
  // start a new page if `h` more pixels won't fit; a table carries its header row onto the new page
  const need = h => { if (y + h > H - M - 40) { newPage(); if (header) row(header.cols, header.cells, {bold: true, shade: true, noBreak: true}); } };
  // split text into lines that fit `w` (a column marked `wrap` grows taller instead of cutting text off)
  const wrap = (t, w) => {
    const lines = [];
    let cur = '';
    for (const word of String(t ?? '').split(/\s+/)) {
      const next = cur ? cur + ' ' + word : word;
      if (ctx.measureText(next).width <= w || !cur) cur = next;
      else { lines.push(cur); cur = word; }
    }
    lines.push(cur);
    return lines.map(l => fit(l, w));
  };
  function row(cols, cells, o = {}) {
    font(22, o.bold);
    const lines = cols.map((c, i) => c.right ? [cells[i]] : c.wrap ? wrap(cells[i], c.w - 16) : [fit(cells[i], c.w - 16)]);
    const h = 42 + (Math.max(...lines.map(l => l.length)) - 1) * 28;
    if (!o.noBreak) need(h);
    if (o.shade) { ctx.fillStyle = '#eef1ee'; ctx.fillRect(M, y, W - 2 * M, h); }
    font(22, o.bold); ctx.fillStyle = o.color || '#1d1d1d';
    let x = M;
    cols.forEach((c, i) => {
      ctx.textAlign = c.right ? 'right' : 'left';
      // amounts are never cut short: a very long one is drawn smaller instead
      font(22, o.bold);
      if (c.right) for (let size = 21; size > 10 && ctx.measureText(cells[i]).width > c.w - 12; size--) font(size, o.bold);
      lines[i].forEach((l, k) => ctx.fillText(l, c.right ? x + c.w - 8 : x + 8, y + 29 + k * 28));
      x += c.w;
    });
    ctx.textAlign = 'left';
    ctx.strokeStyle = '#dcdcd6'; ctx.beginPath(); ctx.moveTo(M, y + h); ctx.lineTo(W - M, y + h); ctx.stroke();
    y += h;
  }
  const text = (t, size, o = {}) => {
    need(size + 14); font(size, o.bold); ctx.fillStyle = o.color || '#1d1d1d';
    ctx.fillText(fit(t, W - 2 * M), M, y + size); y += size + (o.gap ?? 12);
  };
  const came = p => p.joined ? `${fmtDate(p.joined)} (${t('{n} days', {n: daysFrom(p.joined)})})` : '—';
  const work = p => p.extra ? t('not in list') : p.note;

  newPage();
  text(t('Borewell Khata') + ' · ' + t('Labour report'), 42, {bold: true, color: '#1f3a2e', gap: 14});
  text(t('All money given to workers, up to {date}. Made on {time}.', {date: fmtDate(today()), time: fmtTime(Date.now())}), 22, {color: '#6b6b6b', gap: 28});

  const S = [{w: 205, wrap: true}, {w: 230, wrap: true}, {w: 115, wrap: true}, {w: 135, right: true}, {w: 135, right: true}, {w: 135, right: true}, {w: 145, right: true}];
  header = {cols: S, cells: ['Worker', 'Came on', 'Work', 'This month', 'Salary', 'Advance', 'Total'].map(h => t(h))};
  row(S, header.cells, {bold: true, shade: true});
  r.people.forEach(p => row(S, [p.name, came(p), work(p), rs(p.month), rs(p.salary), rs(p.advance), rs(p.total)]));
  header = null;
  row(S, [t('All workers') + ` (${r.people.length})`, '', '', rs(r.month), '', '', rs(r.total)], {bold: true, shade: true});
  y += 40;

  const D = [{w: 150, wrap: true}, {w: 185, wrap: true}, {w: 255, wrap: true}, {w: 130, wrap: true}, {w: 225, wrap: true}, {w: 155, right: true}];
  for (const p of r.people) {
    header = null;
    need(42 * 3 + 80);   // keep a worker's name with the start of their table
    text(p.name, 30, {bold: true, color: '#1f3a2e', gap: 8});
    text([p.joined && t('Came on {date}', {date: came(p)}), work(p), p.phone].filter(Boolean).join(' · ') || ' ', 20, {color: '#6b6b6b'});
    header = {cols: D, cells: ['Date', 'Type', 'Reason', 'Paid by', 'Entered at', 'Amount'].map(h => t(h))};
    row(D, header.cells, {bold: true, shade: true});
    p.payments.forEach(e => row(D, [fmtDate(e.date), t(e.cat), e.note || '—', t(e.mode), e.at ? fmtTime(e.at) : '—', rs(e.amt)]));
    if (!p.payments.length) row(D, ['', '', t('No money given yet'), '', '', ''], {color: '#6b6b6b'});
    header = null;
    row(D, [t('Total'), t('Payments: {n}', {n: p.payments.length}), `${t('Salary')} ${rs(p.salary)} · ${t('Advance')} ${rs(p.advance)}`, '', '', rs(p.total)], {bold: true});
    y += 34;
  }
  pages.forEach((c, i) => {
    const x = c.getContext('2d');
    x.font = '19px Plex, system-ui, sans-serif'; x.fillStyle = '#6b6b6b';
    x.fillText(t('Borewell Khata'), M, H - 40);
    x.textAlign = 'right'; x.fillText(t('Page {n} of {total}', {n: i + 1, total: pages.length}), W - M, H - 40);
  });
  return pages;
}
async function sendLabourPdf() {
  if (!db.workers.length && !db.entries.some(e => LABOUR.includes(e.cat))) return alert(t('No labour data yet. Add workers in the Labour tab first.'));
  try {
    // a canvas doesn't wait for web fonts, so load them (English, ₹ and Marathi/Hindi) before drawing
    await Promise.all(['400 22px Plex', 'bold 22px Plex'].map(f => document.fonts.load(f, 'A₹ग')));
    const pdf = makePdf(labourReportPages().map(c => ({
      jpeg: Uint8Array.from(atob(c.toDataURL('image/jpeg', 0.8).split(',')[1]), ch => ch.charCodeAt(0)), width: c.width, height: c.height})));
    await shareFiles([{name: `labour-report-${today()}.pdf`, bytes: pdf, type: 'application/pdf'}]);
  } catch (e) { alert(t('Could not make the labour report.') + ' ' + e.message); }
}
$('w-pdf').onclick = $('r-pdf').onclick = $('k-pdf').onclick = sendLabourPdf;

async function restoreData(d, from) {
  const next = migrate(d);
  if (!next) return alert(t('This is not a Borewell Khata backup file.'));
  const has = countRecords(db);
  const what = t('{e} entries, {p} points, {w} workers', {e: next.entries.length, p: next.bores.length, w: next.workers.length});
  if (!confirm(t(has ? 'Replace the data on this phone with the backup from {from}?' : 'Bring back the backup from {from}?', {from}) + `\n(${what})\n\n`
    + t('All dates and times stay as they were.') + (has ? ' ' + t('Your current data is backed up first, so this can be undone.') : ''))) return;
  try { await safetyCopy('before-restore'); }
  catch (e) { return alert(t('Could not back up the current data first, so nothing was changed.') + ' ' + e.message); }
  next.rev = db.rev;   // save() makes it the newest copy
  next.log.push({t: Date.now(), op: 'restore-backup', type: 'all', id: from, before: null, after: null});
  openW = null;
  // show the newest month that has entries, so a restored app never looks empty
  const last = next.entries.reduce((m, e) => e.date > m ? e.date : m, '').slice(0, 7);
  if (last) $('f-month').value = $('r-month').value = last;
  db = next; commit(); toast(t('Everything is back'));
  return true;
}
// the phone's file picker in the app; a normal file input in a browser
async function pickBackup() {
  if (!Cloud) return $('k-import').click();
  let r, d = null;
  try { r = await Cloud.open(); } catch (e) { return alert(e.message); }
  if (r.cancelled) return;
  try { d = JSON.parse(r.text); } catch { /* reported by restoreData */ }
  await restoreData(d, r.name);
}
$('k-find').onclick = pickBackup;
$('c-on').onclick = turnOnCloud;
$('c-off').onclick = async () => {
  if (!confirm(t('Stop the automatic backup? The last copy stays in {place}.', {place: t(cloud.place)}))) return;
  cloud = await Cloud.off(); cloudError = ''; showSaveState(); renderWarn(); renderMore();
};
$('k-import').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  let d = null;
  try { d = JSON.parse(await f.text()); } catch { /* reported below */ }
  e.target.value = '';
  await restoreData(d, f.name);
};
$('k-snaps').onclick = async e => {
  const name = e.target.closest('[data-snap]')?.dataset.snap;
  if (!name) return;
  const text = await readFile(`snapshots/${name}`);
  let d = null;
  try { d = JSON.parse(text); } catch { /* reported by restoreData */ }
  await restoreData(d, name.replace(/^khata-|\.json$/g, ''));
};
$('t-list').onclick = e => {
  const r = e.target.closest('[data-restore]'), p = e.target.closest('[data-purge]');
  if (r) { restoreFromTrash(db, r.dataset.restore, Date.now()); commit(); renderMore(); toast(t('Brought back')); }
  if (p && confirm(t('Remove this from the Recycle bin for good? It cannot be brought back after this. (History keeps a record of it.)'))) {
    purge(db, p.dataset.purge, Date.now()); commit(); renderMore();
  }
};
$('h-list').onclick = e => { if (e.target.closest('[data-more]')) { histLimit += 100; renderMore(); } };
$('warn').onclick = () => tab('more');

const OPS = {add: 'Added', edit: 'Changed', delete: 'Deleted', restore: 'Brought back', purge: 'Removed from bin', 'restore-backup': 'Restored backup'};
function fmtVal(k, v) {
  if (v == null || v === '') return '—';
  if (k === 'amt' || k === 'bill') return rs(v);
  if (k === 'date' || k === 'joined') return fmtDate(v);
  if (k === 'kind') return v === 'in' ? t('Money in') : t('Money out');
  if (k === 'cat' || k === 'mode') return t(v);
  if (k === 'wk') return findAny(v)?.name || '?';
  if (k === 'bore') return findAny(v)?.customer || '?';
  if (k === 'fill') { const f = findAny(v); return f ? `${fmtDate(f.date)} ${rs(f.amt)}` : '?'; }
  return String(v);
}
function renderCloud() {
  $('c-card').hidden = !Cloud;
  if (!Cloud) return;
  $('c-title').textContent = cloud.on ? `${t('On')} · ${t(cloud.place)}` : t(cloud.lost ? 'Stopped' : 'Off');
  $('c-title').className = cloud.on && cloud.offPhone && !cloudError ? 'in' : cloud.on || cloud.lost ? 'out' : '';
  $('c-text').textContent = cloud.lost ? t('The backup file can no longer be reached. Turn it on again to stay safe.')
    : !cloud.on ? t('Do this once. After that, every change is copied to your Google Drive by itself, so your data is safe even if the phone is lost, broken or the app is deleted. On the next screen open the ☰ menu, choose Drive, then tap Save.')
    : !cloud.offPhone ? t('This copy is on the phone itself. Turn it off, then on again, and choose Google Drive.')
    : cloudError ? t("The last copy didn't go through. It will be tried again after the next change or when you reopen the app.") + ` (${cloudError})`
    : cloud.at ? t('Last copied {time}. Drive uploads it when there is internet.', {time: fmtTime(cloud.at)}) : t('The first copy is made as soon as you add something.');
  $('c-on').hidden = cloud.on; $('c-off').hidden = !cloud.on;
}
async function renderMore() {
  renderCloud();
  const d = db.lastBackup ? Math.floor((Date.now() - db.lastBackup) / 864e5) : null;
  $('k-last').textContent = d === null ? t('No backup sent off this phone yet.') : d === 0 ? t('Last backup sent: today.') : t('Last backup sent: {n} days ago.', {n: d});
  $('k-auto').textContent = FS ? backupInfo || t('Automatic backup runs a few seconds after each change.') : t('Automatic backups work in the installed app.');

  $('t-list').innerHTML = !db.trash.length ? `<p class="muted" style="margin:0">${t('Empty. Anything you delete comes here first and can be brought back.')}</p>` :
    [...db.trash].sort((a, b) => b.deletedAt - a.deletedAt).map(x => `<div class="line block">${esc(label(x.type, x.rec))}<br>
      <small>${t('Deleted {time}', {time: fmtTime(x.deletedAt)})}</small><br>
      <button type="button" class="btn small ghost" data-restore="${esc(x.rec.id)}">${t('Bring back')}</button><button type="button" class="btn small danger" data-purge="${esc(x.rec.id)}">${t('Remove for good')}</button></div>`).join('');

  const log = db.log.slice(-histLimit).reverse();
  $('h-list').innerHTML = (log.map(h => `<div class="line block"><b>${OPS[h.op] ? t(OPS[h.op]) : esc(h.op)}</b> · ${h.type === 'all' ? esc(h.id) : esc(label(h.type, h.after || h.before))}<br>
      <small>${fmtTime(h.t)}</small>${h.op === 'edit' ? changes(h.before, h.after).map(([k, a, b]) =>
        `<br><small>${t(FIELDS[k])}: ${esc(fmtVal(k, a))} → ${esc(fmtVal(k, b))}</small>`).join('') : ''}</div>`).join('')
    || `<p class="muted" style="margin:0">${t('No changes yet.')}</p>`) +
    (db.log.length > histLimit ? `<button type="button" class="btn small ghost" data-more>${t('Show older')}</button>` : '');

  if (!FS) { $('k-snaps').innerHTML = ''; return; }
  let names = [];
  try { names = (await FS.readdir({path: 'snapshots', directory: 'DATA'})).files.map(f => f.name ?? f).filter(n => n.endsWith('.json')).sort().reverse(); }
  catch { /* no backups yet */ }
  $('k-snaps').innerHTML = !names.length ? `<p class="muted" style="margin:0">${t('No automatic backups yet.')}</p>` :
    `<p class="muted" style="margin:0">${t('Automatic backups on this phone:')}</p>` + names.map(n => `<div class="line"><span>${esc(n.replace(/^khata-|\.json$/g, ''))}</span>
      <button type="button" class="btn small ghost" style="margin:0" data-snap="${esc(n)}">${t('Restore')}</button></div>`).join('');
}

function render() {
  const names = [...new Set([...db.entries.map(e => e.name), ...db.bores.map(b => b.customer)].filter(Boolean))].sort();
  $('names').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
  // dropdowns are rebuilt from the data, keeping whatever is currently picked
  const fillSelect = (id, items, text) => {
    const keep = $(id).value;
    $(id).innerHTML = '<option value="">—</option>' + items.map(x => `<option value="${esc(x.id)}">${text(x)}</option>`).join('');
    $(id).value = keep;
  };
  fillSelect('e-bore', [...db.bores].sort((a, b) => b.date.localeCompare(a.date)),
    b => `${esc(b.customer)}${b.village ? ' · ' + esc(b.village) : ''} (${fmtDate(b.date)})`);
  fillSelect('e-wk', [...db.workers].sort((a, b) => a.name.localeCompare(b.name)), w => esc(w.name));
  fillSelect('b-fill', dieselFills(), f => `${fmtDate(f.date)} · ${rs(f.amt)}${f.qty ? ' · ' + f.qty + ' ' + t('L') : ''}${f.name ? ' · ' + esc(f.name) : ''}`);
  renderEntries(); renderWorkers(); renderBores(); renderReport();
  if (current() === 'more') renderMore();
  renderWarn();
}
// until a copy is kept off the phone automatically, remind once a week
function renderWarn() {
  const d = db.lastBackup ? Math.floor((Date.now() - db.lastBackup) / 864e5) : null;
  const hasData = db.entries.length + db.bores.length + db.workers.length > 0;
  $('warn').hidden = !hasData || cloudSafe() || (d !== null && d < 7 && !cloud.lost && !cloudError);
  if (Cloud) {
    $('warn').textContent = t(cloud.lost || cloudError ? 'Your automatic backup has a problem. Tap to check it.'
      : 'Keep your data safe even if this phone is lost: turn on automatic backup to Google Drive. Tap here.');
    return;
  }
  $('warn').textContent = d === null ? t('Send a backup to WhatsApp or Drive once a week, in case the phone is lost. Tap here.')
    : t('Last backup sent off this phone was {n} days ago. Tap here to send one.', {n: d});
}

/* ---------- language ---------- */
function setLang(code) {
  lang = code; localStorage.setItem(LANG_KEY, code);
  translateStatic();
  fillCats($('e-cat').value);
  render(); showSaveState(); renderCloud();
  if (current() === 'more') renderMore();
  closeSheet('lang-sheet');
}
const langButtons = () => LANGS.map(([c, name]) => `<button type="button" class="chip lang" role="radio" lang="${c}" data-lang="${c}" aria-checked="${c === lang}">${name}</button>`).join('');
function renderLangs() { $('lang-list').innerHTML = $('lang-first').innerHTML = langButtons(); }
document.addEventListener('click', e => { const b = e.target.closest('[data-lang]'); if (b) { setLang(b.dataset.lang); renderLangs(); } });
// the first-run language screen can't be closed without choosing
$('lang-sheet').addEventListener('cancel', e => { if (!lang) e.preventDefault(); });

/* ---------- start ---------- */
(async () => {
  captureStatic();   // before anything is drawn, so only the fixed English text is remembered
  if (lang) translateStatic();
  renderLangs();
  db = await load();
  $('e-date').value = $('b-date').value = $('w-joined').value = today();
  $('f-month').value = $('r-month').value = today().slice(0, 7);
  fillCats();
  render();
  if (!lang) openSheet('lang-sheet');
  if (FS) {
    navigator.storage?.persist?.();
    if (Cloud) { cloud = await Cloud.status().catch(() => cloud); showSaveState(); renderWarn(); }
    scheduleBackup();
    Native.App?.getInfo().then(i => { $('app-ver').textContent = 'v' + i.version; }).catch(() => {});
    // Android back button: close what's open, then go to Entry, then leave the app in the background
    Native.App?.addListener('backButton', () => {
      const sheet = document.querySelector('dialog[open]');
      if (sheet?.id === 'lang-sheet' && !lang) return;
      if (sheet) sheet.close();
      else if (current() === 'labour' && openW) { openW = null; renderWorkers(); }
      else if (current() !== 'add') tab('add');
      else Native.App.minimizeApp();
    });
  } else navigator.storage?.persist?.();
})();
