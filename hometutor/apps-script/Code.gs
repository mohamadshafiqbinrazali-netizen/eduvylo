/**
 * Home Tutor — penerima borang pendaftaran (projek Google Apps Script sendiri).
 * 1. script.google.com → Projek baharu → tampal fail ini → Simpan.
 * 2. Pilih fungsi "setup" di atas → Jalankan (Run) → benarkan akses. Google Sheet
 *    "Pendaftaran Home Tutor" dicipta dalam Google Drive anda; pautannya ada dalam Log pelaksanaan.
 * 3. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 *    Salin URL Web app (berakhir dengan /exec) dan beri kepada Claude.
 *
 * Setiap anak yang didaftarkan menjadi satu baris dalam tab "Pendaftaran".
 */

const SHEET_NAME = 'Pendaftaran';
const SPREADSHEET_TITLE = 'Pendaftaran Home Tutor';
// Pilihan: e-mel untuk notifikasi setiap pendaftaran baharu (kosongkan jika tidak mahu).
const NOTIFY_EMAIL = '';

const HEADERS = [
  'Tarikh', 'No. Rujukan', 'Status',
  'Nama Ibu/Bapa', 'Telefon', 'E-mel', 'Alamat / Kawasan',
  'Nama Anak', 'Tahun / Tingkatan', 'Sekolah', 'Subjek',
  'Mod Kelas', 'Hari Pilihan', 'Masa Pilihan', 'Catatan',
];

function doGet() {
  return json_({ ok: true, service: 'hometutor' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (d.website) return json_({ ok: true, id: 'OK' });          // perangkap bot (medan tersembunyi)

    const parent = clip_(d.parent_name, 100);
    const phone = clip_(d.phone, 20).replace(/[^0-9+ -]/g, '');
    const kids = Array.isArray(d.children) ? d.children.slice(0, 6) : [];
    if (!parent || phone.replace(/\D/g, '').length < 9 || kids.length === 0 || d.consent !== true) {
      return json_({ ok: false, error: 'INVALID' });
    }

    const sheet = sheet_();
    const id = 'HT-' + Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'yyMMdd') + '-' +
      Math.floor(1000 + Math.random() * 9000);
    const now = new Date();
    const rows = kids.map(function (k) {
      return [
        now, id, 'Baru',
        parent, phone, clip_(d.email, 120), clip_(d.address, 300),
        clip_(k.name, 100), clip_(k.level, 40), clip_(k.school, 120),
        (Array.isArray(k.subjects) ? k.subjects : []).map(function (s) { return clip_(s, 60); }).join(', '),
        clip_(d.mode, 40), (Array.isArray(d.days) ? d.days : []).map(function (s) { return clip_(s, 20); }).join(', '),
        clip_(d.time, 60), clip_(d.notes, 1000),
      ].map(safe_);
    }).filter(function (r) { return r[7]; });
    if (rows.length === 0) return json_({ ok: false, error: 'INVALID' });

    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, HEADERS.length).setValues(rows);

    if (NOTIFY_EMAIL) {
      MailApp.sendEmail(NOTIFY_EMAIL, 'Pendaftaran baharu ' + id,
        'Ibu/bapa: ' + parent + '\nTelefon: ' + phone + '\nAnak: ' +
        rows.map(function (r) { return r[7] + ' (' + r[8] + ') — ' + r[10]; }).join('; '));
    }
    return json_({ ok: true, id: id });
  } catch (err) {
    return json_({ ok: false, error: 'SERVER' });
  } finally {
    try { lock.releaseLock(); } catch (e2) { /* tiada kunci */ }
  }
}

/** Jalankan sekali dari editor: cipta Google Sheet dan tunjukkan pautannya. */
function setup() {
  const ss = spreadsheet_();
  sheet_();
  Logger.log('Google Sheet pendaftaran: ' + ss.getUrl());
}

// The registrations spreadsheet: created on first use, its id kept in the script's properties.
function spreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create(SPREADSHEET_TITLE);
  ss.getSheets()[0].setName(SHEET_NAME);
  props.setProperty('SPREADSHEET_ID', ss.getId());
  return ss;
}

function sheet_() {
  const ss = spreadsheet_();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  return sh;
}

function clip_(v, n) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '';
}

// Elak formula berbahaya dalam Sheet (nilai yang bermula dengan = + - @).
function safe_(v) {
  return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
