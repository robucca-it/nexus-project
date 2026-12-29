import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, type DB } from "../lib/db.ts";
import { createPetty } from "../lib/pettyCash.ts";
import {
  MAX_RECEIPTS, MAX_RECEIPT_BYTES, beginReceipt, deleteEntryWithReceipts, finishReceipt, readyReceipt, receiptEntry, receiptsFor,
  removeReceipt, sweepStaleReceipts,
} from "../lib/pettyReceipts.ts";
import { StoreError, type ObjectStore } from "../lib/storage.ts";

function fakeStore() {
  const objects = new Map<string, number>();
  const state = { down: false };
  const store: ObjectStore = {
    async presignPut(key, o) { return { url: `https://bucket.test/${key}`, headers: { "content-type": o.mime } }; },
    async presignGet(key) { return `https://bucket.test/${key}?get`; },
    async head(key) { if (state.down) throw new StoreError("down"); const s = objects.get(key); return s === undefined ? null : { size: s }; },
    async remove(key) { if (state.down) throw new StoreError("down"); objects.delete(key); },
    async put(key, body) { objects.set(key, body.length); },
    async putFile() {},
    async copy() { return false; },
    async get() { return null; },
    async getRange() { return null; },
  };
  return { store, objects, state };
}

function seed(): { db: DB; u: number; entry: number } {
  const db = openDb(":memory:");
  const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Rina','r@x.id','x','WPB','staff')").run().lastInsertRowid);
  const r = createPetty(db, "WPB", { kind: "keluar", date: "2026-12-20", amount: "15000", description: "Parkir", category: "Parkir & tol", projectId: null, note: null }, u, "2026-12-21");
  assert.ok(r.ok);
  return { db, u, entry: (r as { id: number }).id };
}
const keyOf = (db: DB, id: number) => db.prepare("SELECT object_key FROM petty_receipts WHERE id=?").pluck().get(id) as string;
const nota = { name: "nota.jpg", mime: "image/jpeg", size: 1000 };

test("unggah bukti: pending -> ready, kunci per divisi, tampil hanya setelah dikonfirmasi", async () => {
  const { db, u, entry } = seed();
  const { store, objects } = fakeStore();
  const r = await beginReceipt(db, store, { entryId: entry, userId: u, ...nota });
  assert.ok(r.ok);
  const id = (r as { id: number }).id;
  assert.match(keyOf(db, id), /^petty\/WPB\/[0-9a-f]{32}$/);
  assert.equal(receiptsFor(db, [entry]).size, 0);
  assert.equal(readyReceipt(db, id), undefined);
  assert.deepEqual(await finishReceipt(db, store, id), { ok: false, error: "File belum tersimpan di penyimpanan. Unggah kembali." });
  objects.set(keyOf(db, id), 999);
  assert.equal((await finishReceipt(db, store, id)).ok, false); // ukuran tidak cocok: objek dibuang
  assert.equal(objects.has(keyOf(db, id)), false);
  objects.set(keyOf(db, id), 1000);
  assert.deepEqual(await finishReceipt(db, store, id), { ok: true });
  assert.deepEqual(await finishReceipt(db, store, id), { ok: true }); // aman diulang
  assert.equal(receiptsFor(db, [entry]).get(entry)?.[0].name, "nota.jpg");
  assert.equal(readyReceipt(db, id)?.agency, "WPB");
  assert.equal(receiptEntry(db, id), entry);
});

test("validasi bukti", async () => {
  const { db, u, entry } = seed();
  const { store } = fakeStore();
  const err = async (o: Partial<typeof nota> & { entryId?: number }) => {
    const r = await beginReceipt(db, store, { entryId: entry, userId: u, ...nota, ...o });
    assert.equal(r.ok, false);
    return (r as { error: string }).error;
  };
  assert.match(await err({ entryId: 9999 }), /Transaksi/);
  assert.match(await err({ mime: "application/zip", name: "a.zip" }), /foto/);
  assert.match(await err({ mime: "image/gif", name: "a.gif" }), /foto/);
  assert.match(await err({ size: 0 }), /kosong/);
  assert.match(await err({ size: MAX_RECEIPT_BYTES + 1 }), /melebihi batas/);
  assert.ok((await beginReceipt(db, store, { entryId: entry, userId: u, name: "nota.pdf", mime: "application/pdf", size: 10 })).ok);
  assert.ok((await beginReceipt(db, store, { entryId: entry, userId: u, name: "IMG_1.HEIC", mime: "image/heic", size: 10 })).ok);
});

test("maksimal bukti per catatan; unggahan lama yang terbengkalai tidak dihitung", async () => {
  const { db, u, entry } = seed();
  const { store } = fakeStore();
  for (let i = 0; i < MAX_RECEIPTS; i++) assert.ok((await beginReceipt(db, store, { entryId: entry, userId: u, ...nota })).ok);
  assert.match((await beginReceipt(db, store, { entryId: entry, userId: u, ...nota }) as { error: string }).error, /Maksimal/);
  db.prepare("UPDATE petty_receipts SET created_at=datetime('now','-2 hours')").run();
  assert.ok((await beginReceipt(db, store, { entryId: entry, userId: u, ...nota })).ok);
});

test("hapus bukti dan catatan: objek dulu, gagal storage = data tetap", async () => {
  const { db, u, entry } = seed();
  const { store, objects, state } = fakeStore();
  const ids: number[] = [];
  for (let i = 0; i < 2; i++) {
    const r = await beginReceipt(db, store, { entryId: entry, userId: u, ...nota });
    const id = (r as { id: number }).id;
    objects.set(keyOf(db, id), 1000);
    await finishReceipt(db, store, id);
    ids.push(id);
  }
  assert.ok(await removeReceipt(db, store, ids[0]));
  assert.equal(objects.size, 1);
  assert.equal(await removeReceipt(db, store, ids[0]), false);

  state.down = true;
  await assert.rejects(deleteEntryWithReceipts(db, store, entry), StoreError);
  assert.ok(db.prepare("SELECT 1 FROM petty_cash WHERE id=?").get(entry));
  assert.equal(receiptsFor(db, [entry]).get(entry)?.length, 1);
  assert.equal((await deleteEntryWithReceipts(db, null, entry)).ok, false); // ada bukti, storage mati
  state.down = false;
  assert.deepEqual(await deleteEntryWithReceipts(db, store, entry), { ok: true });
  assert.equal(objects.size, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM petty_receipts").pluck().get(), 0);
  assert.equal(db.prepare("SELECT 1 FROM petty_cash WHERE id=?").get(entry), undefined);
});

test("catatan tanpa bukti bisa dihapus walau storage belum aktif", async () => {
  const { db, entry } = seed();
  assert.deepEqual(await deleteEntryWithReceipts(db, null, entry), { ok: true });
});

test("sapuan: hanya pending yang lebih dari sehari", async () => {
  const { db, u, entry } = seed();
  const { store, objects } = fakeStore();
  const a = (await beginReceipt(db, store, { entryId: entry, userId: u, ...nota }) as { id: number }).id;
  const b = (await beginReceipt(db, store, { entryId: entry, userId: u, ...nota }) as { id: number }).id;
  objects.set(keyOf(db, a), 1000); // PUT selesai tapi tidak pernah dikonfirmasi
  db.prepare("UPDATE petty_receipts SET created_at=datetime('now','-2 days') WHERE id=?").run(a);
  assert.equal(await sweepStaleReceipts(db, store), 1);
  assert.equal(objects.size, 0);
  assert.equal(receiptEntry(db, a), undefined);
  assert.equal(receiptEntry(db, b), entry);
});
