// Alat untuk Asisten (tool use Claude). AI memilih alat dan isiannya; servernya yang
// menjalankan, selalu dengan akun yang sedang login, jadi AI tidak bisa memperluas akses.
// buat_pdf dan buat_gambar menyimpan hasilnya di percakapan itu sendiri (lib/pdfDocs.ts, lib/sketch.ts), tanpa menyentuh data lain.
// Invoice yang diminta admin divisinya langsung dibuat (invoiceNow); perubahan lain menunggu persetujuan.
// Selebihnya hanya MEMBACA, kecuali siapkan_draf yang membuat KARTU konfirmasi: draf baru
// dibuat setelah orang menekan "Jalankan" (lib/assistantActions.ts). Tidak bergantung pada Next.js.
//
// Batas privasi: to-do pribadi hanya dibaca di chat umum (privat). Chat proyek/brand terlihat
// oleh seluruh divisi, jadi alat kalender di sana tidak memuat to-do pribadi. Begitu juga chat dari grup WhatsApp.
// Brand Memory sengaja tidak punya alat: hanya masuk lewat konteks chat proyek/brand, supaya
// pengetahuan antarbrand tidak tercampur di satu percakapan.
import type { DB } from "./db.ts";
import { m, pick } from "./i18n.ts";
import { projectContext } from "./assistant.ts";
import { isMonth, monthItems } from "./calendar.ts";
import { PROJECT_STATUSES, TASK_STATUSES, type Agency } from "./config.ts";
import { upcomingTasks } from "./dashboard.ts";
import { addDays } from "./util.ts";
import { ACTIONS, ACTION_KINDS, createAction } from "./assistantActions.ts";
import { proposeBrandCard, readBrand, readBudget, readFiles, readInvoices, readLeads, readPetty, searchKnowledge } from "./assistantKnowledge.ts";
import { INVOICE_STATUSES, getInvoice, getProfile, profileReady } from "./invoices.ts";
import { CHANGES, CHANGE_KINDS, approveChange, createChange, getChange, mayDecide } from "./assistantChanges.ts";
import { LEAD_STATUSES } from "./config.ts";
import { BRAND_CATEGORIES } from "./brands.ts";
import { attachInvoicePdf, createPdf, readPdf } from "./pdfDocs.ts";
import { createSketch, readSketch } from "./sketch.ts";
import { readSocial } from "./socialInsight.ts";

export type ToolUser = { id: number; name: string; agency: Agency | "ALL"; role?: "admin" | "staff" };
/**
 * Percakapan tempat alat dipanggil. messageId = pesan pengguna giliran ini (tempat kartu menempel).
 * brandId = brand percakapan (chat brand, atau brand proyek di chat proyek). brandRead diisi alat
 * baca_brand (whatsapp = jawaban dikirim ke WhatsApp, PDF ikut sebagai file): objek ini dipakai ulang selama satu jawaban, jadi satu jawaban hanya memakai satu brand.
 */
export type ToolChat = { kind: "proyek" | "brand" | "umum"; chatId: number; messageId: number; projectId: number | null; brandId?: number | null; brandRead?: number | null; whatsapp?: boolean };
export type ToolDef = { name: string; description: string; input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] } };

/** Paling banyak putaran alat dalam satu jawaban (pengaman biaya dan loop). */
export const MAX_TOOL_ROUNDS = 8;
/** Panjang hasil satu alat yang dikirim ke AI. */
const MAX_RESULT_CHARS = 12_000;

export const TOOLS: ToolDef[] = [
  {
    name: "cari_proyek",
    description: "Cari proyek yang boleh dilihat pengguna. Mengembalikan kode, judul, klien, status, deadline, dan brand. Pakai sebelum detail_proyek bila kode belum diketahui.",
    input_schema: {
      type: "object",
      properties: {
        cari: { type: "string", description: "Kata kunci di kode, judul, atau nama klien. Kosongkan untuk semua." },
        semua_status: { type: "boolean", description: "true = termasuk proyek selesai/batal/ditahan. Bawaan: hanya yang berjalan." },
      },
    },
  },
  {
    name: "detail_proyek",
    description: "Ringkasan satu proyek: divisi, jenis, status, klien, tanggal, scope, strategi konten, model 3D, dan tugas terbuka.",
    input_schema: { type: "object", properties: { kode: { type: "string", description: "Kode proyek, mis. NRT-2026-001." } }, required: ["kode"] },
  },
  {
    name: "daftar_tugas",
    description: "Tugas yang belum selesai. Dengan kode_proyek: semua tugas terbuka proyek itu. Tanpa kode_proyek: tugas dengan deadline sampai tanggal tertentu (yang terlambat ikut).",
    input_schema: {
      type: "object",
      properties: {
        kode_proyek: { type: "string" },
        hanya_saya: { type: "boolean", description: "true = hanya tugas yang PIC-nya pengguna." },
        sampai: { type: "string", description: "Tanggal YYYY-MM-DD. Bawaan: 14 hari dari hari ini." },
      },
    },
  },
  {
    name: "daftar_konten",
    description: "Konten satu proyek Studio Narta di satu bulan: id, tanggal, platform, pilar, status, ide. Pakai untuk mencari konten_id sebelum siapkan_draf paket_konten.",
    input_schema: {
      type: "object",
      properties: { kode_proyek: { type: "string", description: "Boleh kosong di chat proyek." }, bulan: { type: "string", description: "YYYY-MM." } },
      required: ["bulan"],
    },
  },
  {
    name: "insight_media_sosial",
    description:
      "Angka media sosial klien dari Instagram, TikTok, dan platform lain yang tersambung (Studio Narta): pengikut, tayangan, interaksi, konten terbit, dan konten terbaik. Dengan kode_proyek (atau di chat proyek): satu klien di satu bulan. Tanpa kode_proyek di chat umum: ringkasan semua akun 30 hari terakhir. Pakai untuk pertanyaan performa dan sebelum memberi saran ide konten.",
    input_schema: {
      type: "object",
      properties: { kode_proyek: { type: "string", description: "Boleh kosong di chat proyek." }, bulan: { type: "string", description: "YYYY-MM. Bawaan: bulan ini." } },
    },
  },
  {
    name: "siapkan_draf",
    description:
      "Siapkan kartu konfirmasi untuk membuat draf di proyek. Draf BELUM dibuat: pengguna harus menekan Jalankan di kartu. Setelah memanggil alat ini, beri tahu pengguna untuk mengecek kartunya; jangan bilang drafnya sudah jadi. Jenis:\n" +
      ACTION_KINDS.map((k) => `- ${k}: ${ACTIONS[k].label}. ${ACTIONS[k].note}`).join("\n"),
    input_schema: {
      type: "object",
      properties: {
        jenis: { type: "string", enum: ACTION_KINDS },
        kode_proyek: { type: "string", description: "Boleh kosong di chat proyek (dipakai proyek chat ini)." },
        brief: { type: "string" },
        arah: { type: "string" },
        bulan: { type: "string", description: "YYYY-MM." },
        jumlah: { type: "integer" },
        periode: { type: "string", description: "YYYY-MM." },
        konten_id: { type: "integer" },
        media: { type: "string", enum: ["gambar", "video"] },
        rasio: { type: "string" },
        prompt: { type: "string", description: "Untuk jenis media: deskripsi visual dalam bahasa Inggris." },
      },
      required: ["jenis"],
    },
  },
  {
    name: "usulkan_perubahan",
    description:
      "Usulkan perubahan data (tambah atau ubah). Data BELUM berubah: usulan tampil sebagai kartu dan baru dijalankan setelah admin divisi (atau super admin) menekan Setujui (kecuali buat_invoice oleh admin, lihat di bawah); to-do pribadi disetujui pemiliknya. Ikuti hasil alat: bila tertulis menunggu, beri tahu pengguna bahwa usulannya menunggu persetujuan dan jangan bilang datanya sudah berubah. Tidak ada jenis hapus. Untuk mengosongkan tanggal atau PIC, isi \"kosong\". Jenis:\n" +
      CHANGE_KINDS.map((k) => `- ${k}: ${CHANGES[k].label}. ${CHANGES[k].note}`).join("\n"),
    input_schema: {
      type: "object",
      properties: {
        jenis: { type: "string", enum: CHANGE_KINDS },
        kode_proyek: { type: "string", description: "Boleh kosong di chat proyek." },
        tugas_id: { type: "integer", description: "Id tugas dari daftar_tugas." },
        judul: { type: "string" },
        status: { type: "string", description: "Kode status, mis. todo, dikerjakan, review, selesai (tugas) atau draf, berjalan, selesai (proyek)." },
        deadline: { type: "string", description: "YYYY-MM-DD atau \"kosong\"." },
        mulai: { type: "string", description: "YYYY-MM-DD atau \"kosong\"." },
        pic: { type: "string", description: "Nama anggota tim, atau \"kosong\"." },
        scope: { type: "string" },
        lead_id: { type: "integer" }, konten_id: { type: "integer" }, pembelian_id: { type: "integer" },
        divisi: { type: "string", enum: ["NRT", "WPB"] },
        nama_klien: { type: "string" }, kontak: { type: "string" }, telepon: { type: "string" }, kota: { type: "string" },
        ringkasan: { type: "string" }, layanan: { type: "string" }, budget: { type: "string" }, deadline_klien: { type: "string" }, info_kurang: { type: "string" },
        tanggal: { type: "string", description: "YYYY-MM-DD." }, ide: { type: "string" }, caption: { type: "string" },
        barang: { type: "string" }, spesifikasi: { type: "string" }, satuan: { type: "string" }, jumlah: { type: "number" },
        harga: { type: "integer", description: "Rupiah bulat, hanya dari pengguna." }, vendor: { type: "string" }, butuh: { type: "string", description: "YYYY-MM-DD." },
        ditagih_ke: { type: "string" }, perihal: { type: "string" }, jatuh_tempo: { type: "string", description: "YYYY-MM-DD." },
        diskon: { type: "integer", description: "Rupiah bulat, hanya dari pengguna." }, pajak_persen: { type: "number", description: "Hanya dari pengguna." },
        sudah_dibayar: { type: "integer", description: "Rupiah bulat, hanya dari pengguna." }, catatan: { type: "string", description: "Tercetak di invoice." },
        baris: {
          type: "array",
          items: { type: "object", properties: { uraian: { type: "string" }, jumlah: { type: "number" }, satuan: { type: "string" }, harga: { type: "integer" } }, required: ["uraian", "jumlah", "harga"] },
        },
        jenis_kas: { type: "string", enum: ["keluar", "isi"] }, nominal: { type: "integer", description: "Rupiah bulat, hanya dari pengguna." }, keperluan: { type: "string" }, kategori: { type: "string" },
        alasan: { type: "string", description: "Kenapa perubahan ini diusulkan, singkat. Tampil untuk admin." },
      },
      required: ["jenis"],
    },
  },
  {
    name: "usulkan_memori",
    description:
      "Usulkan kartu Brand Memory baru atau perubahan kartu (kartu_id). Masuk menu Persetujuan sebagai draf, belum jadi pengetahuan resmi. Pakai hanya untuk fakta yang disampaikan atau disetujui pengguna, bukan asumsimu. Di chat umum isi `brand`; di chat proyek/brand dipakai brand chat itu.",
    input_schema: {
      type: "object",
      properties: {
        brand: { type: "string" },
        kategori: { type: "string", enum: Object.keys(BRAND_CATEGORIES) },
        judul: { type: "string" },
        isi: { type: "string" },
        kartu_id: { type: "integer", description: "Id kartu yang diubah; kosongkan untuk kartu baru." },
        alasan: { type: "string" },
      },
      required: ["kategori", "judul", "isi"],
    },
  },
  {
    name: "buat_pdf",
    description:
      "Buat dokumen PDF A4 berkop surat divisi dengan gaya yang sama seperti invoice: penawaran, surat, notulen, berita acara, brief, proposal singkat, laporan umum, dan sejenisnya (laporan bulanan klien: pdf_laporan). PDF langsung jadi dan tampil sebagai kartu Unduh di bawah jawabanmu; tidak ada data yang berubah dan tidak ada yang dikirim. Bukan untuk invoice atau bukti pembayaran (lihat pdf_invoice). Tulis isinya lengkap dan siap pakai, tanpa Markdown; jangan mengarang fakta, nama, nomor, atau syarat. Total dihitung aplikasi, jadi jangan menulis total di teks.",
    input_schema: {
      type: "object",
      properties: {
        judul: { type: "string", description: "Jenis dokumen, tercetak besar di kanan atas. Singkat, mis. Penawaran, Notulen, Berita Acara." },
        kode_proyek: { type: "string", description: "Boleh kosong di chat proyek." },
        divisi: { type: "string", enum: ["NRT", "WPB"], description: "Kop surat, bila tanpa proyek. Wajib untuk super admin di chat umum." },
        bahasa: { type: "string", enum: ["id", "en"], description: "Bahasa label dokumen, samakan dengan isinya. Bawaan id." },
        nomor: { type: "string", description: "Nomor dokumen, hanya bila diberikan pengguna." },
        tanggal: { type: "string", description: "YYYY-MM-DD. Bawaan hari ini." },
        kepada: { type: "string" },
        perihal: { type: "string" },
        isi: {
          type: "array",
          description: "Isi dokumen berurutan.",
          items: {
            type: "object",
            properties: {
              tipe: { type: "string", enum: ["judul", "paragraf", "daftar", "tabel"] },
              teks: { type: "string", description: "Untuk judul dan paragraf." },
              butir: { type: "array", items: { type: "string" }, description: "Untuk daftar." },
              bernomor: { type: "boolean", description: "Untuk daftar: true = 1, 2, 3." },
              kolom: { type: "array", items: { type: "string" }, description: "Untuk tabel, maksimal 6." },
              baris: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Untuk tabel: sel per baris, sejumlah kolom." },
            },
            required: ["tipe"],
          },
        },
        biaya: {
          type: "array",
          description: "Rincian biaya bergaya invoice. Jumlah dan harga hanya dari pengguna atau dikutip persis dari hasil alat baca.",
          items: { type: "object", properties: { uraian: { type: "string" }, jumlah: { type: "number" }, satuan: { type: "string" }, harga: { type: "integer", description: "Harga satuan, Rupiah bulat." } }, required: ["uraian", "jumlah", "harga"] },
        },
        diskon: { type: "integer", description: "Rupiah bulat, hanya dari pengguna." },
        pajak_persen: { type: "number", description: "Hanya dari pengguna." },
        catatan: { type: "string" },
        rekening: { type: "boolean", description: "true = cantumkan rekening divisi." },
        tanda_tangan: {
          type: "array",
          description: "Maksimal 3. Kosongkan untuk satu tanda tangan bawaan divisi; [] = tanpa tanda tangan (mis. notulen, brief).",
          items: { type: "object", properties: { sebagai: { type: "string", description: "Teks di atas tanda tangan, mis. Pihak Pertama." }, nama: { type: "string" } }, required: ["sebagai", "nama"] },
        },
      },
      required: ["judul"],
    },
  },
  {
    name: "pdf_invoice",
    description: "Tampilkan kartu Unduh PDF untuk invoice yang sudah ada di menu Invoice. Invoice baru: usulkan_perubahan jenis buat_invoice; bila langsung dibuat, PDF-nya sudah ikut dan alat ini tidak perlu dipanggil lagi.",
    input_schema: { type: "object", properties: { nomor: { type: "string", description: "Mis. WPB-INV-0025-2026, dari daftar_invoice." } }, required: ["nomor"] },
  },
  {
    name: "baca_pdf",
    description: "Daftar PDF di percakapan ini (tanpa id), atau isian lengkap satu PDF (dengan id). Pakai sebelum merevisi: ubah isiannya lalu panggil buat_pdf lagi; versi lama tetap ada.",
    input_schema: { type: "object", properties: { id: { type: "integer" } } },
  },
  {
    name: "buat_gambar",
    description:
      "Gambar 2D sesuai skala (tampak samping, potongan, denah, tata letak) untuk menjelaskan jawabanmu: ukuran, posisi, jarak, atau kemiringan. Tampil di bawah jawabanmu; di WhatsApp dikirim sebagai foto. Bukan gambar kerja, bukan ilustrasi atau foto. Kamu mengirim koordinat, aplikasi yang menggambar. Gambar bentuk aslinya: ramp, tangga, atau jalur yang berbelok atau berbentuk U digambar melipat seperti di tampak sumbernya (jalur belakang memakai garis putus), dengan panah arah naik dan denah sebagai tampak kedua. Jangan membentangkannya menjadi lurus. x ke kanan, y ke atas, semua angka dalam satuan yang sama dan ukuran sebenarnya. Gambar seperlunya, umumnya 5 sampai 25 elemen per tampak: bentuk utama dulu, lalu ukuran yang penting saja.",
    input_schema: {
      type: "object",
      properties: {
        judul: { type: "string" },
        tampak: {
          type: "array",
          description: "1 sampai 3 gambar, mis. Tampak samping lalu Denah.",
          items: {
            type: "object",
            properties: {
              nama: { type: "string" },
              satuan: { type: "string", enum: ["m", "cm", "mm"], description: "Satuan semua koordinat dan nilai. Bawaan m." },
              elemen: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    jenis: { type: "string", enum: ["garis", "bidang", "lingkaran", "ukuran", "kemiringan", "teks"], description: "bidang = poligon tertutup. ukuran = garis ukur dengan angka. kemiringan = derajat, rasio, dan persen dari dua titik, dihitung aplikasi; jangan menghitungnya sendiri." },
                    titik: { type: "array", items: { type: "array", items: { type: "number" } }, description: "garis (min. 2) dan bidang (min. 3): [[x,y], ...]." },
                    gaya: { type: "string", enum: ["tebal", "tipis", "putus"], description: "garis. putus = tersembunyi atau rencana." },
                    panah: { type: "boolean", description: "garis: true = kepala panah di titik terakhir, untuk arah naik atau alur." },
                    isian: { type: "string", enum: ["padat", "arsir", "kosong"], description: "bidang dan lingkaran. arsir = bagian yang terpotong." },
                    warna: { type: "string", enum: ["biasa", "redup", "usulan", "masalah"], description: "redup = konteks sekitar, usulan = yang kamu usulkan (hijau), masalah = yang tidak sesuai (merah)." },
                    label: { type: "string", description: "bidang dan lingkaran: nama singkat tanpa ukuran, mis. Bordes." },
                    pusat: { type: "array", items: { type: "number" } },
                    jari: { type: "number" },
                    dari: { type: "array", items: { type: "number" }, description: "ukuran dan kemiringan: [x,y]." },
                    ke: { type: "array", items: { type: "number" } },
                    arah: { type: "string", enum: ["datar", "tegak", "searah"], description: "ukuran: jarak mendatar, tinggi, atau panjang miring." },
                    sisi: { type: "string", enum: ["atas", "bawah", "kiri", "kanan", "dalam"], description: "ukuran: letak garis ukur di luar gambar. datar = atas/bawah, tegak = kiri/kanan, dalam = tepat di titiknya." },
                    nilai: { type: "number", description: "ukuran: angkanya. Harus sama dengan jarak dari-ke." },
                    di: { type: "array", items: { type: "number" }, description: "teks: [x,y]." },
                    teks: { type: "string", description: "teks: maksimal 80 huruf, sependek mungkin." },
                    asal: { type: "string", enum: ["data", "hitungan", "dugaan"], description: "Wajib untuk ukuran dan untuk teks berangka. data = tertulis di file atau data aplikasi, atau disebut pengguna. hitungan = kamu hitung dari data. dugaan = belum pasti, termasuk posisi yang tidak tertulis dan angka peraturan yang kamu ingat." },
                    sumber: { type: "string", description: "Singkat: letaknya (mis. Hal 25, Detail A) atau rumusnya (mis. 1,60 + 1,78)." },
                  },
                  required: ["jenis"],
                },
              },
            },
            required: ["nama", "elemen"],
          },
        },
        catatan: {
          type: "array",
          description: "Paling banyak 8 hal yang perlu dibaca bersama gambar, mis. angka yang bertentangan. Jangan mengulang jawabanmu.",
          items: { type: "object", properties: { teks: { type: "string" }, asal: { type: "string", enum: ["data", "hitungan", "dugaan"] }, sumber: { type: "string" } }, required: ["teks", "asal", "sumber"] },
        },
      },
      required: ["judul", "tampak"],
    },
  },
  {
    name: "baca_gambar",
    description: "Daftar gambar 2D di percakapan ini (tanpa id), atau isian lengkap satu gambar (dengan id). Pakai sebelum merevisi: ubah isiannya lalu panggil buat_gambar lagi; versi lama tetap ada.",
    input_schema: { type: "object", properties: { id: { type: "integer" } } },
  },
  {
    name: "cari_pengetahuan",
    description:
      "Cari kata kunci di semua pengetahuan yang boleh dilihat pengguna: judul dan scope proyek, strategi konten (brief, audiens, tone, batasan, pilar), catatan moodboard, lead, dan judul kartu Brand Memory resmi (isi kartu lewat baca_brand). Pakai untuk pertanyaan seperti \"pernah ada proyek kafe?\" atau \"tone brand mana yang playful?\".",
    input_schema: { type: "object", properties: { cari: { type: "string", description: "Kata kunci, minimal 2 huruf." } }, required: ["cari"] },
  },
  {
    name: "baca_brand",
    description:
      "Pengetahuan resmi (Brand Memory yang sudah disetujui) satu brand. Hanya di chat umum, satu brand per jawaban. Kosongkan nama untuk daftar brand. Di chat proyek/brand, pengetahuan brand-nya sudah ada di <brand>.",
    input_schema: { type: "object", properties: { nama: { type: "string", description: "Nama brand." } } },
  },
  {
    name: "daftar_lead",
    description: "Lead (calon klien): status, layanan, budget dan deadline menurut klien, ringkasan, info yang masih kurang, dan proyek hasilnya.",
    input_schema: {
      type: "object",
      properties: { cari: { type: "string", description: "Nama klien atau kata di ringkasan/layanan." }, status: { type: "string", enum: Object.keys(LEAD_STATUSES) } },
    },
  },
  {
    name: "daftar_invoice",
    description: "Invoice divisi pengguna: nomor, klien, status, total, sisa tagihan, jatuh tempo. Isi nomor (mis. WPB-INV-0025-2026) untuk rincian baris satu invoice.",
    input_schema: {
      type: "object",
      properties: {
        nomor: { type: "string" },
        status: { type: "string", enum: Object.keys(INVOICE_STATUSES) },
        cari: { type: "string", description: "Nama klien, perihal, atau judul proyek." },
      },
    },
  },
  {
    name: "petty_cash",
    description: "Petty cash satu bulan: catatan keluar/isi kas, saldo per divisi sampai akhir bulan, pengeluaran per kategori.",
    input_schema: { type: "object", properties: { bulan: { type: "string", description: "YYYY-MM. Bawaan: bulan ini." } } },
  },
  {
    name: "anggaran_proyek",
    description: "RAB dan daftar pembelian satu proyek WP Build, dengan angka yang diisi tim dan total hitungan aplikasi.",
    input_schema: { type: "object", properties: { kode_proyek: { type: "string", description: "Boleh kosong di chat proyek." } } },
  },
  {
    name: "daftar_berkas",
    description: "Nama berkas yang diunggah ke satu proyek (berkas proyek, moodboard, gambar kerja, panorama, lampiran konten) beserta id-nya. Isinya dibaca lewat baca_berkas.",
    input_schema: { type: "object", properties: { kode_proyek: { type: "string", description: "Boleh kosong di chat proyek." } } },
  },
  {
    name: "kalender",
    description: "Isi kalender satu bulan: deadline tugas, jadwal terbit konten, deadline proyek (dan to-do pribadi, hanya di chat umum).",
    input_schema: {
      type: "object",
      properties: {
        bulan: { type: "string", description: "YYYY-MM." },
        hanya_saya: { type: "boolean", description: "true = hanya tugas milik pengguna (dan to-do pribadinya di chat umum)." },
      },
      required: ["bulan"],
    },
  },
];

/** Label singkat yang ditampilkan ke pengguna selama alat berjalan. */
export const TOOL_LABELS: Record<string, string> = {
  cari_proyek: m("Mencari proyek", "Searching projects"),
  detail_proyek: m("Membaca detail proyek", "Reading project details"),
  daftar_tugas: m("Memeriksa tugas", "Checking tasks"),
  kalender: m("Memeriksa kalender", "Checking the calendar"),
  daftar_konten: m("Memeriksa konten", "Checking content"),
  insight_media_sosial: m("Membaca insight media sosial", "Reading social media insights"),
  siapkan_draf: m("Menyiapkan kartu draf", "Preparing a draft card"),
  usulkan_perubahan: m("Menyiapkan usulan perubahan", "Preparing a suggested change"),
  usulkan_memori: m("Menyiapkan usulan pengetahuan brand", "Preparing a brand knowledge suggestion"),
  buat_pdf: m("Membuat PDF", "Creating the PDF"),
  pdf_laporan: m("Menyiapkan laporan klien", "Preparing the client report"),
  pdf_invoice: m("Menyiapkan PDF invoice", "Preparing the invoice PDF"),
  baca_pdf: m("Membaca PDF", "Reading the PDF"),
  buat_gambar: m("Menggambar", "Drawing"),
  baca_gambar: m("Membaca gambar", "Reading the drawing"),
  cari_pengetahuan: m("Mencari di basis pengetahuan", "Searching the knowledge base"),
  baca_brand: m("Membaca Brand Memory", "Reading Brand Memory"),
  daftar_lead: m("Memeriksa prospek", "Checking leads"),
  daftar_invoice: m("Memeriksa invoice", "Checking invoices"),
  petty_cash: m("Memeriksa kas kecil", "Checking petty cash"),
  anggaran_proyek: m("Memeriksa anggaran", "Checking the budget"),
  daftar_berkas: m("Memeriksa file", "Checking files"),
  baca_berkas: m("Membaca file", "Reading the file"),
};

export type ToolResult = { text: string; error: boolean };

const str = (v: unknown, max = 100) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const scopeOf = (u: ToolUser) => (u.agency === "ALL" ? null : u.agency);
const status = (s: string) => PROJECT_STATUSES[s as keyof typeof PROJECT_STATUSES] ?? s;
const fail = (text: string): ToolResult => ({ text, error: true });
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function projectByCode(conn: DB, u: ToolUser, code: string): { id: number; code: string } | null {
  const ag = scopeOf(u);
  return (conn.prepare("SELECT id, code FROM projects WHERE code=? COLLATE NOCASE AND (? IS NULL OR agency=?)").get(code, ag, ag) as { id: number; code: string } | undefined) ?? null;
}

/**
 * Jalankan satu alat. `chatKind` = jenis chat tempat alat dipanggil (batas privasi to-do).
 * Proyek divisi lain dan proyek yang tidak ada dijawab sama ("tidak ditemukan").
 */
export function runTool(conn: DB, u: ToolUser, chat: ToolChat, name: string, input: unknown, today: string): ToolResult {
  const r = execTool(conn, u, chat, name, input, today);
  const text = pick(r.text, "id"); // AI selalu membaca data dalam bahasa Indonesia
  return { ...r, text: !r.error && text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n(dipotong)` : text };
}

/**
 * Invoice yang diminta admin divisinya (atau super admin): dibuat dan PDF-nya langsung dilampirkan, tanpa kartu
 * persetujuan. Semua atau tidak sama sekali: bila satu langkah gagal, tidak ada invoice atau usulan yang tersisa.
 * done = null: pengguna bukan admin divisi itu, jadi pemanggil membuat usulan biasa.
 */
function invoiceNow(conn: DB, u: ToolUser, chat: ToolChat, raw: Record<string, unknown>): { ok: true; done: string | null } | { ok: false; error: string } {
  if (u.role !== "admin") return { ok: true, done: null };
  const UNDO = new Error("batal");
  let error = "";
  try {
    return conn.transaction(() => {
      const stop = (e: string): never => { error = e; throw UNDO; };
      const c = createChange(conn, u, chat, "buat_invoice", raw);
      if (!c.ok) return stop(c.error);
      const row = getChange(conn, c.id)!;
      if (!mayDecide(u, row)) return stop("Pengguna tidak berwenang membuat invoice divisi ini.");
      const r = approveChange(conn, u, c.id);
      if (!r.ok) return stop(r.error);
      const inv = getInvoice(conn, Number(r.href.split("/").pop()))!;
      const pdf = attachInvoicePdf(conn, u, chat, inv.code);
      if (!pdf.ok) return stop(pdf.error);
      const bank = profileReady(getProfile(conn, row.agency!)) ? "" : " Rekening divisi ini belum diisi, jadi PDF belum memuat info pembayaran: beri tahu pengguna untuk mengisinya di /invoice/pengaturan.";
      return { ok: true as const, done: `Invoice ${pdf.title} sudah dibuat (status Draf di menu Invoice, belum dikirim ke klien).${bank}` };
    }).immediate();
  } catch (e) {
    if (e !== UNDO) throw e;
    return { ok: false, error };
  }
}

function execTool(conn: DB, u: ToolUser, chat: ToolChat, name: string, input: unknown, today: string): ToolResult {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const ag = scopeOf(u);
  const chatKind = chat.kind;
  // Proyek dari kode, atau proyek chat ini bila kode kosong.
  const target = (): { id: number; code: string } | null => {
    const code = str(i.kode_proyek, 40);
    if (code) return projectByCode(conn, u, code);
    if (!chat.projectId) return null;
    return (conn.prepare("SELECT id, code FROM projects WHERE id=? AND (? IS NULL OR agency=?)").get(chat.projectId, ag, ag) as { id: number; code: string } | undefined) ?? null;
  };
  const where = chat.whatsapp ? "dikirim sebagai file di chat WhatsApp ini, tepat setelah jawabanmu" : "tampil sebagai kartu di bawah jawabanmu";
  let text: string;
  switch (name) {
    case "cari_proyek": {
      const q = str(i.cari);
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const rows = conn
        .prepare(
          `SELECT p.code, p.title, p.status, p.due_date, c.name AS client, b.name AS brand
           FROM projects p JOIN clients c ON c.id=p.client_id LEFT JOIN brands b ON b.id=p.brand_id
           WHERE (? IS NULL OR p.agency=?) AND (? = 1 OR p.status NOT IN ('selesai','batal','ditahan'))
             AND (? = '' OR p.code LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')
           ORDER BY p.id DESC LIMIT 31`,
        )
        .all(ag, ag, i.semua_status === true ? 1 : 0, q, like, like, like) as { code: string; title: string; status: string; due_date: string | null; client: string; brand: string | null }[];
      if (!rows.length) return { text: q ? `Tidak ada proyek yang cocok dengan "${q}".` : "Belum ada proyek.", error: false };
      text = rows
        .slice(0, 30)
        .map((r) => `- ${r.code}: ${r.title} | klien ${r.client} | ${status(r.status)} | deadline ${r.due_date ?? "-"}${r.brand ? ` | brand ${r.brand}` : ""}`)
        .join("\n");
      if (rows.length > 30) text += "\n(lebih dari 30 hasil; persempit kata kunci)";
      break;
    }
    case "detail_proyek": {
      const p = projectByCode(conn, u, str(i.kode, 40));
      if (!p) return fail("Proyek tidak ditemukan atau tidak bisa diakses pengguna ini.");
      text = projectContext(conn, p.id) ?? "";
      break;
    }
    case "daftar_tugas": {
      const code = str(i.kode_proyek, 40);
      const mine = i.hanya_saya === true;
      if (code) {
        const p = projectByCode(conn, u, code);
        if (!p) return fail("Proyek tidak ditemukan atau tidak bisa diakses pengguna ini.");
        const rows = conn
          .prepare(
            `SELECT t.id, t.title, t.status, t.due_date, u.name AS pic FROM tasks t LEFT JOIN users u ON u.id=t.assignee_id
             WHERE t.project_id=? AND t.status!='selesai' AND (? = 0 OR t.assignee_id=?) ORDER BY t.due_date IS NULL, t.due_date, t.id LIMIT 60`,
          )
          .all(p.id, mine ? 1 : 0, u.id) as { id: number; title: string; status: string; due_date: string | null; pic: string | null }[];
        text = rows.length
          ? rows.map((t) => `- id ${t.id}: ${t.title} [${TASK_STATUSES[t.status as keyof typeof TASK_STATUSES] ?? t.status}] deadline ${t.due_date ?? "-"}${t.due_date && t.due_date < today ? " (terlambat)" : ""}, PIC ${t.pic ?? "-"}`).join("\n")
          : `Tidak ada tugas terbuka di ${p.code}${mine ? " untuk pengguna ini" : ""}.`;
      } else {
        const raw = str(i.sampai, 10);
        const until = DATE_RE.test(raw) ? raw : addDays(today, 14);
        const rows = upcomingTasks(conn, ag, until, mine ? u.id : null);
        text = rows.length
          ? rows.map((t) => `- id ${t.id}: ${t.due_date}${t.due_date < today ? " (terlambat)" : ""} ${t.code}: ${t.title}, PIC ${t.assignee ?? "-"}`).join("\n")
          : `Tidak ada tugas terbuka dengan deadline sampai ${until}.`;
        text = `Hari ini ${today}. Tugas terbuka sampai ${until}:\n${text}`;
      }
      break;
    }
    case "kalender": {
      const month = str(i.bulan, 7);
      if (!isMonth(month)) return fail("Format bulan harus YYYY-MM.");
      // Percakapan dari grup WhatsApp, juga saat dilanjutkan di web: riwayatnya terbawa ke jawaban di grup.
      const inGroup = conn.prepare("SELECT 1 FROM wa_group_chats WHERE chat_id=?").get(chat.chatId) !== undefined;
      const items = monthItems(conn, { id: u.id, scope: ag }, month, today, i.hanya_saya === true).filter((x) => (chatKind === "umum" && !inGroup) || x.kind !== "todo");
      const KIND = { task: "Tugas", content: "Konten", deadline: "Deadline proyek", todo: "To-do pribadi" } as const;
      text = items.length
        ? items.slice(0, 120).map((x) => `- ${x.date} ${KIND[x.kind]}: ${x.title} (${x.sub})${x.done ? " [selesai]" : x.late ? " [terlambat]" : ""}`).join("\n")
        : `Kalender ${month} kosong.`;
      break;
    }
    case "daftar_konten": {
      const p = target();
      if (!p) return fail("Proyek tidak ditemukan atau tidak bisa diakses pengguna ini. Isi kode_proyek.");
      const month = str(i.bulan, 7);
      if (!isMonth(month)) return fail("Format bulan harus YYYY-MM.");
      const rows = conn
        .prepare("SELECT id, publish_date, platform, pillar, status, idea FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? ORDER BY publish_date, id LIMIT 60")
        .all(p.id, month) as { id: number; publish_date: string; platform: string; pillar: string | null; status: string; idea: string }[];
      text = rows.length
        ? rows.map((c) => `- id ${c.id} | ${c.publish_date} | ${c.platform} | ${c.pillar ?? "-"} | ${c.status} | ${c.idea.length > 160 ? `${c.idea.slice(0, 160)}…` : c.idea}`).join("\n")
        : `Belum ada konten ${p.code} di ${month}.`;
      break;
    }
    case "insight_media_sosial":
      return readSocial(conn, u, chat, i);
    case "siapkan_draf": {
      if (chat.whatsapp && i.jenis === "media") return fail("Di WhatsApp, gambar dan video dibuat lewat alat buat_media.");
      const p = target();
      if (!p) return fail("Proyek tidak ditemukan atau tidak bisa diakses pengguna ini. Isi kode_proyek.");
      const r = createAction(conn, u, { chatId: chat.chatId, messageId: chat.messageId, projectId: p.id, kind: i.jenis, raw: i });
      if (!r.ok) return fail(r.error);
      text = `Kartu "${r.summary}" untuk ${r.code} sudah tampil di bawah jawabanmu. Draf baru dibuat setelah pengguna menekan Jalankan.`;
      break;
    }
    case "usulkan_perubahan": {
      if (i.jenis === "buat_invoice") {
        const now = invoiceNow(conn, u, chat, i);
        if (!now.ok) return fail(now.error);
        if (now.done) {
          text = `${now.done} PDF-nya ${where}. Jangan buat ulang untuk permintaan yang sama. Koreksi isinya di menu Invoice; PDF di web ikut berubah.`;
          break;
        }
      }
      // jenis_kas dipisah dari jenis (jenis = jenis usulan); petty cash memakai `jenis` keluar/isi.
      const r = createChange(conn, u, chat, i.jenis, i.jenis === "catat_petty_cash" ? { ...i, jenis: i.jenis_kas } : i);
      if (!r.ok) return fail(r.error);
      text = `Kartu usulan "${r.summary}" sudah tampil di bawah jawabanmu. Data baru berubah setelah ${r.approver} menekan Setujui.`;
      break;
    }
    case "usulkan_memori": {
      const r = proposeBrandCard(conn, u, chat, i);
      if (r.error) return r;
      text = r.text;
      break;
    }
    case "buat_pdf": {
      const r = createPdf(conn, u, chat, i, today);
      if (!r.ok) return fail(r.error);
      text = `PDF "${r.title}" (id ${r.id}) sudah jadi dan ${where}.`;
      break;
    }
    case "pdf_invoice": {
      const r = attachInvoicePdf(conn, u, chat, i.nomor);
      if (!r.ok) return fail(r.error);
      text = `PDF ${r.title} ${where}.`;
      break;
    }
    case "baca_pdf": {
      const r = readPdf(conn, chat, i.id);
      if (!r.ok) return fail(r.error);
      text = r.text;
      break;
    }
    case "buat_gambar": {
      const r = createSketch(conn, u, chat, i);
      if (!r.ok) return fail(r.error);
      text = `Gambar "${r.title}" (id ${r.id}) sudah jadi dan ${chat.whatsapp ? "dikirim sebagai foto di chat WhatsApp ini, tepat setelah jawabanmu" : "tampil di bawah jawabanmu"}.${r.computed}`;
      break;
    }
    case "baca_gambar": {
      const r = readSketch(conn, chat, i.id);
      if (!r.ok) return fail(r.error);
      text = r.text;
      break;
    }
    case "cari_pengetahuan":
    case "baca_brand":
    case "daftar_lead":
    case "daftar_invoice":
    case "petty_cash":
    case "anggaran_proyek":
    case "daftar_berkas": {
      const r =
        name === "cari_pengetahuan" ? searchKnowledge(conn, u, chat, i)
        : name === "baca_brand" ? readBrand(conn, u, chat, i)
        : name === "daftar_lead" ? readLeads(conn, u, i)
        : name === "daftar_invoice" ? readInvoices(conn, u, i)
        : name === "petty_cash" ? readPetty(conn, u, i, today)
        : name === "anggaran_proyek" ? readBudget(conn, u, chat, i)
        : readFiles(conn, u, chat, i);
      if (r.error) return r;
      text = r.text;
      break;
    }
    default:
      return fail(`Alat "${name}" tidak ada.`);
  }
  return { text, error: false };
}
