PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB','ALL')),
  role TEXT NOT NULL CHECK (role IN ('admin','staff')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  city TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Menu Prospek & brief dihapus 2026-12-29; tabel dan isinya sengaja dipertahankan.
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY,
  agency TEXT CHECK (agency IN ('NRT','WPB')),
  client_name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  city TEXT,
  summary TEXT,
  services TEXT,
  budget_text TEXT,
  deadline_text TEXT,
  missing_info TEXT,
  raw_text TEXT,
  status TEXT NOT NULL DEFAULT 'baru',
  owner_id INTEGER REFERENCES users(id),
  ai_extracted INTEGER NOT NULL DEFAULT 0,
  project_id INTEGER REFERENCES projects(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads(status);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB')),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('proyek','retainer')),
  status TEXT NOT NULL DEFAULT 'draf',
  scope TEXT,
  dp_received INTEGER NOT NULL DEFAULT 0 CHECK (dp_received IN (0,1)),
  revision_limit INTEGER,
  start_date TEXT,
  due_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS projects_client_idx ON projects(client_id);
CREATE INDEX IF NOT EXISTS projects_status_idx ON projects(status);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'todo',
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tasks_assignee_idx ON tasks(assignee_id, status);

CREATE TABLE IF NOT EXISTS content_items (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  publish_date TEXT NOT NULL,
  platform TEXT NOT NULL,
  pillar TEXT,
  idea TEXT NOT NULL,
  caption TEXT,
  status TEXT NOT NULL DEFAULT 'ide',
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS content_project_date_idx ON content_items(project_id, publish_date);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, period)
);
-- Salinan kecil gambar konten terbaik di laporan (lib/reportThumb.ts). post_id = social_posts.id, sengaja tanpa
-- referensi: laporan yang sudah jadi tidak berubah walau kontennya hilang dari platform.
CREATE TABLE IF NOT EXISTS report_thumbs (
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  post_id INTEGER NOT NULL,
  image BLOB NOT NULL,
  PRIMARY KEY (report_id, post_id)
) WITHOUT ROWID;

-- Jejak pemakaian AI: untuk audit dan memantau biaya.
CREATE TABLE IF NOT EXISTS ai_logs (
  id INTEGER PRIMARY KEY,
  feature TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  ok INTEGER NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Strategi konten per proyek Studio Narta: hasil riset dari brief klien.
-- Satu baris per proyek; pilar disimpan sebagai JSON [{name, goal, share}].
CREATE TABLE IF NOT EXISTS content_strategies (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  brief TEXT NOT NULL,
  audience TEXT,
  tone TEXT,
  pillars TEXT NOT NULL DEFAULT '[]',
  guardrails TEXT,
  open_questions TEXT,
  ai_generated INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Link pratinjau untuk klien (tanpa login). Token acak 128-bit, bisa kedaluwarsa
-- dan dicabut. Token disimpan apa adanya supaya tim bisa menyalin ulang link;
-- isi yang dibuka token ini memang sudah ada di database yang sama.
CREATE TABLE IF NOT EXISTS review_links (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS review_links_project_idx ON review_links(project_id, month);

-- Keputusan klien per konten. Jumlah baris kind='revisi' = jumlah revisi konten itu.
CREATE TABLE IF NOT EXISTS content_feedback (
  id INTEGER PRIMARY KEY,
  content_id INTEGER NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  link_id INTEGER REFERENCES review_links(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('setuju','revisi')),
  author TEXT,
  body TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS content_feedback_content_idx ON content_feedback(content_id, kind);

-- Foto profil yang diunggah (mis. Memoji dari iPhone). users.avatar berisi versi (untuk cache), NULL = inisial.
CREATE TABLE IF NOT EXISTS avatars (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL
);

-- Berkas proyek (gambar, PDF, model 3D, video). Isinya ada di object storage (bucket privat);
-- tabel ini hanya metadata. object_key acak dan tidak memuat nama asli.
-- status 'pending' = URL unggah sudah diberikan tetapi unggahan belum dikonfirmasi.
-- Tanpa ON DELETE CASCADE dari projects: objek di bucket harus dihapus dulu (lib/files.ts),
-- supaya tidak ada objek yatim yang tetap ditagih.
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  name TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready')),
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS files_project_idx ON files(project_id, status);

-- Pengaturan aplikasi yang diubah super admin dari halaman (bukan dari env), mis. pagu biaya AI.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- To-do pribadi: catatan kerja milik satu orang, di luar tugas proyek. Hanya pemiliknya yang
-- bisa melihat dan mengubah (admin pun tidak).
CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due_date TEXT,
  done_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS todos_user_idx ON todos(user_id, done_at);

-- Asisten AI: satu asisten untuk seluruh aplikasi. Tiap percakapan punya satu konteks:
--   proyek (project_id): terlihat oleh divisi proyek itu,
--   brand  (brand_id):   terlihat oleh divisi brand itu,
--   umum   (keduanya NULL): privat milik pembuatnya.
-- Tiap percakapan dibatasi panjangnya (lib/assistant.ts). DB lama (project_id NOT NULL) dibangun
-- ulang di lib/db.ts rebuildAssistantChats; indeks brand/pembuat juga dibuat di sana.
CREATE TABLE IF NOT EXISTS assistant_chats (
  id INTEGER PRIMARY KEY,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  brand_id INTEGER REFERENCES brands(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (project_id IS NULL OR brand_id IS NULL)
);
CREATE INDEX IF NOT EXISTS assistant_chats_project_idx ON assistant_chats(project_id);

CREATE TABLE IF NOT EXISTS assistant_messages (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES assistant_chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS assistant_messages_chat_idx ON assistant_messages(chat_id);

-- Draf yang disiapkan Asisten lewat chat (lib/assistantActions.ts). AI hanya menyiapkan kartu;
-- draf baru dibuat setelah orang menekan "Jalankan". Kartu menempel pada pesan pengguna yang
-- memicunya, jadi ikut terhapus bila giliran itu dibatalkan.
CREATE TABLE IF NOT EXISTS assistant_actions (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES assistant_chats(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES assistant_messages(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  input TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu','jalan','selesai','gagal','batal')),
  result TEXT,
  href TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  run_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS assistant_actions_chat_idx ON assistant_actions(chat_id);
CREATE INDEX IF NOT EXISTS assistant_actions_project_idx ON assistant_actions(project_id);

-- Usulan perubahan data dari Sora (lib/assistantChanges.ts). AI hanya menyiapkan usulan; data baru
-- berubah setelah admin divisi (atau super admin) menekan Setujui. to-do pribadi (owner_only = 1)
-- disetujui pemiliknya sendiri. before = nilai saat diusulkan, dipakai untuk menolak usulan yang
-- datanya sudah diubah orang lain. Baris tetap ada bila chat-nya dihapus (jejak siapa minta dan
-- siapa menyetujui).
CREATE TABLE IF NOT EXISTS assistant_changes (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER REFERENCES assistant_chats(id) ON DELETE SET NULL,
  message_id INTEGER REFERENCES assistant_messages(id) ON DELETE SET NULL,
  agency TEXT CHECK (agency IS NULL OR agency IN ('NRT','WPB')),
  owner_only INTEGER NOT NULL DEFAULT 0 CHECK (owner_only IN (0,1)),
  kind TEXT NOT NULL,
  target_id INTEGER,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  payload TEXT NOT NULL,
  before TEXT,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu','disetujui','ditolak','gagal','batal')),
  result TEXT,
  href TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS assistant_changes_status_idx ON assistant_changes(status, agency);
CREATE INDEX IF NOT EXISTS assistant_changes_chat_idx ON assistant_changes(chat_id);
CREATE INDEX IF NOT EXISTS assistant_changes_message_idx ON assistant_changes(message_id);

-- Anggaran proyek WP Build: RAB (rencana anggaran biaya) dan daftar pembelian.
-- Uang disimpan sebagai Rupiah bulat, volume sebagai bilangan bulat seperseribu (qty_milli),
-- supaya tidak ada pecahan biner. Semua angka diisi manusia; jumlah dan total selalu dihitung
-- kode saat ditampilkan (lib/budget.ts) dan tidak pernah disimpan. Batas atas ada di lib/budget.ts.
CREATE TABLE IF NOT EXISTS rab_sections (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS rab_sections_project_idx ON rab_sections(project_id);

CREATE TABLE IF NOT EXISTS rab_items (
  id INTEGER PRIMARY KEY,
  section_id INTEGER NOT NULL REFERENCES rab_sections(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  unit TEXT,
  qty_milli INTEGER CHECK (qty_milli IS NULL OR qty_milli >= 0),
  unit_price INTEGER CHECK (unit_price IS NULL OR unit_price >= 0),
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS rab_items_section_idx ON rab_items(section_id);

-- status tanpa CHECK: daftar status masih placeholder (lib/config.ts) dan divalidasi di kode.
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  spec TEXT,
  unit TEXT,
  qty_milli INTEGER CHECK (qty_milli IS NULL OR qty_milli >= 0),
  unit_price INTEGER CHECK (unit_price IS NULL OR unit_price >= 0),
  vendor TEXT,
  needed_by TEXT,
  status TEXT NOT NULL DEFAULT 'rencana',
  pic_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS purchases_project_idx ON purchases(project_id);

-- Moodboard proyek (WP Build): catatan dan tautan referensi. Gambar referensinya adalah berkas
-- proyek dengan files.board = 1, jadi tidak ada salinan kedua di sini.
CREATE TABLE IF NOT EXISTS moodboard_notes (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT,
  url TEXT,
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS moodboard_notes_project_idx ON moodboard_notes(project_id);

-- Review gambar kerja (WP Build). Versi sebuah gambar = berkas proyek dengan files.drawing_id;
-- versi terbaru = id berkas terbesar. share_token (opsional) membuka versi terbaru untuk klien
-- tanpa login sampai share_expires_at atau sampai dicabut (dikosongkan).
CREATE TABLE IF NOT EXISTS drawings (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draf' CHECK (status IN ('draf','review','revisi','disetujui')),
  -- Versi (berkas) yang dikirim untuk direview: status di atas selalu tentang versi ini.
  review_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  share_token TEXT UNIQUE,
  share_expires_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS drawings_project_idx ON drawings(project_id);

-- Komentar dan keputusan. user_id NULL + author = ditulis klien lewat link.
-- file_id = versi yang dimaksud: versi yang direview (keputusan) atau versi terbaru (komentar).
CREATE TABLE IF NOT EXISTS drawing_notes (
  id INTEGER PRIMARY KEY,
  drawing_id INTEGER NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('komentar','setuju','revisi')),
  body TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS drawing_notes_drawing_idx ON drawing_notes(drawing_id);

-- Ringkasan model 3D (berkas .glb) hasil membaca bagian JSON berkasnya: JSON ModelInfo di lib/model3d.ts.
-- Hanya simpanan; boleh dihapus kapan saja dan akan dibuat ulang saat model dibuka.
CREATE TABLE IF NOT EXISTS model_info (
  file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  info TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Perubahan warna dan letak benda di model 3D (lib/modelEdits.ts), satu baris per benda yang berbeda dari file
-- desainnya. Filenya sendiri tidak pernah diubah. item = nomor benda di katalog model, edit = JSON `Edit` di lib/ui/edit3d.ts.
CREATE TABLE IF NOT EXISTS model_edits (
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  item INTEGER NOT NULL CHECK (item > 0),
  edit TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (file_id, item)
) WITHOUT ROWID;

-- Benda yang ditambahkan ke satu model 3D dari GLB lain di proyek yang sama (lib/modelObjects.ts). x, y, z = titik
-- tengah alasnya dan height = tingginya, dalam meter; turn = putaran dalam radian; edit = JSON `Edit` seperti di model_edits.
CREATE TABLE IF NOT EXISTS model_objects (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  height REAL NOT NULL CHECK (height > 0),
  x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL, turn REAL NOT NULL,
  edit TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (source_id <> file_id)
);
CREATE INDEX IF NOT EXISTS model_objects_file_idx ON model_objects(file_id);
CREATE INDEX IF NOT EXISTS model_objects_source_idx ON model_objects(source_id);

-- Link klien untuk satu model 3D (lib/modelShare.ts): satu link aktif per file, bisa dicabut, hilang bersama filenya.
CREATE TABLE IF NOT EXISTS model_shares (
  file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL
);

-- Link klien untuk tur 360 satu proyek (lib/tour.ts): satu link aktif per proyek, bisa dicabut.
CREATE TABLE IF NOT EXISTS tour_shares (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL
);

-- Titik pindah di dalam panorama tur 360 (lib/tour.ts): dari ruang from_id ke ruang to_id, di arah lon/lat gambar from_id.
-- Selalu berpasangan (pergi dan kembali) dan hilang bersama berkas panoramanya.
CREATE TABLE IF NOT EXISTS tour_links (
  from_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  lon REAL NOT NULL CHECK (lon >= 0 AND lon < 360),
  lat REAL NOT NULL CHECK (lat BETWEEN -85 AND 85),
  PRIMARY KEY (from_id, to_id),
  CHECK (from_id <> to_id)
);
CREATE INDEX IF NOT EXISTS tour_links_to ON tour_links(to_id);

-- Presentasi proyek (kedua divisi): dek berisi slide berurutan. Gambar slide = berkas proyek;
-- bila berkasnya dihapus, slide tetap ada tanpa gambar.
CREATE TABLE IF NOT EXISTS decks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS decks_project_idx ON decks(project_id);
CREATE TABLE IF NOT EXISTS deck_slides (
  id INTEGER PRIMARY KEY,
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS deck_slides_deck_idx ON deck_slides(deck_id, position);
CREATE INDEX IF NOT EXISTS deck_slides_file_idx ON deck_slides(file_id);

-- Generate gambar, video, dan model 3D (lib/media.ts): satu baris per permintaan ke penyedia (Gemini, Higgsfield, Tripo).
-- est_usd = perkiraan biaya dari penyedia saat dikirim; dihitung ke pagu media selama statusnya
-- bukan failed/cancelled. Hasil disimpan sebagai berkas proyek (file_id); bila berkasnya dihapus,
-- baris ini tetap ada sebagai riwayat biaya.
CREATE TABLE IF NOT EXISTS media_jobs (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','model')),
  model TEXT NOT NULL,
  prompt TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  source_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','saving','done','failed','cancelled')),
  est_usd REAL NOT NULL,
  request_id TEXT,
  status_url TEXT,
  response_url TEXT,
  cancel_url TEXT,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  polled_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS media_jobs_project_idx ON media_jobs(project_id, id);
CREATE INDEX IF NOT EXISTS media_jobs_status_idx ON media_jobs(status);
CREATE INDEX IF NOT EXISTS media_jobs_file_idx ON media_jobs(file_id);
CREATE INDEX IF NOT EXISTS media_jobs_source_idx ON media_jobs(source_file_id);

-- Biaya generate media dari proyek yang sudah dihapus (lib/projectDelete.ts). media_jobs ikut terhapus
-- bersama proyeknya, jadi jumlahnya dipindah ke sini supaya pagu media bulan itu tidak "kembali".
CREATE TABLE IF NOT EXISTS media_spend_carry (
  month TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','model')),
  jobs INTEGER NOT NULL,
  est_usd REAL NOT NULL,
  PRIMARY KEY (month, kind)
);

-- Chat tim. Ruang = scope: 'all' (semua orang), 'NRT' / 'WPB' (satu divisi + super admin).
-- 'project' = pesan lama dari ruang per proyek yang sudah ditutup: tersimpan, tidak ditampilkan.
CREATE TABLE IF NOT EXISTS team_messages (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('all','NRT','WPB','project')),
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (length(body) <= 4000),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  recalled_at TEXT, -- ditarik pengirimnya: isi sudah dikosongkan dan gambarnya dilepas (recallMessage)
  reply_to INTEGER REFERENCES team_messages(id) ON DELETE SET NULL, -- pesan yang dibalas, di ruang yang sama
  pinned_at TEXT, -- disematkan di atas ruang
  rev INTEGER NOT NULL DEFAULT 0, -- naik setiap pesan lama berubah (ditarik, reaksi, sematan), supaya layar yang terbuka ikut berubah
  CHECK ((scope = 'project') = (project_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS team_messages_room ON team_messages(scope, project_id, id);

-- Gambar di chat tim (lib/teamImages.ts). Isi di object storage. message_id NULL = sudah diminta/diunggah
-- tetapi belum terkirim; disapu setelah sehari. Pesan boleh tanpa teks hanya bila ada gambarnya (dijaga kode).
-- thumb_key = versi kecil untuk bubble chat; NULL bila gambarnya memang sudah kecil.
CREATE TABLE IF NOT EXISTS team_images (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('all','NRT','WPB','project')),
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES team_messages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  thumb_key TEXT UNIQUE,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  width INTEGER,
  height INTEGER,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((scope = 'project') = (project_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS team_images_message_idx ON team_images(message_id);
CREATE INDEX IF NOT EXISTS team_images_project_idx ON team_images(project_id);

-- Pesan terakhir yang sudah dibaca per orang per ruang (kunci ruang: 'all', 'NRT', 'WPB'; 'p<id>' = ruang proyek lama).
CREATE TABLE IF NOT EXISTS team_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room TEXT NOT NULL,
  last_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, room)
);

-- Kapan satu pesan dibaca satu orang, untuk Info pesan. Sudah atau belumnya ditentukan team_reads.last_id: pesan yang dibaca
-- sebelum tabel ini ada tidak punya baris, jadi jamnya tidak diketahui.
CREATE TABLE IF NOT EXISTS team_seen (
  message_id INTEGER NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (message_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS team_seen_user_idx ON team_seen(user_id);

-- Reaksi emoji, satu per orang per pesan.
CREATE TABLE IF NOT EXISTS team_reactions (
  message_id INTEGER NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (message_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS team_reactions_user_idx ON team_reactions(user_id);

-- Perangkat yang menerima notifikasi chat (Web Push, lib/push.ts). id = sha256 dari endpoint: satu perangkat satu baris,
-- milik akun yang terakhir masuk di perangkat itu.
CREATE TABLE IF NOT EXISTS push_subs (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'id',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS push_subs_user_idx ON push_subs(user_id);

-- Brand Memory (lib/brands.ts): pengetahuan brand lintas proyek. Brand tidak pernah dihapus permanen,
-- hanya diarsipkan, supaya pengetahuannya tetap ada setelah proyeknya selesai atau dihapus.
-- agency = divisi pemilik = siapa yang boleh melihat (pemeriksaan di server, lib/access.ts).
-- client_id hanya tautan; data kontak klien tidak pernah ikut dikirim ke AI.
CREATE TABLE IF NOT EXISTS brands (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB')),
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  archived_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS brands_agency_name_uq ON brands(agency, name COLLATE NOCASE);

-- Satu kartu pengetahuan brand. Isinya ada di brand_revisions:
--   head_revision_id     = versi terbaru yang berlaku untuk disunting (menunggu atau disetujui);
--   verified_revision_id = versi yang disetujui dan dipakai AI (NULL = belum pernah disetujui).
-- category divalidasi di kode (BRAND_CATEGORIES) supaya kategori baru tidak butuh migrasi.
CREATE TABLE IF NOT EXISTS brand_entries (
  id INTEGER PRIMARY KEY,
  brand_id INTEGER NOT NULL REFERENCES brands(id),
  category TEXT NOT NULL,
  head_revision_id INTEGER,
  verified_revision_id INTEGER,
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS brand_entries_brand_idx ON brand_entries(brand_id, category);

-- Riwayat versi kartu. Isi (judul, isi, sumber, penulis) tidak pernah diubah setelah ditulis; yang
-- diisi belakangan hanya keputusan: disetujui / ditolak / diganti (versi menunggu yang ditimpa versi
-- lebih baru). brand_id disalin dari kartunya supaya setiap query bisa disaring per brand.
CREATE TABLE IF NOT EXISTS brand_revisions (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES brand_entries(id),
  brand_id INTEGER NOT NULL REFERENCES brands(id),
  base_revision_id INTEGER REFERENCES brand_revisions(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  source_kind TEXT NOT NULL,
  source_ref TEXT,
  note TEXT,
  ai_generated INTEGER NOT NULL DEFAULT 0 CHECK (ai_generated IN (0,1)),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decision TEXT CHECK (decision IN ('disetujui','ditolak','diganti')),
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS brand_revisions_entry_idx ON brand_revisions(entry_id, id);
CREATE INDEX IF NOT EXISTS brand_revisions_pending_idx ON brand_revisions(brand_id, decision);

-- Rekening & kontak yang tercetak di invoice (lib/invoices.ts). Satu divisi boleh punya banyak; tepat satu
-- yang utama (is_main) selama divisinya punya profil: bawaan invoice baru dan kop dokumen PDF Sora.
CREATE TABLE IF NOT EXISTS invoice_profiles (
  id INTEGER PRIMARY KEY,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB')),
  is_main INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0,1)),
  bank TEXT NOT NULL DEFAULT '',
  account_no TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  signer TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS invoice_profiles_agency_idx ON invoice_profiles(agency);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_profiles_main_idx ON invoice_profiles(agency) WHERE is_main=1;

-- Invoice untuk klien (lib/invoices.ts), per divisi. Nomor INV-NNNN-YYYY urut per divisi per tahun;
-- UNIQUE jadi pengaman terakhir. Angka (harga, diskon, DP) hanya dari manusia; subtotal dan total
-- dihitung setiap kali ditampilkan, tidak disimpan. Invoice tetap ada bila proyeknya dihapus.
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB')),
  year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  seq INTEGER NOT NULL CHECK (seq BETWEEN 1 AND 9999),
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  billed_to TEXT NOT NULL CHECK (length(billed_to) BETWEEN 1 AND 200),
  subject TEXT NOT NULL DEFAULT '',
  issue_date TEXT NOT NULL,
  due_date TEXT,
  note TEXT,
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_bp INTEGER NOT NULL DEFAULT 0 CHECK (tax_bp BETWEEN 0 AND 10000),
  paid INTEGER NOT NULL DEFAULT 0 CHECK (paid >= 0),
  status TEXT NOT NULL DEFAULT 'draf' CHECK (status IN ('draf','terkirim','lunas','batal')),
  share_token TEXT UNIQUE,
  share_expires_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (agency, year, seq)
);
CREATE INDEX IF NOT EXISTS invoices_project_idx ON invoices(project_id);
CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  description TEXT NOT NULL,
  unit TEXT,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0)
);
CREATE INDEX IF NOT EXISTS invoice_items_invoice_idx ON invoice_items(invoice_id, position);
-- Foto dokumentasi di halaman kedua invoice: gambar dari berkas proyek invoice itu.
-- Bila berkasnya dihapus, fotonya hilang dari invoice.
CREATE TABLE IF NOT EXISTS invoice_photos (
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (invoice_id, file_id)
);
CREATE INDEX IF NOT EXISTS invoice_photos_file_idx ON invoice_photos(file_id);

-- Divisi yang punya kas kecil (lib/pettyCash.ts). NRT dan WPB = divisi aplikasi (lib/config.ts), selalu ada.
-- Divisi lain hanya berlaku di kas kecil: tidak punya proyek, invoice, atau anggota sendiri.
CREATE TABLE IF NOT EXISTS petty_divisions (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(name) BETWEEN 1 AND 40),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO petty_divisions (code, name)
  SELECT column1, column2 FROM (VALUES ('NRT', 'Studio Narta'), ('WPB', 'WP Build'))
  WHERE column1 NOT IN (SELECT code FROM petty_divisions);

-- Petty cash per divisi (lib/pettyCash.ts): pengeluaran mendadak dan pengisian ulang kas.
-- Saldo dihitung dari catatan, tidak disimpan. Catatan tetap ada bila proyeknya dihapus.
CREATE TABLE IF NOT EXISTS petty_cash (
  id INTEGER PRIMARY KEY,
  agency TEXT NOT NULL REFERENCES petty_divisions(code),
  entry_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('keluar','isi')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  category TEXT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS petty_cash_agency_date_idx ON petty_cash(agency, entry_date);
CREATE INDEX IF NOT EXISTS petty_cash_project_idx ON petty_cash(project_id);

-- Kategori pengeluaran kas kecil, satu daftar untuk semua divisi (lib/pettyCash.ts). petty_cash.category
-- menyimpan `code` yang tidak pernah berubah, jadi ganti nama berlaku di semua transaksi tanpa menyentuhnya.
-- Dihapus = deleted_at terisi: hilang dari pilihan, transaksi lama tetap menampilkan namanya.
-- name_en hanya untuk kategori bawaan; nama buatan tim tidak diterjemahkan.
CREATE TABLE IF NOT EXISTS petty_categories (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  name_en TEXT,
  sort INTEGER NOT NULL DEFAULT 100,
  deleted_at TEXT,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Isi awal, sekali saja: baris tidak pernah dihapus, jadi tabel kosong berarti baru dibuat.
INSERT INTO petty_categories (code, name, name_en, sort)
  SELECT column1, column2, column3, column4 FROM (VALUES
    ('Transport', 'Transportasi', 'Transportation', 1),
    ('Parkir & tol', 'Parkir & tol', 'Parking & tolls', 2),
    ('Konsumsi', 'Konsumsi', 'Meals', 3),
    ('ATK', 'Alat tulis kantor', 'Office supplies', 4),
    ('Material', 'Material', NULL, 5),
    ('Ongkir', 'Ongkos kirim', 'Shipping', 6),
    ('Lainnya', 'Lainnya', 'Other', 1000))
  WHERE NOT EXISTS (SELECT 1 FROM petty_categories);

-- WhatsApp Sora (lib/whatsapp.ts): nomor WA yang terhubung ke akun. Satu nomor satu akun.
-- Terhubung lewat kode: pengguna membuat kode di halaman Akun lalu mengirimnya dari WA-nya ke nomor Sora,
-- jadi nomor terbukti milik pengirim. jid NULL = kode masih menunggu. chat_id = chat umum Sora yang dipakai WA.
CREATE TABLE IF NOT EXISTS wa_links (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  jid TEXT UNIQUE,
  jid_alt TEXT UNIQUE,
  code TEXT UNIQUE,
  code_expires TEXT,
  chat_id INTEGER REFERENCES assistant_chats(id) ON DELETE SET NULL,
  linked_at TEXT
);
-- Chat Sora per orang per grup WhatsApp. Terpisah dari chat pribadi (wa_links.chat_id) supaya isi chat pribadi
-- tidak pernah terbawa ke jawaban yang dibaca seluruh grup.
CREATE TABLE IF NOT EXISTS wa_group_chats (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_jid TEXT NOT NULL,
  chat_id INTEGER NOT NULL UNIQUE REFERENCES assistant_chats(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, group_jid)
);
-- Gambar/video yang diminta lewat Sora di WhatsApp (lib/waMedia.ts): hasilnya dikirim ke chat tempat ia diminta
-- (group_jid; NULL = chat pribadi peminta),
-- dan chat_id membuat Sora tahu media mana yang dimaksud permintaan lanjutan.
CREATE TABLE IF NOT EXISTS wa_media (
  job_id INTEGER PRIMARY KEY REFERENCES media_jobs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id INTEGER REFERENCES assistant_chats(id) ON DELETE SET NULL,
  group_jid TEXT,
  status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu','terkirim','gagal','batal')),
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS wa_media_chat_idx ON wa_media(chat_id);
CREATE INDEX IF NOT EXISTS wa_media_waiting_idx ON wa_media(job_id) WHERE status='menunggu';
-- Bukti (foto nota/struk, PDF) per catatan petty cash (lib/pettyReceipts.ts). Isi di object storage;
-- objek dihapus lewat kode sebelum barisnya (CASCADE hanya pengaman bila catatannya terhapus langsung).
CREATE TABLE IF NOT EXISTS petty_receipts (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES petty_cash(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready')),
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS petty_receipts_entry_idx ON petty_receipts(entry_id, status);

-- PDF buatan Sora (lib/pdfDocs.ts). Yang disimpan isinya (spec, JSON), bukan berkas: PDF digambar ulang
-- setiap kali dibuka (lib/pdfRender.ts). invoice_id terisi = kartu ke PDF invoice yang sudah ada, tanpa spec.
CREATE TABLE IF NOT EXISTS assistant_docs (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES assistant_chats(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES assistant_messages(id) ON DELETE CASCADE,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB')),
  title TEXT NOT NULL,
  spec TEXT,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((spec IS NULL) <> (invoice_id IS NULL))
);
CREATE INDEX IF NOT EXISTS assistant_docs_chat_idx ON assistant_docs(chat_id);
CREATE INDEX IF NOT EXISTS assistant_docs_message_idx ON assistant_docs(message_id);
CREATE INDEX IF NOT EXISTS assistant_docs_invoice_idx ON assistant_docs(invoice_id);

-- Gambar 2D buatan Sora (lib/sketch.ts). Yang disimpan isiannya (JSON); gambarnya ditata ulang setiap kali dibuka.
CREATE TABLE IF NOT EXISTS assistant_sketches (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES assistant_chats(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES assistant_messages(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  spec TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS assistant_sketches_chat_idx ON assistant_sketches(chat_id);
CREATE INDEX IF NOT EXISTS assistant_sketches_message_idx ON assistant_sketches(message_id);

-- Media sosial dari Repliz (lib/social.ts). Akun dipasangkan super admin ke satu klien, atau internal=1 untuk
-- akun milik Studio Narta sendiri. Yang belum dipasangkan tidak diambil insight-nya dan tidak terlihat staf.
-- gone=1: sudah tidak ada di Repliz; riwayatnya disimpan. stats = ringkasan terakhir (JSON AccountStats).
CREATE TABLE IF NOT EXISTS social_accounts (
  id INTEGER PRIMARY KEY,
  repliz_id TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  username TEXT,
  connected INTEGER NOT NULL DEFAULT 1 CHECK (connected IN (0,1)),
  gone INTEGER NOT NULL DEFAULT 0 CHECK (gone IN (0,1)),
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  internal INTEGER NOT NULL DEFAULT 0 CHECK (internal IN (0,1)),
  stats TEXT,
  stats_at TEXT,
  stats_error TEXT,
  posts_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (internal = 0 OR client_id IS NULL)
);
CREATE INDEX IF NOT EXISTS social_accounts_client_idx ON social_accounts(client_id);

-- Angka harian per akun. Platform hanya memberi sekitar 30 hari ke belakang; riwayat lebih panjang terkumpul di sini.
-- NULL = platform tidak memberi angka itu (bukan nol).
CREATE TABLE IF NOT EXISTS social_days (
  account_id INTEGER NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  followers INTEGER,
  views INTEGER,
  reach INTEGER,
  interactions INTEGER,
  PRIMARY KEY (account_id, date)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS social_posts (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL,
  type TEXT,
  caption TEXT,
  url TEXT,
  thumbnail TEXT,
  posted_at TEXT NOT NULL,
  views INTEGER, reach INTEGER, likes INTEGER, comments INTEGER, shares INTEGER, saves INTEGER,
  interactions INTEGER,
  stats_at TEXT,
  gone INTEGER NOT NULL DEFAULT 0 CHECK (gone IN (0,1)),
  UNIQUE (account_id, post_id)
);
CREATE INDEX IF NOT EXISTS social_posts_posted_idx ON social_posts(account_id, posted_at);

-- Unggahan terjadwal ke media sosial (lib/socialSchedule.ts). Isi dibekukan saat admin menekan Jadwalkan;
-- `fingerprint` membuktikan kontennya belum diubah sejak itu. publish_at dan sent_at dalam ISO UTC.
--   terjadwal -> mengirim (diklaim sebelum memanggil Repliz) -> dikirim (dipegang Repliz) -> terbit | gagal; batal kapan saja.
CREATE TABLE IF NOT EXISTS social_schedules (
  id INTEGER PRIMARY KEY,
  content_id INTEGER REFERENCES content_items(id) ON DELETE SET NULL,
  account_id INTEGER NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  idea TEXT NOT NULL,
  publish_at TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('image','video','reel','album','story')),
  body TEXT NOT NULL,
  -- [{ type, key, copy }]: objek di bucket; copy = salinan khusus unggahan ini, dihapus setelah selesai.
  media TEXT NOT NULL CHECK (json_valid(media)),
  token TEXT NOT NULL UNIQUE,
  origin TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'terjadwal' CHECK (status IN ('terjadwal','mengirim','dikirim','terbit','gagal','batal')),
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  repliz_id TEXT UNIQUE,
  post_url TEXT,
  error TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (status <> 'dikirim' OR repliz_id IS NOT NULL)
);
-- Satu konten hanya boleh punya satu jadwal berjalan.
CREATE UNIQUE INDEX IF NOT EXISTS social_schedules_active_idx ON social_schedules(content_id) WHERE status IN ('terjadwal','mengirim','dikirim');
CREATE INDEX IF NOT EXISTS social_schedules_content_idx ON social_schedules(content_id, id);
CREATE INDEX IF NOT EXISTS social_schedules_status_idx ON social_schedules(status, publish_at);

-- Komentar di akun media sosial yang dipasangkan ke klien (lib/socialComments.ts). Hanya komentar yang belum ditangani
-- yang diambil dari Repliz. reply_state: mengirim (diklaim sebelum memanggil Repliz) -> terkirim | ragu (hasilnya tidak diketahui).
CREATE TABLE IF NOT EXISTS social_comments (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  repliz_id TEXT NOT NULL UNIQUE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  is_reply INTEGER NOT NULL DEFAULT 0 CHECK (is_reply IN (0,1)),
  post_text TEXT,
  post_url TEXT,
  commented_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu','selesai')),
  -- Draf AI dan catatan bila perlu jawaban tim. NULL keduanya = belum pernah disiapkan.
  draft TEXT,
  note TEXT,
  reply TEXT,
  reply_state TEXT CHECK (reply_state IN ('mengirim','ragu','terkirim')),
  error TEXT,
  handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  handled_at TEXT,
  CHECK (reply_state IS NULL OR reply IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS social_comments_status_idx ON social_comments(status, account_id, commented_at);
