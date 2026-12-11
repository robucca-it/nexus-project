-- Narta Dev: skema awal di Supabase (Postgres). Pengganti lib/schema.sql (SQLite).
-- Prinsip keamanan:
--  * Semua tabel memakai Row Level Security. Akses hanya untuk anggota tim, yaitu
--    akun Supabase Auth yang punya baris di public.profiles. Akun "authenticated"
--    saja TIDAK cukup, karena publishable/anon key bersifat publik dan pendaftaran
--    (sign up) Supabase bisa saja masih aktif.
--  * public.profiles hanya diisi admin lewat secret/service-role key (scripts/seed.ts).
--  * Peran anon tidak diberi hak apa pun.

-- ---------- Anggota tim ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  agency text not null check (agency in ('NRT','WPB','ALL')),
  role text not null check (role in ('admin','staff')),
  created_at timestamptz not null default now()
);

-- SECURITY DEFINER supaya bisa dipakai di policy tanpa rekursi RLS.
create function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()));
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin');
$$;

-- ---------- Data kerja ----------
create table public.clients (
  id bigint generated always as identity primary key,
  name text not null,
  contact_name text,
  phone text,
  city text,
  notes text,
  created_at timestamptz not null default now()
);
create index clients_name_lower_idx on public.clients (lower(name));

create table public.projects (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^(NRT|WPB)-[0-9]{4}-[0-9]{3,}$'),
  agency text not null check (agency in ('NRT','WPB')),
  client_id bigint not null references public.clients(id),
  title text not null,
  kind text not null check (kind in ('proyek','retainer')),
  status text not null default 'draf',
  scope text,
  dp_received boolean not null default false,
  revision_limit integer check (revision_limit >= 0),
  start_date date,
  due_date date,
  created_at timestamptz not null default now(),
  check (split_part(code, '-', 1) = agency)
);
create index projects_client_idx on public.projects (client_id);
create index projects_status_idx on public.projects (status);

create table public.leads (
  id bigint generated always as identity primary key,
  agency text check (agency in ('NRT','WPB')),
  client_name text not null,
  contact_name text,
  phone text,
  city text,
  summary text,
  services text,
  budget_text text,
  deadline_text text,
  missing_info text,
  raw_text text,
  status text not null default 'baru',
  owner_id uuid references public.profiles(id) on delete set null,
  ai_extracted boolean not null default false,
  project_id bigint references public.projects(id) on delete set null,
  created_at timestamptz not null default now()
);
create index leads_status_idx on public.leads (status);
create index leads_owner_idx on public.leads (owner_id);
create index leads_project_idx on public.leads (project_id);

create table public.tasks (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.projects(id) on delete cascade,
  title text not null,
  assignee_id uuid references public.profiles(id) on delete set null,
  due_date date,
  status text not null default 'todo',
  ai_generated boolean not null default false,
  created_at timestamptz not null default now()
);
create index tasks_project_idx on public.tasks (project_id);
create index tasks_assignee_idx on public.tasks (assignee_id, status);
create index tasks_due_idx on public.tasks (due_date) where status <> 'selesai';

create table public.content_items (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.projects(id) on delete cascade,
  publish_date date not null,
  platform text not null,
  pillar text,
  idea text not null,
  caption text,
  status text not null default 'ide',
  ai_generated boolean not null default false,
  created_at timestamptz not null default now()
);
create index content_project_date_idx on public.content_items (project_id, publish_date);
create index content_date_idx on public.content_items (publish_date);

create table public.reports (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.projects(id) on delete cascade,
  period text not null check (period ~ '^[0-9]{4}-[0-9]{2}$'),
  body text not null,
  created_at timestamptz not null default now(),
  unique (project_id, period)
);

-- Jejak pemakaian AI: untuk audit dan memantau biaya.
create table public.ai_logs (
  id bigint generated always as identity primary key,
  feature text not null,
  user_id uuid references public.profiles(id) on delete set null,
  model text,
  input_tokens integer,
  output_tokens integer,
  ok boolean not null,
  error text,
  created_at timestamptz not null default now()
);
create index ai_logs_user_idx on public.ai_logs (user_id);

-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
alter table public.clients enable row level security;
alter table public.projects enable row level security;
alter table public.leads enable row level security;
alter table public.tasks enable row level security;
alter table public.content_items enable row level security;
alter table public.reports enable row level security;
alter table public.ai_logs enable row level security;

-- Profil: anggota boleh melihat daftar tim (untuk pilihan PIC). Tambah/ubah hanya lewat secret key.
create policy profiles_select on public.profiles for select to authenticated using ((select public.is_member()));

-- Data kerja: semua anggota tim boleh baca/tulis (sama dengan perilaku aplikasi SQLite).
-- Pembatasan per agency belum diterapkan: aturannya belum diputuskan client.
create policy clients_rw on public.clients for all to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));
create policy projects_rw on public.projects for all to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));
create policy leads_rw on public.leads for all to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));
create policy tasks_rw on public.tasks for all to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));
create policy content_rw on public.content_items for all to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));
create policy reports_rw on public.reports for all to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));

-- Log AI: anggota hanya boleh menulis atas namanya sendiri; hanya admin yang membaca. Tidak bisa diubah/dihapus.
create policy ai_logs_insert on public.ai_logs for insert to authenticated
  with check ((select public.is_member()) and user_id = (select auth.uid()));
create policy ai_logs_select on public.ai_logs for select to authenticated using ((select public.is_admin()));

-- Hak tabel: anon tidak dapat apa pun; profiles hanya baca; ai_logs tanpa update/delete.
-- Hak diberikan eksplisit (tidak bergantung pada default privileges Supabase).
revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on public.clients, public.projects, public.leads, public.tasks,
  public.content_items, public.reports to authenticated;
grant select on public.profiles to authenticated;
grant select, insert on public.ai_logs to authenticated;

-- ---------- Kode proyek NRT/WPB-YYYY-NNN ----------
-- Nomor urut per agency per tahun (WIB). Advisory lock transaksi mencegah dua
-- permintaan bersamaan mendapat nomor sama; UNIQUE(code) tetap jadi pengaman terakhir.
-- SECURITY INVOKER: RLS tetap berlaku untuk pemanggil.
create function public.create_project(
  p_agency text, p_client_id bigint, p_title text, p_kind text,
  p_scope text default null, p_start_date date default null, p_due_date date default null,
  p_year integer default null
) returns public.projects
language plpgsql security invoker set search_path = '' as $$
declare
  y integer := coalesce(p_year, extract(year from (now() at time zone 'Asia/Jakarta'))::integer);
  seq integer;
  r public.projects;
begin
  if p_agency not in ('NRT','WPB') then raise exception 'agency tidak valid: %', p_agency; end if;
  perform pg_advisory_xact_lock(hashtext('narta.project_code'), hashtext(p_agency || '-' || y));
  select coalesce(max(substring(code from '^[A-Z]{3}-[0-9]{4}-([0-9]+)$')::integer), 0) + 1 into seq
    from public.projects where code like p_agency || '-' || y || '-%';
  insert into public.projects (code, agency, client_id, title, kind, status, scope, start_date, due_date)
  values (p_agency || '-' || y || '-' || lpad(seq::text, 3, '0'), p_agency, p_client_id, p_title, p_kind, 'draf',
          p_scope, p_start_date, p_due_date)
  returning * into r;
  return r;
end $$;

-- Proyek baru dari form: pakai klien yang sudah ada (nama sama, tanpa beda huruf besar) atau buat baru.
create function public.create_project_for_client(
  p_client_name text, p_agency text, p_title text, p_kind text,
  p_scope text default null, p_start_date date default null, p_due_date date default null
) returns public.projects
language plpgsql security invoker set search_path = '' as $$
declare
  cid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('narta.client_name'), hashtext(lower(p_client_name)));
  select id into cid from public.clients where lower(name) = lower(p_client_name) order by id limit 1;
  if cid is null then
    insert into public.clients (name) values (p_client_name) returning id into cid;
  end if;
  return public.create_project(p_agency, cid, p_title, p_kind, p_scope, p_start_date, p_due_date);
end $$;

-- Lead -> klien + proyek, dalam satu transaksi. Idempoten: lead yang sudah punya proyek mengembalikan proyek itu.
create function public.convert_lead(p_lead_id bigint, p_kind text) returns bigint
language plpgsql security invoker set search_path = '' as $$
declare
  l public.leads;
  cid bigint;
  p public.projects;
begin
  select * into l from public.leads where id = p_lead_id for update;
  if not found then raise exception 'lead tidak ditemukan' using errcode = 'P0002'; end if;
  if l.project_id is not null then return l.project_id; end if;
  if l.agency is null then raise exception 'agency lead belum dipilih' using errcode = 'P0001'; end if;
  insert into public.clients (name, contact_name, phone, city)
    values (l.client_name, l.contact_name, l.phone, l.city) returning id into cid;
  p := public.create_project(l.agency, cid, left(l.client_name || ' - ' || coalesce(nullif(l.services, ''), 'Proyek'), 200),
                             p_kind, l.summary);
  update public.leads set status = 'deal', project_id = p.id where id = p_lead_id;
  return p.id;
end $$;

revoke execute on function public.create_project, public.create_project_for_client, public.convert_lead from public, anon;
grant execute on function public.create_project, public.create_project_for_client, public.convert_lead to authenticated;
revoke execute on function public.is_member, public.is_admin from public, anon;
grant execute on function public.is_member, public.is_admin to authenticated;

-- ---------- View untuk halaman (security_invoker: RLS tabel asal tetap berlaku) ----------
create view public.task_overview with (security_invoker = true) as
  select t.id, t.title, t.status, t.due_date, t.assignee_id, t.ai_generated, t.project_id,
         p.code, p.agency, p.status as project_status, u.name as assignee
  from public.tasks t
  join public.projects p on p.id = t.project_id
  left join public.profiles u on u.id = t.assignee_id;

create view public.project_overview with (security_invoker = true) as
  select p.*, c.name as client,
         (select count(*) from public.tasks t where t.project_id = p.id and t.status <> 'selesai')::integer as open_tasks
  from public.projects p
  join public.clients c on c.id = p.client_id;

create view public.content_overview with (security_invoker = true) as
  select ci.id, ci.project_id, ci.publish_date, ci.platform, ci.idea, ci.status, p.code
  from public.content_items ci
  join public.projects p on p.id = ci.project_id;

revoke all on public.task_overview, public.project_overview, public.content_overview from anon;
grant select on public.task_overview, public.project_overview, public.content_overview to authenticated;
