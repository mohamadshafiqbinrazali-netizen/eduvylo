# Home Tutor — borang pendaftaran (hometutor.eduvylo.com)

Laman statik di Cloudflare (Worker `eduvylo-hometutor`, berasingan daripada eduvylo.com).
Data pendaftaran dihantar ke Google Sheet melalui Google Apps Script.

- `public/index.html` — borang. Semua tetapan (nama, WhatsApp, subjek, URL Apps Script) di blok `CONFIG`.
- `apps-script/Code.gs` — kod untuk Google Sheet (satu baris setiap anak, tab "Pendaftaran").
- `wrangler.toml` — deploy: `cd hometutor && npx wrangler deploy`.

## Sambungkan Google Sheet

1. Cipta Google Sheet baharu → Sambungan → Apps Script.
2. Padam kod contoh, tampal `apps-script/Code.gs`, simpan.
3. Deploy → New deployment → Web app → Execute as: Me → Who has access: Anyone → Deploy → benarkan akses.
4. Salin URL Web app (berakhir `/exec`) dan masukkan dalam `CONFIG.appsScriptUrl`, kemudian deploy semula laman.
