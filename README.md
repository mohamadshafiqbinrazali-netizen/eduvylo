# Eduvylo

Platform pembelajaran berasaskan permainan untuk guru Malaysia — https://eduvylo.com

## Kandungan repo ini (sandaran 7 Dis 2026)

Kod sumber asal aplikasi web tidak tersimpan sebelum ini. Repo ini menyimpan semua yang dapat
dipulihkan daripada versi yang sedang berjalan di Cloudflare, supaya ia tidak hilang lagi.

| Folder | Isi | Keadaan |
|---|---|---|
| `sandaran-langsung/web/` | Semua fail laman eduvylo.com (halaman, permainan, gambar, fon) seperti yang dideploy | Boleh dideploy semula terus; kod JavaScript sudah dimampatkan |
| `sandaran-langsung/worker/` | Worker Cloudflare (`index.js`) + source map, seperti yang dideploy | Boleh dideploy semula terus |
| `dipulihkan/worker/src/` | Kod asal TypeScript Worker (API main murid, AI soalan, AI RPH, had kadar, Supabase) | Dipulihkan sepenuhnya daripada source map |
| `dipulihkan/packages/shared/src/errors.ts` | Kod ralat bersama | Dipulihkan sepenuhnya |

Data guru dan murid berada dalam pangkalan data Supabase dan tidak disimpan di sini.

## Seterusnya

Kod sumber aplikasi web (React) akan dibina semula secara berperingkat dalam repo ini.
Setiap perubahan disimpan ke GitHub dahulu sebelum dideploy.
