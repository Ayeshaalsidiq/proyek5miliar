import dotenv from "dotenv";
dotenv.config({ override: true });

import express from "express";
import fs from "fs";
import path from "path";
import { createServer as createViteServer } from "vite";
import { fileURLToPath } from "url";

// Panel kroombox menjalankan hasil build sebagai CommonJS (dist/server.cjs),
// dan di sana `import.meta.url` tidak ada — dulu baris ini membuat proses
// langsung crash ("The path argument must be of type string") sehingga deploy
// gagal dengan port yang tidak pernah terbuka. Pakai __dirname bawaan CJS bila
// tersedia, dan baru jatuh ke import.meta.url saat berjalan sebagai ESM.
const projectDir: string =
  typeof __dirname === "string" ? __dirname : path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3001;

  app.use(express.json());

  // API Routes
  // Kasir NGOLAB (smarttag) adalah sumber menu & katalog yang sebenarnya.
  // Nilai KASIR_DOMAIN di server hosting bisa tertinggal menunjuk localhost /
  // IP LAN laptop developer; host seperti itu tidak bisa dijangkau dari
  // container, dan dulu itulah penyebab aplikasi selalu jatuh ke data dummy.
  // Set KASIR_ALLOW_LOCAL=1 kalau memang sengaja memakai kasir di jaringan lokal.
  const PUBLIC_KASIR = "https://smarttag.ngolab.online";
  const rawKasir = (process.env.KASIR_DOMAIN || "").trim();
  const kasirIsLocalOnly = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/i.test(rawKasir);
  const KASIR_DOMAIN = (
    process.env.KASIR_ALLOW_LOCAL === "1" || (rawKasir && !kasirIsLocalOnly)
      ? rawKasir || PUBLIC_KASIR
      : PUBLIC_KASIR
  ).replace(/\/+$/, "");
  if (kasirIsLocalOnly && process.env.KASIR_ALLOW_LOCAL !== "1") {
    console.warn(`[CONFIG] KASIR_DOMAIN "${rawKasir}" hanya terjangkau dari jaringan lokal; memakai ${KASIR_DOMAIN}.`);
  }
  const API_KASIR_URL = `${KASIR_DOMAIN}/api/menu`;

  // ── Status toko (buka / tutup) ────────────────────────────────────────────
  // Sumber kebenaran ada di smarttag. Di sini status hanya diteruskan dan
  // di-cache beberapa detik supaya halaman pemesanan tidak membanjiri kasir.
  type StoreStatus = {
    is_open: boolean;
    message: string;
    auto_schedule: boolean;
    open_time: string;
    close_time: string;
    now?: string;
    reason?: string;
  };
  const STORE_STATUS_FALLBACK: StoreStatus = {
    is_open: true,
    message: "Restoran sedang tutup. Silakan pesan kembali saat jam operasional.",
    auto_schedule: false,
    open_time: "08:00",
    close_time: "22:00",
  };
  let storeStatusCache: { at: number; value: StoreStatus } = { at: 0, value: STORE_STATUS_FALLBACK };
  const STORE_STATUS_TTL_MS = 8000;

  const getStoreStatus = async (force = false): Promise<StoreStatus> => {
    if (!force && Date.now() - storeStatusCache.at < STORE_STATUS_TTL_MS) return storeStatusCache.value;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${KASIR_DOMAIN}/api/public/store-status`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: any = await res.json();
      const value: StoreStatus = {
        is_open: !!data.is_open,
        message: data.message || STORE_STATUS_FALLBACK.message,
        auto_schedule: !!data.auto_schedule,
        open_time: data.open_time || "08:00",
        close_time: data.close_time || "22:00",
        now: data.now,
        reason: data.reason,
      };
      storeStatusCache = { at: Date.now(), value };
      return value;
    } catch (err) {
      // Kasir tidak terjangkau: jangan mengunci pelanggan karena gangguan
      // jaringan — pakai status terakhir yang diketahui (default: buka).
      console.warn("[STORE-STATUS] gagal mengambil status toko:", (err as Error).message);
      return storeStatusCache.value;
    }
  };
  const APPS_SCRIPT_URL = process.env.VITE_APPS_SCRIPT_URL || "https://script.google.com/macros/s/AKfycbx7gVD2jM-XpZg5ZVkjSsp70RO0corDrUN9gM2SF-NkA2SMo0Iejt5wt8HF3Lw_WZqiYw/exec";
  // Outlet Air Gesture bersifat opsional: hanya dipanggil kalau alamatnya diset.
  const AIRGESTURE_DOMAIN = process.env.AIRGESTURE_DOMAIN || "";
  const AIRGESTURE_API_KEY = process.env.AIRGESTURE_API_KEY || "tangolab-secret-key-2026";

  const TANGOLAB_BASE_URL = "https://geasture.kolab.top";

  // State in-memory untuk demo/fallback offline
  const userPointsMap = new Map<string, number>();

  // Tangolab User API
  app.get("/api/tangolab/users/:user_id/recommendations", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/users/${req.params.user_id}/recommendations`, {
        method: "GET",
        headers: { "Content-Type": "application/json" }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab recommendations error (using fallback):", error);
      res.json({
        user: {
          id: req.params.user_id,
          coin_balance: userPointsMap.has(req.params.user_id) ? userPointsMap.get(req.params.user_id) : 0
        },
        recommendations: [
          {
            id: "1",
            name: "Bakso Mas Yanto Spesial",
            price: 25000,
            category: "Bakso & Mie",
            image_url: "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?q=80&w=400",
            description: "Bakso sapi asli ukuran jumbo dengan kuah kaldu sapi yang gurih, lengkap dengan mie dan sayur segar."
          },
          {
            id: "6",
            name: "Es Teller Mas Yanto",
            price: 15000,
            category: "Ice Cream",
            image_url: "https://images.unsplash.com/photo-1497034825429-c343d7c6a68f?q=80&w=400",
            description: "Es campur segar dengan kelapa muda, nangka, alpukat, dan susu kental manis."
          }
        ]
      });
    }
  });

  app.get("/api/tangolab/users/scan-tag/:tag_id", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/v1/users/scan-tag/${req.params.tag_id}`, {
        method: "GET",
        headers: { "Content-Type": "application/json" }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab scan-tag error (using fallback):", error);
      res.json({
        status: "success",
        user: {
          id: "U123",
          nama: "Reza",
          nim: "2024001",
          coin_balance: userPointsMap.has("U123") ? userPointsMap.get("U123") : 0,
          avatar_url: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&h=100&fit=crop",
          rfid_tag_id: req.params.tag_id
        }
      });
    }
  });

  app.post("/api/tangolab/users/login", async (req, res) => {
    const buildFallbackUser = (id: string) => ({
      status: "success",
      user: {
        id: id,
        nama: id,
        nim: id,
        coin_balance: userPointsMap.has(id) ? userPointsMap.get(id) : 0,
        avatar_url: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&h=100&fit=crop",
        rfid_tag_id: "TAG12345"
      }
    });

    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/users/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();

      // If backend returns a valid user, use it
      if (data && (data.status === 'success' || data.user)) {
        res.status(response.status).json(data);
      } else {
        // Backend responded but user not found — use fallback for dev/testing
        console.warn("[PROXY] Tangolab user not found, using dev fallback for:", req.body.id);
        res.json(buildFallbackUser(req.body.id || "user"));
      }
    } catch (error) {
      // Network error — also fallback
      console.warn("Tangolab login error (using fallback):", error);
      res.json(buildFallbackUser(req.body.id || "user"));
    }
  });

  // GET all users — digunakan untuk validasi login berbasis NIM / User ID
  app.get("/api/tangolab/users", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/users`, {
        method: "GET",
        headers: { "Content-Type": "application/json" }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab get-users error (using fallback):", error);
      // Fallback dummy users untuk dev/testing
      res.json([
        {
          id: "U123",
          nama: "NANDA",
          nim: "607012430009",
          coin_balance: 100,
          role: "Pelanggan"
        }
      ]);
    }
  });

  app.post("/api/tangolab/users/register", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/users/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab register error (using fallback):", error);
      res.json({
        status: "success",
        message: "User berhasil didaftarkan (Offline Mode)",
        user: {
          id: req.body.id || "U123",
          nama: req.body.nama || "User Baru",
          nim: req.body.nim || "2024000",
          coin_balance: 0,
          avatar_url: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&h=100&fit=crop"
        }
      });
    }
  });

  // Tangolab Point API
  app.post("/api/tangolab/users/:user_id/earn-coins", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/users/${req.params.user_id}/earn-coins`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab earn-coins error (using fallback):", error);
      const current = userPointsMap.get(req.params.user_id) || 0;
      const amount = Number(req.body.amount || 0);
      const nextBal = current + amount;
      userPointsMap.set(req.params.user_id, nextBal);
      res.json({
        message: "Koin berhasil ditambahkan (Offline Mode)",
        new_balance: nextBal,
        transaction: {
          id: `tx-${Math.floor(100000 + Math.random() * 900000)}`,
          amount: amount,
          type: "earn",
          description: req.body.description || "Earn coins",
          timestamp: new Date().toISOString()
        }
      });
    }
  });

  app.get("/api/tangolab/users/transactions", async (req, res) => {
    try {
      const { user_id } = req.query;
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/users/transactions?user_id=${user_id}`, {
        method: "GET",
        headers: { "Content-Type": "application/json" }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab transactions error (using fallback):", error);
      res.json({
        status: "success",
        transactions: [
          {
            id: "tx-1",
            amount: 50,
            type: "earn",
            description: "Registrasi Awal",
            timestamp: new Date(Date.now() - 86400000 * 2).toISOString()
          },
          {
            id: "tx-2",
            amount: 10,
            type: "earn",
            description: "Scan RFID",
            timestamp: new Date(Date.now() - 3600000).toISOString()
          }
        ]
      });
    }
  });

  // Tangolab Voucher / Promo API
  app.get("/api/tangolab/coin-promos", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/coin-promos`, {
        method: "GET",
        headers: { "Content-Type": "application/json" }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab coin-promos error (using fallback):", error);
      res.json([
        {
          id: "p1",
          name: "Voucher Diskon Rp 5.000",
          description: "Potongan langsung Rp 5.000 dengan koin",
          cost: 50,
          discount_price: 5000,
          expiry: "30 hari",
          color: "from-[#FF6B00] to-yellow-500",
          icon: "🎫"
        },
        {
          id: "p2",
          name: "Voucher Free Es Teh",
          description: "Gratis 1 Es Teh Manis",
          cost: 30,
          discount_price: 5000,
          expiry: "15 hari",
          color: "from-amber-400 to-orange-500",
          icon: "🥤"
        }
      ]);
    }
  });

  app.post("/api/tangolab/coin-promos/:promo_id/redeem", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/coin-promos/${req.params.promo_id}/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab redeem error (using fallback):", error);
      const current = userPointsMap.get(req.body.user_id) || 0;
      const nextBal = Math.max(0, current - 50); // simulate 50 coin cost
      userPointsMap.set(req.body.user_id, nextBal);
      res.json({
        status: "success",
        message: "Voucher berhasil ditukarkan (Offline Mode)",
        data: {
          voucher_code: `VCR-${Math.floor(10000 + Math.random() * 90000)}`,
          promo_id: req.params.promo_id || "p1",
          new_balance: nextBal
        }
      });
    }
  });

  app.post("/api/tangolab/coin-promos/claim-code", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/coin-promos/claim-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab claim-code error (using fallback):", error);
      res.json({
        status: "success",
        message: "Kode berhasil diklaim (Offline Mode)",
        data: {
          voucher_code: req.body.promo_code || "KODE-BARU",
        }
      });
    }
  });

  app.get("/api/tangolab/coin-promos/user-vouchers/:user_id", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/coin-promos/user-vouchers/${req.params.user_id}`, {
        method: "GET",
        headers: { "Content-Type": "application/json" }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab user-vouchers error (using fallback):", error);
      res.json([
        {
          id: "vcr-tangolab-1",
          name: "Voucher Diskon Tangolab Rp 5.000",
          description: "Potongan Rp 5.000 dari penukaran koin",
          cost: 50,
          discount_price: 5000,
          expiry: "30 hari",
          color: "from-indigo-500 to-purple-600",
          icon: "🎫",
          claimedAt: new Date().toLocaleString('id-ID'),
          voucher_code: "TANGO5K",
          used: false
        }
      ]);
    }
  });

  app.post("/api/tangolab/coin-promos/validate-voucher", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/coin-promos/validate-voucher`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab validate-voucher error (using fallback):", error);
      res.json({
        status: "valid",
        message: "Voucher valid (Offline Mode)",
        discount_amount: 5000,
        final_price: Math.max(0, req.body.total_price - 5000),
        discount: "Rp 5.000"
      });
    }
  });

  app.post("/api/tangolab/coin-promos/use-voucher", async (req, res) => {
    try {
      const response = await fetch(`${TANGOLAB_BASE_URL}/api/coin-promos/use-voucher`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn("Tangolab use-voucher error (using fallback):", error);
      res.json({
        status: "success",
        message: "Voucher berhasil digunakan (Offline Mode)"
      });
    }
  });

  app.post("/api/register", async (req, res) => {
    try {
      console.log("Registering user via Kasir MySQL...");
      const response = await fetch(`${KASIR_DOMAIN}/api/register`, {
        method: "POST",
        body: JSON.stringify(req.body),
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true"
        }
      });

      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.warn("Register Error (offline), falling back to dummy register:", error);
      res.json({
        success: true,
        message: "Registrasi berhasil (Offline Mode)",
        user: {
          id: req.body.id || `USR-${Math.floor(1000 + Math.random() * 9000)}`,
          name: req.body.name || "Reza",
          email: req.body.email || "reza@gmail.com",
          role: "customer"
        }
      });
    }
  });

  app.post("/api/login", async (req, res) => {
    try {
      console.log("Logging in user via Kasir MySQL...");
      const response = await fetch(`${KASIR_DOMAIN}/api/login`, {
        method: "POST",
        body: JSON.stringify(req.body),
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true"
        }
      });

      const data = await response.json();
      console.log("[PROXY] Login Response from Kasir:", data);
      res.json(data);
    } catch (error) {
      console.warn("Login Error (offline), falling back to dummy login:", error);
      const id = req.body.id || "U123";
      res.json({
        success: true,
        message: "Login berhasil (Offline Mode)",
        user: {
          id: id,
          name: id === "U123" ? "Reza" : "Dummy Offline",
          email: "user@example.com",
          role: "customer"
        }
      });
    }
  });

  app.get("/api/ratings", async (req, res) => {
    try {
      const response = await fetch(`${KASIR_DOMAIN}/api/ratings`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true"
        }
      });
      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.warn("Get Ratings Error (offline), returning empty list:", error);
      res.json([]);
    }
  });

  app.post("/api/ratings", async (req, res) => {
    try {
      const response = await fetch(`${KASIR_DOMAIN}/api/ratings`, {
        method: "POST",
        body: JSON.stringify(req.body),
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true"
        }
      });
      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.warn("Submit Rating Error (offline), bypassing:", error);
      res.json({ success: true, message: "Ulasan disimpan secara lokal (Offline)" });
    }
  });

  app.get("/api/promos", async (req, res) => {
    try {
      console.log("[PROXY] Fetching promos from Kasir MySQL...");
      const response = await fetch(`${KASIR_DOMAIN}/api/public/promos`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true"
        }
      });
      if (!response.ok) throw new Error(`Status ${response.status}`);
      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.warn("Get Promos Error:", error);
      res.status(502).json({ error: "Katalog promo kasir tidak dapat dihubungi" });
    }
  });

  app.get("/api/point-settings", async (req, res) => {
    try {
      console.log("[PROXY] Fetching point settings from Kasir MySQL...");
      const response = await fetch(`${KASIR_DOMAIN}/api/public/point-settings`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true"
        }
      });
      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.warn("Get Point Settings Error:", error);
      res.status(502).json({ error: "Aturan poin kasir tidak dapat dihubungi" });
    }
  });

  app.get("/api/point-rewards", async (req, res) => {
    try {
      console.log("[PROXY] Fetching point rewards from Kasir MySQL...");
      const response = await fetch(`${KASIR_DOMAIN}/api/public/point-rewards`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true",
          "Authorization": req.headers.authorization || ""
        }
      });
      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.warn("Get Point Rewards Error:", error);
      res.status(502).json({ error: "Katalog hadiah kasir tidak dapat dihubungi" });
    }
  });

  // Penukaran poin ke reward/voucher via KASIR API
  app.post("/api/point-rewards/:id/redeem", async (req, res) => {
    const { id } = req.params;
    try {
      console.log(`[PROXY] Redeeming point reward ID ${id} for user...`);
      const response = await fetch(`${KASIR_DOMAIN}/api/point-rewards/${id}/redeem`, {
        method: "POST",
        body: JSON.stringify(req.body),
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true",
          "Authorization": req.headers.authorization || ""
        }
      });
      const data = await response.json();
      console.log(`[PROXY] Redeem response:`, data);
      res.status(response.status).json(data);
    } catch (error) {
      console.warn(`[PROXY] Gagal redeem point reward ${id}:`, error);
      res.status(500).json({ success: false, message: "Gagal menukarkan poin. Coba lagi." });
    }
  });

  // Cek status redeem per reward dari KASIR API
  app.get("/api/point-rewards/:id/redeem-status", async (req, res) => {
    const { id } = req.params;
    try {
      const response = await fetch(`${KASIR_DOMAIN}/api/point-rewards/${id}/redeem-status`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true",
          "Authorization": req.headers.authorization || ""
        }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.warn(`[PROXY] Gagal cek redeem-status untuk reward ${id}:`, error);
      res.json({ redeemed: false });
    }
  });


  app.get("/api/users/:id/points", async (req, res) => {
    const { id } = req.params;
    try {
      console.log(`[PROXY] Fetching user points for ID ${id} from Kasir MySQL...`);
      const response = await fetch(`${KASIR_DOMAIN}/api/users/${id}/points`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true",
          "Authorization": req.headers.authorization || ""
        }
      });
      const data = await response.json();
      if (data && data.points !== undefined) {
        userPointsMap.set(id, data.points);
      }
      res.json(data);
    } catch (error) {
      console.warn(`[PROXY] Gagal mengambil poin untuk ${id}. Menggunakan fallback/memori dummy.`);
      if (!userPointsMap.has(id)) {
        userPointsMap.set(id, 0); // default fallback value
      }
      res.json({ success: true, points: userPointsMap.get(id) });
    }
  });

  app.post("/api/users/:id/points", async (req, res) => {
    const { id } = req.params;
    const { amount } = req.body;
    try {
      console.log(`[PROXY] Updating user points for ID ${id} via Kasir MySQL...`);
      const response = await fetch(`${KASIR_DOMAIN}/api/users/${id}/points`, {
        method: "POST",
        body: JSON.stringify(req.body),
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true",
          "Authorization": req.headers.authorization || ""
        }
      });
      const data = await response.json();
      if (data && data.points !== undefined) {
        userPointsMap.set(id, data.points);
      }
      res.json(data);
    } catch (error) {
      console.warn(`[PROXY] Gagal memperbarui poin untuk ${id}. Menggunakan update memori dummy.`);
      const current = userPointsMap.get(id) || 0;
      const nextPoints = current + Number(amount || 0);
      userPointsMap.set(id, nextPoints);
      res.json({ success: true, points: nextPoints });
    }
  });

  app.get("/api/users/:id/orders", async (req, res) => {
    const { id } = req.params;
    try {
      console.log(`[PROXY] Fetching order history for user ID ${id} from Kasir MySQL...`);
      const response = await fetch(`${KASIR_DOMAIN}/api/users/${id}/orders`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true",
          "Authorization": req.headers.authorization || ""
        }
      });
      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.error(`[PROXY] Gagal mengambil riwayat pesanan untuk ${id}:`, error);
      res.status(502).json({ error: "Riwayat pesanan tidak dapat diambil dari kasir" });
    }
  });

  app.get("/api/store-status", async (_req, res) => {
    const status = await getStoreStatus(true);
    res.set("Cache-Control", "no-store");
    res.json(status);
  });

  app.post("/api/orders", async (req, res) => {
    try {
      // Tolak lebih awal saat toko tutup: pesan jelas, tanpa menunggu kasir.
      const storeStatus = await getStoreStatus();
      if (!storeStatus.is_open) {
        return res.status(409).json({
          success: false,
          code: "STORE_CLOSED",
          error: storeStatus.message,
          message: storeStatus.message,
        });
      }

      console.log("Submitting order ke Kasir MySQL...");
      const response = await fetch(`${KASIR_DOMAIN}/api/orders`, {
        method: "POST",
        body: JSON.stringify(req.body),
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true", // Wajib ditambah agar tidak diblokir
          "x-order-source": "consumer" // Dipakai kasir untuk menolak saat toko tutup
        }
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      // Tidak ada lagi simulasi: pesanan yang tidak diterima kasir berarti tidak
      // ada, sehingga status di aplikasi pelanggan selalu mencerminkan KDS.
      console.error("[PROXY] Gagal kirim pesanan ke kasir:", error);
      res.status(502).json({
        success: false,
        error: "Kasir tidak dapat dihubungi. Pesanan belum tercatat, silakan coba lagi."
      });
    }
  });

  app.post("/api/orders/:id/payment-proof", async (req, res) => {
    const { id } = req.params;
    try {
      console.log(`[PROXY] Uploading payment proof for order ${id}...`);
      const response = await fetch(`${KASIR_DOMAIN}/api/orders/${id}/payment-proof`, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Bypass-Tunnel-Reminder": "true",
          "content-type": req.headers["content-type"] as string
        },
        body: req,
        duplex: 'half'
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.error("[PROXY] Gagal upload bukti bayar:", error);
      res.status(500).json({ success: false, message: "Internal proxy error" });
    }
  });

  app.get("/api/orders/:id", async (req, res) => {
    const { id } = req.params;

    try {
      console.log(`[PROXY] Checking status for order: ${id}`);
      const response = await fetch(`${KASIR_DOMAIN}/api/orders/${id}`, {
        method: "GET",
        headers: {
          "bypass-tunnel-reminder": "true",
          "Bypass-Tunnel-Reminder": "true",
          "Accept": "application/json"
        }
      });

      if (!response.ok) {
        return res.status(response.status).json({ success: false, message: "Gagal mengambil status pesanan" });
      }

      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.error("[PROXY] Gagal cek status pesanan:", error);
      res.status(502).json({ success: false, message: "Status pesanan tidak dapat diambil dari kasir" });
    }
  });

  app.post("/api/scan", async (req, res) => {
    try {
      console.log("Tracking scan via GAS...");
      await fetch(`${APPS_SCRIPT_URL}?action=scan`, {
        method: "POST",
        body: JSON.stringify(req.body),
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        redirect: "follow"
      });
      res.json({ success: true });
    } catch (error) {
      console.error("Scan Error:", error);
      res.status(500).json({ success: false });
    }
  });

  // Foto menu: kasir menyajikan file besar dengan latensi 2-10 detik per file,
  // sehingga 29 kartu tampil tanpa foto. Gambar diambil sekali, disimpan di
  // disk (.image-cache, tahan restart PM2) lalu disajikan dari domain ini
  // dengan cache 7 hari — permintaan berikutnya ~2 ms.
  const imageCacheDir = path.join(process.cwd(), ".image-cache");
  try {
    fs.mkdirSync(imageCacheDir, { recursive: true });
  } catch {
    /* direktori sudah ada */
  }

  const imageInFlight = new Map<string, Promise<{ buf: Buffer; type: string } | null>>();

  const imageFile = (pathOnly: string) => path.join(imageCacheDir, pathOnly.replace(/^\/uploads\//, ""));

  const loadImage = (pathOnly: string) => {
    const existing = imageInFlight.get(pathOnly);
    if (existing) return existing;

    const task = (async () => {
      try {
        const upstream = await fetch(`${KASIR_DOMAIN}${pathOnly}`);
        if (!upstream.ok) return null;
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length === 0 || buf.length > 5 * 1024 * 1024) return null;
        const type = upstream.headers.get("content-type") || "image/webp";
        try {
          await fs.promises.writeFile(imageFile(pathOnly), buf);
        } catch {
          /* gagal menulis cache: tetap layani dari memori */
        }
        return { buf, type };
      } catch {
        return null;
      } finally {
        imageInFlight.delete(pathOnly);
      }
    })();

    imageInFlight.set(pathOnly, task);
    return task;
  };

  app.get("/api/image", async (req, res) => {
    const raw = String(req.query.path || "");
    const pathOnly = raw.startsWith("/") ? raw : `/${raw}`;
    if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(pathOnly)) {
      return res.status(400).json({ error: "Path gambar tidak valid" });
    }

    const file = imageFile(pathOnly);
    if (fs.existsSync(file)) {
      res.set("Cache-Control", "public, max-age=604800, immutable");
      return res.sendFile(file);
    }

    const image = await loadImage(pathOnly);
    if (!image) return res.status(502).end();
    res.set("Cache-Control", "public, max-age=604800, immutable");
    res.type(image.type);
    res.send(image.buf);
  });

  // Hangatkan cache foto sekali saat server hidup, supaya pelanggan pertama
  // tidak menunggu kasir.
  const warmMenuImages = async () => {
    try {
      const upstream = await fetch(`${KASIR_DOMAIN}/api/menu`);
      if (!upstream.ok) return;
      const menus = await upstream.json();
      if (!Array.isArray(menus)) return;

      const paths = [
        ...new Set(
          menus
            .map((m: any) => (m?.image_url || m?.image || "").toString())
            .filter((p: string) => /^\/?uploads\//.test(p))
            .map((p: string) => (p.startsWith("/") ? p : `/${p}`))
        )
      ].filter((p: string) => !fs.existsSync(imageFile(p)));

      let cursor = 0;
      const worker = async () => {
        while (cursor < paths.length) {
          const p = paths[cursor++];
          await loadImage(p);
          await new Promise((r) => setTimeout(r, 100));
        }
      };
      await Promise.all(Array.from({ length: 3 }, worker));
      console.log(`[IMAGE] Cache foto siap: ${paths.length} berkas dihangatkan.`);
    } catch (error) {
      console.warn("[IMAGE] Gagal menghangatkan cache foto:", error);
    }
  };

  app.get("/api/menu", async (req, res) => {
    // Hindari loop rekursif jika server secara tidak sengaja memanggil dirinya sendiri
    if (req.headers["x-loop-prevent"] === "true") {
      console.warn("[PROXY] Loop terdeteksi dan dihentikan untuk request /api/menu");
      return res.json([]);
    }

    // Ambil menu dari NGOLAB Kasir dan AIR GESTURE secara paralel
    const fetchNgolab = async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const fetchUrl = `${API_KASIR_URL}?_t=${Date.now()}`;
        console.log(`[PROXY] Mengambil menu NGOLAB dari: ${fetchUrl}`);
        const response = await fetch(fetchUrl, {
          method: "GET",
          signal: controller.signal,
          headers: {
            "bypass-tunnel-reminder": "true",
            "Bypass-Tunnel-Reminder": "true",
            "Accept": "application/json",
            "User-Agent": "Mozilla/5.0",
            "X-Loop-Prevent": "true",
            "Cache-Control": "no-cache"
          }
        });
        clearTimeout(timeoutId);
        if (!response.ok) throw new Error(`Status ${response.status}`);
        const contentType = response.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) throw new Error("Bukan JSON");
        const data = await response.json();
        console.log(`=== NGOLAB: ${data.length} menu diterima ===`);
        return Array.isArray(data) ? data : [];
      } catch (error) {
        clearTimeout(timeoutId);
        console.warn(`[PROXY] Gagal ambil menu NGOLAB: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }
    };

    const fetchAirGesture = async () => {
      // Tanpa AIRGESTURE_DOMAIN, jangan buang 10 detik menunggu host yang tidak ada.
      if (!AIRGESTURE_DOMAIN) return [];
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      try {
        const url = `${AIRGESTURE_DOMAIN}/api/menu?outlet=coworking&_t=${Date.now()}`;
        console.log(`[PROXY] Mengambil menu AIR GESTURE dari: ${url}`);
        const response = await fetch(url, {
          method: "GET",
          signal: controller.signal,
          headers: {
            "Accept": "application/json",
            "x-api-key": AIRGESTURE_API_KEY,
            "X-Loop-Prevent": "true",
            "Cache-Control": "no-cache"
          }
        });
        clearTimeout(timeoutId);
        if (!response.ok) throw new Error(`Status ${response.status}`);
        const data = await response.json();
        const rawData = Array.isArray(data) ? data : [];
        // Saring hanya menu yang berstatus ditampilkan (displayed === 1)
        const activeData = rawData.filter((item: any) => item.displayed === 1 || item.displayed === true || item.displayed === undefined);

        // Beri prefix 'ag-' pada ID agar tidak tabrakan dengan NGOLAB
        const mapped = activeData.map((item: any) => ({
          id: `ag-${item.id}`,
          name: item.name,
          price: item.price,
          category: item.category || "Main Course",
          image_url: (() => {
            const rawImg = item.image || item.image_url || "";
            if (!rawImg) return "";
            if (rawImg.startsWith("http")) return rawImg;
            if (rawImg.startsWith("/")) return `${AIRGESTURE_DOMAIN}${rawImg}`;
            return `${AIRGESTURE_DOMAIN}/${rawImg}`;
          })(),
          status: item.inStock ? "Tersedia" : "Habis",
          stock: item.stock || 0,
          description: item.description || item.deskripsi || "",
          displayed: 1,
          isAirGesture: true
        }));
        console.log(`=== AIR GESTURE: ${mapped.length} menu diterima ===`);
        return mapped;
      } catch (error) {
        clearTimeout(timeoutId);
        console.warn(`[PROXY] Gagal ambil menu AIR GESTURE: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }
    };

    const [ngolabMenus, airGestureMenus] = await Promise.all([fetchNgolab(), fetchAirGesture()]);

    if (ngolabMenus.length === 0 && airGestureMenus.length === 0) {
      // Tidak ada data karangan: menu kosong lebih jujur daripada menu palsu,
      // dan UI sudah punya empty state + tombol coba lagi.
      console.warn("[PROXY] Tidak ada menu dari kasir; mengembalikan daftar kosong.");
      return res.json([]);
    }

    res.json([...ngolabMenus, ...airGestureMenus]);
  });


  // Vite middleware for development
  const isProduction = process.env.NODE_ENV === "production";
  console.log(`Server starting in ${isProduction ? "PRODUCTION" : "DEVELOPMENT"} mode`);

  if (!isProduction) {
    const { default: tailwindcss } = await import('@tailwindcss/vite');
    const { default: react } = await import('@vitejs/plugin-react');
    const vite = await createViteServer({
      configFile: false,
      plugins: [react(), tailwindcss()],
      define: {
        'process.env.GEMINI_API_KEY': JSON.stringify(process.env.GEMINI_API_KEY),
      },
      resolve: {
        alias: {
          '@': path.resolve(projectDir, '.'),
        },
      },
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true' ? { port: 24679 } : false
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    console.log(`Serving static files from: ${distPath}`);
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    void warmMenuImages();
  });
}

startServer();