# Home Tutor — borang pendaftaran (hometutor.eduvylo.com)

Laman statik di Cloudflare (Worker `eduvylo-hometutor`, berasingan daripada eduvylo.com).
Pendaftaran disimpan dalam Supabase Eduvylo, dalam jadual sendiri (`hometutor_*`).

- `public/index.html` — borang ibu bapa. Tetapan (nama, WhatsApp, subjek, tahun) di blok `CONFIG`.
- `public/admin/index.html` — halaman admin (`/admin`): log masuk dengan akaun Eduvylo, senarai, status, nota, muat turun CSV.
- `supabase/hometutor.sql` — jadual, keselamatan (RLS) dan fungsi `hometutor_register`. Jalankan sekali di Supabase SQL Editor.
- `build.sh` — isi URL Supabase dan kunci publishable ke dalam `dist/`.

## Deploy

```
SUPABASE_URL=… SUPABASE_PUBLISHABLE_KEY=… bash hometutor/build.sh
cd hometutor && npx wrangler deploy
```

## Tambah admin

Admin mesti ada akaun Eduvylo (daftar di eduvylo.com). Kemudian di Supabase SQL Editor:

```sql
insert into public.hometutor_admins (user_id, note)
select id, 'admin tuisyen' from auth.users where email = 'emel@contoh.com';
```

## Keselamatan data

- Ibu bapa hanya boleh menghantar pendaftaran melalui `hometutor_register`; tiada akses baca.
- Hanya pengguna dalam `hometutor_admins` boleh membaca dan mengemas kini (status dan nota sahaja).
- Had: 3 pendaftaran sehari bagi setiap nombor telefon, 60 sejam keseluruhan.
