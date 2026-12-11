// Menguji migrasi SQL + RLS pada Postgres sungguhan (PGlite, in-process) dengan stub skema Supabase Auth.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION = fs.readFileSync(new URL("../supabase/migrations/20261211000000_init.sql", import.meta.url), "utf8");
const MEMBER = "11111111-1111-1111-1111-111111111111";
const ADMIN = "22222222-2222-2222-2222-222222222222";
const OUTSIDER = "33333333-3333-3333-3333-333333333333"; // akun Auth tanpa profil (bukan tim)

const pg = new PGlite();

/** Jalankan fn sebagai peran Supabase tertentu (claims JWT disimulasikan lewat GUC seperti PostgREST). */
async function as<T>(role: "anon" | "authenticated" | "postgres", uid: string | null, fn: () => Promise<T>): Promise<T> {
  await pg.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ""}', false);`);
  try {
    return await fn();
  } finally {
    await pg.exec("reset role");
  }
}

before(async () => {
  await pg.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    insert into auth.users values ('${MEMBER}'), ('${ADMIN}'), ('${OUTSIDER}');
  `);
  await pg.exec(MIGRATION);
  await pg.exec(`
    insert into public.profiles (id, name, agency, role) values
      ('${MEMBER}', 'Devina', 'NRT', 'staff'), ('${ADMIN}', 'Dio', 'ALL', 'admin');
  `);
});

test("kode proyek: urut per agency per tahun, tanpa bentrok", async () => {
  await as("authenticated", MEMBER, async () => {
    const c = (await pg.query<{ id: number }>("insert into clients (name) values ('Kopituju') returning id")).rows[0].id;
    const q = (agency: string, year: number) =>
      pg.query<{ code: string }>("select (create_project($1, $2, 'x', 'proyek', null, null, null, $3)).code", [agency, c, year]);
    assert.equal((await q("NRT", 2026)).rows[0].code, "NRT-2026-001");
    assert.equal((await q("NRT", 2026)).rows[0].code, "NRT-2026-002");
    assert.equal((await q("WPB", 2026)).rows[0].code, "WPB-2026-001");
    assert.equal((await q("NRT", 2027)).rows[0].code, "NRT-2027-001");
    await assert.rejects(() => q("XXX", 2026));
  });
});

test("create_project_for_client memakai ulang klien dengan nama sama (tanpa beda huruf besar)", async () => {
  await as("authenticated", MEMBER, async () => {
    await pg.query("select create_project_for_client('Kedai Baru', 'NRT', 'a', 'proyek')");
    await pg.query("select create_project_for_client('kedai baru', 'WPB', 'b', 'proyek')");
    const n = (await pg.query<{ n: number }>("select count(*)::int as n from clients where lower(name) = 'kedai baru'")).rows[0].n;
    assert.equal(n, 1);
  });
});

test("convert_lead: klien + proyek + tanda deal, idempoten", async () => {
  await as("authenticated", MEMBER, async () => {
    const id = (await pg.query<{ id: number }>("insert into leads (agency, client_name, services) values ('WPB', 'Bu Sari', 'Desain coffee shop') returning id")).rows[0].id;
    const a = (await pg.query<{ convert_lead: number }>("select convert_lead($1, 'proyek')", [id])).rows[0].convert_lead;
    const b = (await pg.query<{ convert_lead: number }>("select convert_lead($1, 'proyek')", [id])).rows[0].convert_lead;
    assert.equal(a, b, "panggilan kedua mengembalikan proyek yang sama");
    const lead = (await pg.query<{ status: string; project_id: number }>("select status, project_id from leads where id=$1", [id])).rows[0];
    assert.deepEqual(lead, { status: "deal", project_id: a });
    const noAgency = (await pg.query<{ id: number }>("insert into leads (client_name) values ('Tanpa agency') returning id")).rows[0].id;
    await assert.rejects(() => pg.query("select convert_lead($1, 'proyek')", [noAgency]), /agency/);
  });
});

test("RLS: anon dan akun tanpa profil tidak bisa membaca atau menulis", async () => {
  await assert.rejects(() => as("anon", null, () => pg.query("select * from clients")), /permission denied/);
  await as("authenticated", OUTSIDER, async () => {
    assert.equal((await pg.query("select * from clients")).rows.length, 0, "tidak ada baris terlihat");
    assert.equal((await pg.query("select * from projects")).rows.length, 0);
    await assert.rejects(() => pg.query("insert into clients (name) values ('x')"), /row-level security/);
    await assert.rejects(() => pg.query("insert into leads (client_name) values ('x')"), /row-level security/);
  });
});

test("RLS: anggota tidak bisa mengubah profil, dan log AI hanya atas namanya + hanya admin yang membaca", async () => {
  await as("authenticated", MEMBER, async () => {
    await assert.rejects(() => pg.query("update profiles set role='admin' where id=$1", [MEMBER]), /permission denied/);
    await assert.rejects(() => pg.query("insert into profiles (id, name, agency, role) values ($1,'x','ALL','admin')", [OUTSIDER]), /permission denied/);
    await pg.query("insert into ai_logs (feature, user_id, ok) values ('t', $1, true)", [MEMBER]);
    await assert.rejects(() => pg.query("insert into ai_logs (feature, user_id, ok) values ('t', $1, true)", [ADMIN]), /row-level security/);
    assert.equal((await pg.query("select * from ai_logs")).rows.length, 0, "staff tidak boleh membaca log");
    await assert.rejects(() => pg.query("delete from ai_logs"), /permission denied/);
  });
  await as("authenticated", ADMIN, async () => {
    assert.equal((await pg.query("select * from ai_logs")).rows.length, 1);
  });
});

test("view overview mengikuti RLS (security_invoker)", async () => {
  await as("authenticated", OUTSIDER, async () => {
    assert.equal((await pg.query("select * from project_overview")).rows.length, 0);
  });
  await as("authenticated", MEMBER, async () => {
    assert.ok((await pg.query("select * from project_overview")).rows.length > 0);
  });
});
