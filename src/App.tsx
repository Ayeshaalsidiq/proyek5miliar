import React, { useState, useMemo, useEffect } from 'react';
import { ShoppingBag, Clock, LogIn, Bell, QrCode, X, Coins, Ticket, History, Gamepad2 } from 'lucide-react';
import { MenuItem, CartItem, Category, Order, PaymentMethod, Voucher, MyVoucher } from './types';
import Header from './components/Header';
import CategoryFilter from './components/CategoryFilter';
import MenuCard from './components/MenuCard';
import CartModal from './components/CartModal';
import PaymentModal from './components/PaymentModal';
import Receipt from './components/Receipt';
import WelcomeScreen from './components/WelcomeScreen';
import LoginView from './components/LoginView';
import RegisterView from './components/RegisterView';
import PointsModal from './components/PointsModal';
import OrderHistoryModal from './components/OrderHistoryModal';
import ProfileModal from './components/ProfileModal';
import GameScreen from './components/GameScreen';
import VoucherRedeemModal from './components/VoucherRedeemModal';
import BottomNavigation, { TabType } from './components/BottomNavigation';
import { motion, AnimatePresence } from 'motion/react';
import { submitScanTracking } from './services/orderService';
import { Html5Qrcode } from 'html5-qrcode';
import { getRecommendations, earnCoins } from './services/tangolabService';
import { getUserVouchers, validateVoucher, claimPromoCode, saveRedeemedVoucherToStorage } from './services/smartTagApi';
import { normalizeStatus, isFinishedStatus, isCancelledStatus } from './lib/orderStatus';


const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';

// Bunyi singkat saat pesanan selesai (tanpa file audio).
const playDing = () => {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const tone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur + 0.05);
    };
    tone(880, 0, 0.18);
    tone(1318, 0.18, 0.28);
  } catch {
    /* audio tidak tersedia */
  }
};

// Urutan kategori: makanan dulu, lalu minuman, lalu sisanya. Dipakai untuk
// urutan tab dan urutan kartu di dalam "Semua".
const categoryRank = (name: string) => {
  const c = (name || '').toLowerCase();
  if (/makan|nasi|mie|bakso|goreng|snack|camil|ayam|sate|roti|dessert|kue/.test(c)) return 0;
  if (/minum|drink|kopi|teh|jus|juice|es/.test(c)) return 1;
  return 2;
};

export default function App() {
  const [activeTab, setActiveTab] = useState<TabType>('dashboard');
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has('meja') || localStorage.getItem('maslahat_auth') === 'true';
  });
  const [isGuest, setIsGuest] = useState<boolean>(() => {
    const savedRole = localStorage.getItem('maslahat_role');
    if (savedRole === 'user') return false; // User login takes precedence over URL params

    const params = new URLSearchParams(window.location.search);
    if (params.get('role') === 'guest') return true;
    if (params.has('meja') && !params.has('role')) return false;
    return savedRole === 'guest';
  });
  const [authView, setAuthView] = useState<'welcome' | 'login' | 'register'>('welcome');
  const [showLoginPrompt, setShowLoginPrompt] = useState(false);
  const [showScanRequired, setShowScanRequired] = useState(false);
  const [tableNumber, setTableNumber] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const meja = params.get('meja');
    if (meja) return decodeURIComponent(meja);
    const savedTable = localStorage.getItem('maslahat_table');
    if (savedTable) return savedTable;
    return 'Belum Scan';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<Category>('Semua');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [selectedItemForNote, setSelectedItemForNote] = useState<MenuItem | null>(null);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  // Notifikasi pesanan selesai: tampil sebagai banner di aplikasi DAN sebagai
  // notifikasi browser (kalau diizinkan).
  const [finishedAlert, setFinishedAlert] = useState<{ id: string; table?: string } | null>(null);
  // Loading layar penuh selama pesanan dikirim (order + upload bukti bayar).
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  // Status toko dari kasir: kalau tutup, pemesanan diblokir dan diberi info.
  const [storeStatus, setStoreStatus] = useState<{ is_open: boolean; message: string }>({
    is_open: true,
    message: 'Restoran sedang tutup. Silakan pesan kembali saat jam operasional.',
  });
  const [isNewOrder, setIsNewOrder] = useState<boolean>(false);
  const [showStatus, setShowStatus] = useState(false);
  const [isRinging, setIsRinging] = useState(false);
  const [isPointsModalOpen, setIsPointsModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [orderType, setOrderType] = useState<'Dine In' | 'Takeaway' | 'Delivery FIT'>('Dine In');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [points, setPoints] = useState<number>(() => {
    const saved = localStorage.getItem('maslahat_points');
    return saved ? parseInt(saved) : 1000;
  });
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isGameOpen, setIsGameOpen] = useState(false);
  const [isRedeemOpen, setIsRedeemOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(() => {
    try {
      return JSON.parse(localStorage.getItem('maslahat_user') || 'null');
    } catch (e) {
      return null;
    }
  });
  const [myVouchers, setMyVouchers] = useState<MyVoucher[]>(() => {
    try {
      const saved = localStorage.getItem('maslahat_my_vouchers');
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter((v: any) => !v.used);
        return cleaned;
      }
      return [];
    } catch {
      return [];
    }
  });
  const [appliedVoucher, setAppliedVoucher] = useState<MyVoucher | null>(null);
  const [promos, setPromos] = useState<any[]>([]);
  const [recommendations, setRecommendations] = useState<any[]>([]);

  const [voucherCatalog, setVoucherCatalog] = useState<Voucher[]>([]);
  const [pointSettings, setPointSettings] = useState({ earningRate: 1000, minPurchase: 10000 });

  const [showScanner, setShowScanner] = useState(false);
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scannerError, setScannerError] = useState<string | null>(null);

  const [zoneName, setZoneName] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const zona = params.get('zona') || params.get('zone');
    if (zona) return decodeURIComponent(zona);
    const savedZone = localStorage.getItem('maslahat_zone');
    if (savedZone) return savedZone;
    return '';
  });

  // STATE BARU UNTUK MENU DARI DATABASE KASIR
  const [menuData, setMenuData] = useState<MenuItem[]>([]);
  const [isLoadingMenu, setIsLoadingMenu] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  // STATE RIWAYAT PESANAN
  const [orderHistory, setOrderHistory] = useState<Order[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('maslahat_order_history') || '[]');
    } catch (e) {
      return [];
    }
  });
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  const handleUpdateOrder = (updatedOrder: Order) => {
    setOrderHistory((prev) => {
      const next = prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o));
      localStorage.setItem('maslahat_order_history', JSON.stringify(next));
      return next;
    });
    if (completedOrder && completedOrder.id === updatedOrder.id) {
      setCompletedOrder(updatedOrder);
    }
  };

  useEffect(() => {
    // Fungsi untuk narik data LANGSUNG dari MySQL Kasir via Localtunnel
    const fetchMenu = async () => {
      setIsLoadingMenu(true);
      setMenuError(null);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000); // 20 detik di frontend

      try {
        const response = await fetch(`${API_BASE_URL}/api/menu?_t=${Date.now()}`, { 
          signal: controller.signal,
          headers: {
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache'
          }
        });
        clearTimeout(timeoutId);

        let result;
        const text = await response.text();
        try {
          result = JSON.parse(text);
        } catch (e) {
          console.warn("Respon bukan JSON:", text.substring(0, 50));
          throw new Error("Respon server tidak valid (Bukan JSON). Pastikan Localtunnel sudah aktif.");
        }

        if (!response.ok) {
          throw new Error(result.message || `Error ${response.status}`);
        }

        console.log("Data Berhasil di-load:", result);
        const rawItems = Array.isArray(result) ? result : (result.data || result.items || []);

        // Semua menu ditampilkan. Item yang dinonaktifkan admin tetap muncul
        // sebagai "Habis" dan diurutkan paling bawah (lihat filteredMenu).
        const activeItems = rawItems;

        if (activeItems.length === 0) {
          setMenuError("Data menu di database admin masih kosong.");
        }

        const mappedMenu = activeItems.map((item: any) => {
          // Kategori dipakai apa adanya dari kasir; tab filter dibangun dari data ini,
          // jadi tidak ada lagi pemetaan paksa ke daftar kategori lama yang bisa
          // membuat menu "hilang" dari tabnya.
          const category = (item.category || '').toString().trim() || 'Lainnya';

          return {
            id: String(item.id || Math.random()),
            name: item.name || 'Produk Tanpa Nama',
            price: Number(item.price || 0),
            category,
            image: (() => {
              const raw = (item.image_url || '').toString().trim();
              if (!raw) return '/placeholder-menu.svg';
              if (raw.startsWith('http')) return raw;
              // Disajikan lewat domain ini: server menyimpan salinan di disk
              // sehingga tidak perlu menunggu kasir yang lambat.
              return `/api/image?path=${encodeURIComponent('/' + raw.replace(/^\//, ''))}`;
            })(),
            // Nonaktif (displayed = 0) atau stok 0 => tampil "Habis", tidak bisa dipesan.
            inStock:
              item.displayed !== 0 && item.displayed !== false && item.displayed !== '0' &&
              item.status === 'Tersedia' && Number(item.stock) > 0,
            stock: Number(item.stock || 0),
            description: item.description || '',
            isPromo: !!(item.promo_price || item.promoPrice) && (Number(item.promo_price || item.promoPrice) < Number(item.price || 0)),
            discountPrice: (item.promo_price || item.promoPrice) && (Number(item.promo_price || item.promoPrice) < Number(item.price || 0)) ? Number(item.promo_price || item.promoPrice) : undefined
          };
        });

        setMenuData(mappedMenu);
      } catch (error) {
        clearTimeout(timeoutId);
        console.error("Gagal load menu:", error);
        if (error instanceof Error && error.name === 'AbortError') {
          setMenuError("Koneksi sangat lambat (Timeout 20 detik). Coba refresh?");
        } else {
          setMenuError(error instanceof Error ? error.message : "Gagal terhubung ke Kasir Admin.");
        }
      } finally {
        setIsLoadingMenu(false);
      }
    };

    const fetchPromos = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/promos`);
        if (response.ok) {
          const data = await response.json();
          setPromos(Array.isArray(data) ? data : []);
        }
      } catch (error) {
        console.error("Gagal load promos:", error);
      }
    };

    const fetchPointSettings = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/point-settings`);
        if (response.ok) {
          const data = await response.json();
          if (data && data.earningRate !== undefined) {
            setPointSettings({
              earningRate: Number(data.earningRate) || 1000,
              minPurchase: Number(data.minPurchase) || 10000
            });
          }
        }
      } catch (error) {
        console.error("Gagal load point settings:", error);
      }
    };

    const fetchPointRewards = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/point-rewards`);
        if (response.ok) {
          const data = await response.json();
          if (Array.isArray(data)) {
            const mapped = data.map((item: any) => {
              const points = Number(item.points);
              let discount = 'GRATIS';
              let icon = '🎁';
              let color = 'from-emerald-400 to-teal-500';

              const nameLower = (item.name || '').toLowerCase();
              if (nameLower.includes('voucher')) {
                const match = nameLower.match(/rp\s*([\d.]+)/i);
                discount = match ? `Rp ${match[1]}` : '💸';
                icon = '🎫';
                color = points >= 100 ? 'from-[#FF6B00] to-yellow-500' : 'from-orange-400 to-red-400';
              } else if (nameLower.includes('teh')) {
                icon = '🥤';
                color = 'from-amber-400 to-orange-500';
              } else if (nameLower.includes('bakso')) {
                icon = '🍲';
                color = 'from-red-400 to-rose-500';
              } else if (nameLower.includes('es') || nameLower.includes('ice')) {
                icon = '🍨';
                color = 'from-cyan-400 to-blue-500';
              }

              return {
                id: `reward-${item.id}`,
                title: item.name,
                description: item.description || `Tukarkan ${points} poin untuk mendapatkan ${item.name}`,
                cost: points,
                discount: discount,
                expiry: '30 Hari',
                color: color,
                icon: icon
              };
            });
            setVoucherCatalog(mapped);
          }
        }
      } catch (error) {
        console.error("Gagal load point rewards:", error);
      }
    };

    fetchPromos();
    fetchPointSettings();
    fetchPointRewards();
    fetchMenu();

    // Auto-refresh menu data when window regains focus
    const handleFocus = () => {
      fetchMenu();
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  // Status toko: dicek saat aplikasi dibuka dan tiap 30 detik, supaya saat
  // admin menutup toko layar pelanggan langsung berubah tanpa reload.
  useEffect(() => {
    let alive = true;
    const fetchStoreStatus = async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/store-status?_t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!alive) return;
        setStoreStatus({
          is_open: data.is_open !== false,
          message: data.message || 'Restoran sedang tutup. Silakan pesan kembali saat jam operasional.',
        });
      } catch {
        /* gagal cek status: biarkan status terakhir */
      }
    };
    fetchStoreStatus();
    const timer = setInterval(fetchStoreStatus, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  // Load Tangolab recommendations and user vouchers when logged in
  useEffect(() => {
    if (currentUser && currentUser.id) {
      getRecommendations(currentUser.id).then(data => {
        if (data) {
          if (data.user) {
            // Merge dengan local state, tapi JANGAN timpa token asli dari KASIR
            const updatedUser = { ...currentUser, ...data.user, token: currentUser.token };
            setCurrentUser(updatedUser);
            localStorage.setItem('maslahat_user', JSON.stringify(updatedUser));

          }
          if (Array.isArray(data.recommendations)) {
            setRecommendations(data.recommendations);
          }
        }
      });

      refreshVouchers(currentUser.id);
    } else {
      setRecommendations([]);
    }
  }, [currentUser?.id]);

  // Helper to refresh vouchers from backend
  const refreshVouchers = async (userId?: string) => {
    const uid = userId || currentUser?.id;
    if (!uid) return;
    const vouchers = await getUserVouchers(String(uid));
    if (Array.isArray(vouchers)) {
      const mapped = vouchers.map((v: any) => ({
        ...v,
        id: v.id || `vcr-${v.voucher_code || Math.random()}`,
        title: v.title || v.name || 'Voucher Diskon',
        description: v.description || 'Voucher potongan belanja',
        cost: Number(v.cost || 0),
        discount: v.discount || (v.discount_price ? `Rp ${Number(v.discount_price).toLocaleString('id-ID')}` : 'Diskon'),
        expiry: v.expiry || '30 hari',
        color: v.color || 'from-indigo-500 to-purple-600',
        icon: v.icon || '🎫',
        claimedAt: v.claimedAt || new Date().toLocaleString('id-ID'),
        code: v.voucher_code || v.code || '',
        used: v.used === 1 || v.used === true,
      }));
      setMyVouchers(mapped);
      localStorage.setItem('maslahat_my_vouchers', JSON.stringify(mapped));
    }
  };



  const handleAuth = (type: 'guest' | 'login' | 'table_scan', userData?: any) => {
    if (type === 'login' || type === 'table_scan') {
      setIsAuthenticated(true);
      setIsGuest(false);
      localStorage.setItem('maslahat_auth', 'true');
      localStorage.setItem('maslahat_role', type === 'table_scan' ? 'table' : 'user');
      localStorage.removeItem('maslahat_table');
      setTableNumber('Belum Scan');
      if (userData) {
        setCurrentUser(userData);
        localStorage.setItem('maslahat_user', JSON.stringify(userData));
        const initialPoints = userData.points ?? userData.coin_balance ?? 0;
        setPoints(initialPoints);
        localStorage.setItem('maslahat_points', initialPoints.toString());
      }
    } else {
      setIsAuthenticated(true);
      setIsGuest(true);
      setTableNumber('Mode Tamu');
      localStorage.setItem('maslahat_auth', 'true');
      localStorage.setItem('maslahat_role', 'guest');
      localStorage.removeItem('maslahat_table');
      setCurrentUser(null);
      localStorage.removeItem('maslahat_user');
      setPoints(0);
      localStorage.setItem('maslahat_points', '0');
    }
    setAuthView('welcome');
    setActiveTab('dashboard');
  };

  const handleClaimPoints = async (amount: number, source: string = 'Aktivitas Game/Simulasi') => {
    if (!isGuest && currentUser?.id) {
      try {
        const res = await earnCoins(currentUser.id, amount, source);
        if (res) {
          setPoints(res.new_balance);
          localStorage.setItem('maslahat_points', res.new_balance.toString());
          setCurrentUser((prev: any) => {
            if (prev && prev.id === currentUser.id) {
              const updated = { ...prev, points: res.new_balance };
              localStorage.setItem('maslahat_user', JSON.stringify(updated));
              return updated;
            }
            return prev;
          });
        } else {
          // Fallback
          const newPoints = points + amount;
          setPoints(newPoints);
          localStorage.setItem('maslahat_points', newPoints.toString());
        }
      } catch (err) {
        console.error("Gagal update poin di backend:", err);
        // Fallback
        const newPoints = points + amount;
        setPoints(newPoints);
        localStorage.setItem('maslahat_points', newPoints.toString());
      }
    } else {
      const newPoints = points + amount;
      setPoints(newPoints);
      localStorage.setItem('maslahat_points', newPoints.toString());
    }
  };

  // Sinkronisasi poin berkala saat user terdeteksi login
  useEffect(() => {
    if (currentUser && currentUser.id && !isGuest) {
      const syncPoints = async () => {
        try {
          const res = await fetch(`${API_BASE_URL}/api/users/${currentUser.id}/points`, {
            headers: { 'Authorization': `Bearer ${currentUser.token || ''}` }
          });
          if (res.ok) {
            const data = await res.json();
            if (data && data.points !== undefined) {
              setPoints(data.points);
              localStorage.setItem('maslahat_points', data.points.toString());
              
              setCurrentUser((prev: any) => {
                if (prev && prev.id === currentUser.id) {
                  const updated = { ...prev, points: data.points };
                  localStorage.setItem('maslahat_user', JSON.stringify(updated));
                  return updated;
                }
                return prev;
              });
            }
          }
        } catch (error) {
          console.error("Gagal sinkronisasi poin di awal:", error);
        }
      };
      syncPoints();
    }
  }, [currentUser?.id, isGuest]);

  // Notifikasi pesanan selesai: banner di aplikasi + notifikasi browser.
  const notifyOrderFinished = (order: any) => {
    const id = String(order?.id || '');
    if (!id) return;
    setFinishedAlert({ id, table: order?.tableNumber || order?.table || '' });
    playDing();

    if (!('Notification' in window)) return;
    const body = `Pesanan #${id} sudah selesai dan siap disajikan.`;
    const show = () => {
      try {
        new Notification('Pesanan selesai', {
          body,
          icon: '/logo-ngolab.png',
          badge: '/logo-ngolab.png',
          tag: `order-${id}`
        });
      } catch {
        /* sebagian browser menolak konstruksi Notification */
      }
    };
    if (Notification.permission === 'granted') show();
    else if (Notification.permission === 'default') {
      Notification.requestPermission().then((p) => { if (p === 'granted') show(); }).catch(() => {});
    }
  };

  // Riwayat pesanan dipantau terus (polling 10 detik) supaya status & progress
  // bar mengikuti tombol yang ditekan di KDS. Status terakhir disimpan di
  // localStorage, jadi kalau pesanan selesai saat aplikasi ditutup/di-refresh,
  // notifikasinya tetap muncul begitu aplikasi dibuka lagi.
  useEffect(() => {
    if (!(currentUser && currentUser.id) || isGuest) {
      if (isGuest) {
        const saved = localStorage.getItem('maslahat_order_history');
        setOrderHistory(saved ? JSON.parse(saved) : []);
      } else {
        setOrderHistory([]);
      }
      return;
    }

    let stopped = false;
    const STATUS_KEY = 'maslahat_order_status';

    const syncOrders = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/users/${currentUser.id}/orders`, {
          headers: { 'Authorization': `Bearer ${currentUser.token || ''}` }
        });
        if (!response.ok || stopped) return;
        const data = await response.json();
        if (!Array.isArray(data) || stopped) return;

        let known: Record<string, string> = {};
        try {
          known = JSON.parse(localStorage.getItem(STATUS_KEY) || '{}');
        } catch {
          known = {};
        }

        const nextKnown: Record<string, string> = {};
        data.forEach((order: any) => {
          const id = String(order.id);
          const status = String(normalizeStatus(order.status));
          nextKnown[id] = status;
          const before = known[id];
          if (isFinishedStatus(status) && before && before !== 'Selesai') {
            notifyOrderFinished(order);
          }
        });

        localStorage.setItem(STATUS_KEY, JSON.stringify(nextKnown));
        setOrderHistory(data);
        localStorage.setItem('maslahat_order_history', JSON.stringify(data));
      } catch (error) {
        console.error('Gagal sinkronisasi riwayat pesanan:', error);
      }
    };

    syncOrders(); // saat dibuka/di-refresh: kejar perubahan yang terjadi selagi tertutup
    const timer = setInterval(syncOrders, 10000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [currentUser?.id, isGuest]);

  // Status per pesanan lewat /api/orders/:id. Ini yang membuat notifikasi
  // bekerja untuk pesanan hasil scan QR smarttag: pesanan seperti itu sering
  // dibuat sebagai tamu (tanpa akun), sehingga daftar per-user tidak memuatnya.
  useEffect(() => {
    const STATUS_KEY = 'maslahat_order_status';
    const NOTIFIED_KEY = 'maslahat_order_notified';
    let stopped = false;

    const readJson = (key: string, fallback: any) => {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    };

    const checkActiveOrders = async () => {
      const history: any[] = readJson('maslahat_order_history', []);
      const active = (Array.isArray(history) ? history : [])
        .filter((o) => o?.id && !isFinishedStatus(o.status) && !isCancelledStatus(o.status))
        .slice(0, 8);
      if (!active.length) return;

      const known: Record<string, string> = readJson(STATUS_KEY, {});
      const notified: string[] = readJson(NOTIFIED_KEY, []);

      for (const order of active) {
        if (stopped) return;
        try {
          const res = await fetch(`${API_BASE_URL}/api/orders/${order.id}`);
          if (!res.ok) continue;
          const data = await res.json();
          const status = String(normalizeStatus(data?.status || data?.order_status));
          known[String(order.id)] = status;

          if (isFinishedStatus(status) && !notified.includes(String(order.id))) {
            notified.push(String(order.id));
            notifyOrderFinished(order);
            setOrderHistory((prev: Order[]) => {
              const next = prev.map((o: Order) => (o.id === order.id ? { ...o, status: status as any } : o));
              localStorage.setItem('maslahat_order_history', JSON.stringify(next));
              return next;
            });
          }
        } catch {
          /* coba lagi di putaran berikutnya */
        }
      }

      localStorage.setItem(STATUS_KEY, JSON.stringify(known));
      localStorage.setItem(NOTIFIED_KEY, JSON.stringify(notified));
    };

    checkActiveOrders();
    const timer = setInterval(checkActiveOrders, 8000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const meja = params.get('meja');
    const role = params.get('role');
    const zona = params.get('zona') || params.get('zone');
    if (meja) {
      setTableNumber(meja);
      submitScanTracking(meja);
      localStorage.setItem('maslahat_table', meja);

      const parsedZone = zona ? decodeURIComponent(zona) : '';
      if (parsedZone) {
        setZoneName(parsedZone);
        localStorage.setItem('maslahat_zone', parsedZone);
      } else {
        // Fallback: ambil data zone dari database smart_tags
        fetch(`${API_BASE_URL}/api/smart-tags`)
          .then(res => res.json())
          .then(data => {
            if (Array.isArray(data)) {
              const matched = data.find((t: any) => t.number === meja);
              if (matched && matched.zone) {
                setZoneName(matched.zone);
                localStorage.setItem('maslahat_zone', matched.zone);
              } else {
                setZoneName('');
                localStorage.removeItem('maslahat_zone');
              }
            }
          })
          .catch(err => {
            console.warn("Gagal mengambil fallback zone:", err);
            setZoneName('');
            localStorage.removeItem('maslahat_zone');
          });
      }

      if (role === 'guest') {
        const savedRole = localStorage.getItem('maslahat_role');
        if (savedRole !== 'user') {
          setIsGuest(true);
          setIsAuthenticated(true);
          localStorage.setItem('maslahat_auth', 'true');
          localStorage.setItem('maslahat_role', 'guest');
        }
      } else {
        handleAuth('table_scan');
      }
    } else {
      const savedRole = localStorage.getItem('maslahat_role');
      if (savedRole === 'guest') {
        setIsGuest(true);
        const savedTable = localStorage.getItem('maslahat_table');
        setTableNumber(savedTable || 'Mode Tamu');
        setZoneName(localStorage.getItem('maslahat_zone') || '');
      } else {
        const savedTable = localStorage.getItem('maslahat_table');
        setTableNumber(savedTable || 'Belum Scan');
        setZoneName(localStorage.getItem('maslahat_zone') || '');
      }
    }
  }, []);

  useEffect(() => {
    let html5QrCode: Html5Qrcode | null = null;

    if (showScanner) {
      html5QrCode = new Html5Qrcode("qr-reader");

      const startScanner = async () => {
        try {
          await html5QrCode?.start(
            { facingMode: "environment" },
            {
              fps: 10,
              qrbox: { width: 250, height: 250 },
            },
            (decodedText: string) => {
              setScanResult(decodedText);

              // Handle result
              if (decodedText.includes('meja=')) {
                const url = new URL(decodedText.startsWith('http') ? decodedText : `http://dummy.com/${decodedText}`);
                const meja = url.searchParams.get('meja');
                const zona = url.searchParams.get('zona') || url.searchParams.get('zone');
                if (meja) {
                  const zoneQuery = zona ? `&zona=${encodeURIComponent(zona)}` : '';
                  window.location.href = `/?meja=${meja}&role=guest${zoneQuery}`;
                  return;
                }
              } else if (/^\d+$/.test(decodedText.trim())) {
                // If it is just a number, let's treat it as the table number
                window.location.href = `/?meja=${decodedText.trim()}&role=guest`;
                return;
              }

              // If not a table URL/number, stop after a delay
              setTimeout(() => {
                setShowScanner(false);
              }, 3000);
            },
            (errorMessage: string) => {
              // silence typical errors like "no QR code found"
            }
          );
        } catch (err) {
          console.error("Gagal start scanner:", err);
          setScannerError("Gagal mengakses kamera. Pastikan izin kamera diberikan dan web diakses via HTTPS.");
        }
      };

      startScanner();
    }

    return () => {
      if (html5QrCode && html5QrCode.isScanning) {
        html5QrCode.stop().catch(err => console.error("Gagal stop scanner:", err));
      }
    };
  }, [showScanner]);

  const filteredMenu = useMemo(() => {
    return menuData
      .filter((item: MenuItem) => {
        const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesCategory = activeCategory === 'Semua' || item.category === activeCategory;
        return matchesSearch && matchesCategory;
      })
      .sort((a: MenuItem, b: MenuItem) => {
        // 1) semua yang tersedia dulu, item habis/nonaktif paling bawah,
        // 2) di dalam masing-masing kelompok makanan didahulukan, 3) nama
        const byStock = Number(b.inStock) - Number(a.inStock);
        if (byStock !== 0) return byStock;
        const byCategory = categoryRank(a.category) - categoryRank(b.category);
        if (byCategory !== 0) return byCategory;
        return a.name.localeCompare(b.name, 'id');
      });
  }, [searchQuery, activeCategory, menuData]);

  // Tab kategori dibangun dari menu yang benar-benar ada di kasir.
  const menuCategories = useMemo(() => {
    const seen: string[] = [];
    menuData.forEach((item: MenuItem) => {
      const name = (item.category || '').trim();
      if (name && !seen.includes(name)) seen.push(name);
    });
    return seen.sort((a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b, 'id'));
  }, [menuData]);

  // Kalau kategori yang sedang aktif hilang dari data (mis. menu berubah),
  // kembalikan ke "Semua" supaya grid tidak tampil kosong tanpa sebab.
  useEffect(() => {
    if (activeCategory !== 'Semua' && menuCategories.length > 0 && !menuCategories.includes(activeCategory)) {
      setActiveCategory('Semua');
    }
  }, [menuCategories, activeCategory]);

  const recommendedMenuItems = useMemo(() => {
    if (!recommendations || !recommendations.length) return [];
    return menuData.filter(item => 
      recommendations.some((rec: any) => 
        String(rec?.id || '') === String(item.id) || 
        (rec?.name && rec.name.toLowerCase() === item.name.toLowerCase())
      )
    );
  }, [recommendations, menuData]);


  // Wajib scan barcode/QR meja sebelum memesan
  const hasScannedTable = !!tableNumber && tableNumber !== 'Belum Scan' && tableNumber !== 'Mode Tamu';

  const requireTableScan = () => {
    if (hasScannedTable) return true;
    setShowScanRequired(true);
    return false;
  };

  const addToCartWithNote = (item: MenuItem, note: string) => {
    if (!requireTableScan()) return;
    if (!storeStatus.is_open) {
      alert(storeStatus.message);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((c) => c.id === item.id && c.note === note);
      if (existing) {
        return prev.map((c) =>
          c.id === item.id && c.note === note ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [...prev, { ...item, quantity: 1, note }];
    });
    setSelectedItemForNote(null);
  };

  const updateQuantity = (id: string, note: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.id === id && item.note === note ? { ...item, quantity: item.quantity + delta } : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleReorder = (order: Order) => {
    if (!requireTableScan()) return;
    setCart((prev) => {
      let newCart = [...prev];
      order.items.forEach((orderItem) => {
        const existingIndex = newCart.findIndex(
          (c) => c.id === orderItem.id && (c.note || '') === (orderItem.note || '')
        );
        if (existingIndex > -1) {
          newCart[existingIndex] = {
            ...newCart[existingIndex],
            quantity: newCart[existingIndex].quantity + orderItem.quantity
          };
        } else {
          newCart.push({
            ...orderItem,
            note: orderItem.note || ''
          });
        }
      });
      return newCart;
    });
    setIsCartOpen(true);
  };

  const cartTotal = cart.reduce((sum, item) => sum + (item.discountPrice || item.price) * item.quantity, 0);

  const handleCheckout = () => {
    if (!requireTableScan()) return;
    if (!storeStatus.is_open) {
      alert(storeStatus.message);
      return;
    }
    setIsCartOpen(false);
    setIsPaymentOpen(true);
  };

  const handlePlayGame = () => {
    setIsCartOpen(false);
    setActiveTab('game');
  };

  const handleGameComplete = async (pointsEarned: number) => {
    if (!isGuest && currentUser && currentUser.id) {
      try {
        const res = await earnCoins(currentUser.id, pointsEarned, 'Menang Spin Wheel');
        if (res) {
          setPoints(res.new_balance);
          localStorage.setItem('maslahat_points', res.new_balance.toString());
          alert(`Selamat! Anda mendapatkan ${pointsEarned} koin dari permainan!`);
        } else {
          // Fallback if API fails
          const newPoints = points + pointsEarned;
          setPoints(newPoints);
          localStorage.setItem('maslahat_points', newPoints.toString());
          alert(`Selamat! Anda mendapatkan ${pointsEarned} koin dari permainan!`);
        }
      } catch (err) {
        console.error('Failed to award coins:', err);
        // Fallback
        const newPoints = points + pointsEarned;
        setPoints(newPoints);
        localStorage.setItem('maslahat_points', newPoints.toString());
        alert(`Selamat! Anda mendapatkan ${pointsEarned} koin dari permainan!`);
      }
    } else {
      alert(`Anda mendapatkan ${pointsEarned} koin! Silakan login untuk menyimpan koin Anda di lain waktu.`);
    }
  };


  const handleConfirmPayment = async (method: PaymentMethod, customerName: string, orderNote = '', paymentProof: File | null = null) => {
    if (!requireTableScan()) return;
    if (!storeStatus.is_open) {
      alert(storeStatus.message);
      return;
    }
    // Tampilkan layar loading SEBELUM permintaan apa pun, supaya tidak ada
    // jeda tanpa umpan balik antara tombol ditekan dan halaman konfirmasi.
    setIsSubmittingOrder(true);

    // Minta izin notifikasi DI SINI, masih di dalam gestur klik: kalau dipanggil
    // setelah await, Chrome menganggapnya bukan gestur pengguna dan menolak.
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    const finalCustomerName = customerName || (isGuest ? "Guest" : (currentUser?.nama || currentUser?.name || "Pelanggan App"));

    // HITUNG DISKON VOUCHER
    let discountAmount = 0;
    if (!isGuest && appliedVoucher && appliedVoucher.discount !== 'GRATIS') {
      if (appliedVoucher.discount.includes('%')) {
        const pct = parseInt(appliedVoucher.discount.replace(/[^0-9]/g, ''), 10) || 0;
        discountAmount = Math.round((cartTotal * pct) / 100);
      } else {
        discountAmount = parseInt(appliedVoucher.discount.replace(/[^0-9]/g, ''), 10) || 0;
      }
    }
    const finalTotal = Math.max(0, cartTotal - discountAmount);

    const pointsEarned = isGuest 
      ? 0 
      : (finalTotal >= pointSettings.minPurchase ? Math.floor(finalTotal / pointSettings.earningRate) : 0);

    const newOrder: Order = {
      id: `ORD-${Math.floor(1000 + Math.random() * 9000)}`,
      items: [...cart],
      total: finalTotal,
      tableNumber,
      paymentMethod: method,
      timestamp: new Date().toLocaleString('id-ID'),
      status: 'PENDING',
      customerName: finalCustomerName,
      note: orderNote,
      pointsEarned: pointsEarned,
    };

    // FORMAT DATA KERANJANG AGAR SESUAI DENGAN PERMINTAAN MYSQL ADMIN
    const orderDataKasir = {
      id: newOrder.id,
      table: (() => {
        const base = /^\d+$/.test(tableNumber) ? `Meja ${tableNumber}` : tableNumber;
        return zoneName && zoneName !== 'Area Meja' ? `${base} (${zoneName})` : base;
      })(),
      customer: finalCustomerName,
      type: orderType,
      deliveryAddress: orderType === 'Delivery FIT' ? deliveryAddress : undefined,
      paymentMethod: method,
      amountPaid: finalTotal,
      change: 0,
      total: finalTotal,
      promoCode: appliedVoucher ? appliedVoucher.code : null, // Backend lama membutuhkan ini
      userId: isGuest ? null : (currentUser?.id || null),
      notes: orderNote, // CATATAN PESANAN GLOBAL
      items: cart.map(item => ({
        id: item.id, // ID Asli dari MySQL
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        note: item.note || ""
      }))
    };

    try {
      // Tembak Data Pesanan LANGSUNG ke Sistem Admin via Localtunnel
      const orderRes = await fetch(`${API_BASE_URL}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(orderDataKasir)
      });
      
      if (!orderRes.ok) {
        const errorData = await orderRes.json().catch(() => ({}));
        throw new Error(errorData.error || errorData.message || "Gagal mengirim pesanan");
      }

      // Jika ada payment proof (bukti bayar), upload secara terpisah
      if (paymentProof) {
        const formData = new FormData();
        formData.append('paymentProof', paymentProof);

        const uploadRes = await fetch(`${API_BASE_URL}/api/orders/${newOrder.id}/payment-proof`, {
          method: 'POST',
          body: formData,
        });

        if (uploadRes.ok) {
          newOrder.status = "Menunggu Validasi"; // Update status setelah sukses upload
        } else {
          console.warn("Gagal mengupload bukti pembayaran");
        }
      }

      if (!isGuest && currentUser?.id) {
        // Fetch updated points from backend
        try {
          const ptsRes = await fetch(`${API_BASE_URL}/api/users/${currentUser.id}/points`, {
            headers: { 'Authorization': `Bearer ${currentUser.token || ''}` }
          });
          if (ptsRes.ok) {
            const ptsData = await ptsRes.json();
            if (ptsData && ptsData.points !== undefined) {
              setPoints(ptsData.points);
              localStorage.setItem('maslahat_points', ptsData.points.toString());
              // Update user points in currentUser too
              setCurrentUser((prev: any) => {
                if (prev && prev.id === currentUser.id) {
                  const updated = { ...prev, points: ptsData.points };
                  localStorage.setItem('maslahat_user', JSON.stringify(updated));
                  return updated;
                }
                return prev;
              });
            }
          }
        } catch (ptsErr) {
          console.error("Gagal sinkronisasi poin setelah order:", ptsErr);
        }
      }

      setCompletedOrder(newOrder);
      setIsNewOrder(true);
      setOrderHistory((prev) => {
        const next = [newOrder, ...prev];
        localStorage.setItem('maslahat_order_history', JSON.stringify(next));
        return next;
      });
      setShowStatus(true);
      setCart([]);
      setIsPaymentOpen(false);

    } catch (error) {
      console.error("Gagal checkout:", error);
      alert("Gagal mengirim pesanan ke Dapur/Kasir!");
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const handleLogout = () => {
    setIsAuthenticated(false);
    setIsGuest(false);
    setAuthView('welcome');
    setActiveTab('dashboard');
    localStorage.removeItem('maslahat_auth');
    localStorage.removeItem('maslahat_role');
    localStorage.removeItem('maslahat_table');
    localStorage.removeItem('maslahat_zone');
    localStorage.removeItem('maslahat_user');
    localStorage.removeItem('maslahat_order_history');
    setCurrentUser(null);
    setZoneName('');
    setOrderHistory([]);
  };

  // POLLING STATUS PESANAN & FITUR DERING
  useEffect(() => {
    if (!completedOrder || !isNewOrder) return;

    // Jika status pesanan sudah final, tidak perlu polling lagi
    const statusUpper = (completedOrder.status || '').toUpperCase();
    const isFinalStatus = statusUpper === 'SELESAI' ||
      statusUpper === 'SIAP DISAJIKAN' ||
      statusUpper === 'DIBATALKAN';
    if (isFinalStatus) return;

    // Professional notification chime using Web Audio API
    const playProfessionalChime = () => {
      try {
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const playTone = (freq: number, startTime: number, duration: number, volume: number) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, audioCtx.currentTime + startTime);
          gain.gain.setValueAtTime(0, audioCtx.currentTime + startTime);
          gain.gain.linearRampToValueAtTime(volume, audioCtx.currentTime + startTime + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + startTime + duration);
          osc.start(audioCtx.currentTime + startTime);
          osc.stop(audioCtx.currentTime + startTime + duration);
        };
        // Professional ascending chime: C6 → E6 → G6 (clean, elegant)
        playTone(1047, 0, 0.3, 0.15);
        playTone(1319, 0.15, 0.3, 0.15);
        playTone(1568, 0.3, 0.5, 0.12);
        // Repeat after 2 seconds
        setTimeout(() => {
          playTone(1047, 0, 0.3, 0.12);
          playTone(1319, 0.15, 0.3, 0.12);
          playTone(1568, 0.3, 0.5, 0.10);
        }, 2000);
      } catch (e) {
        console.log('Audio not supported:', e);
      }
    };

    const checkStatus = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/orders/${completedOrder.id}`);
        if (response.ok) {
          const data = await response.json();
          const newStatus = data.status || data.order_status || completedOrder.status;

          const isFinished = isFinishedStatus(newStatus);

          if (isFinished && completedOrder.status !== newStatus) {
            setIsRinging(true);
            playProfessionalChime();

            // Auto stop ringing setelah 15 detik
            setTimeout(() => setIsRinging(false), 15000);

            // Nonaktifkan isNewOrder agar polling berhenti karena status telah selesai
            setIsNewOrder(false);
          }

          if (newStatus !== completedOrder.status) {
            const updated = { ...completedOrder, status: newStatus as any };
            setCompletedOrder(updated);

            // Perbarui juga data di riwayat pesanan (localStorage) agar sinkron
            setOrderHistory((prev) => {
              const next = prev.map((o) => (o.id === updated.id ? updated : o));
              localStorage.setItem('maslahat_order_history', JSON.stringify(next));
              return next;
            });
          }
        }
      } catch (err) {
        console.warn("Gagal cek status pesanan:", err);
      }
    };

    const interval = setInterval(checkStatus, 3000); // Cek tiap 3 detik agar cepat responsif
    return () => {
      clearInterval(interval);
    };
  }, [completedOrder?.id, completedOrder?.status, isNewOrder]);

  return (
    <div className="min-h-screen bg-white font-sans text-slate-900 pb-32">
      {/* Layar loading saat pesanan dikirim: menutup jeda antara tombol
          "Kirim Pesanan" dan halaman konfirmasi */}
      {isSubmittingOrder && (
        <div className="fixed inset-0 z-[400] flex flex-col items-center justify-center bg-white/95 backdrop-blur-sm px-8 text-center">
          <div className="h-16 w-16 rounded-full border-4 border-orange-100 border-t-[#FF6B00] animate-spin" />
          <p className="mt-6 text-base font-black text-text-dark">Mengirim pesanan…</p>
          <p className="mt-1.5 text-xs font-semibold text-text-light max-w-[260px]">
            Jangan tutup atau muat ulang halaman ini. Pesanan sedang diteruskan ke kasir dan dapur.
          </p>
        </div>
      )}

      {/* Banner pesanan selesai — muncul walau halaman baru di-refresh */}
      {finishedAlert && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[300] w-[92%] max-w-sm">
          <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-white p-3.5 shadow-xl shadow-emerald-900/10">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <Bell size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black text-text-dark">Pesanan selesai</p>
              <p className="mt-0.5 text-[11px] font-semibold text-text-light">
                #{finishedAlert.id}{finishedAlert.table ? ` · ${finishedAlert.table}` : ''} sudah siap disajikan.
              </p>
            </div>
            <button
              onClick={() => setFinishedAlert(null)}
              aria-label="Tutup notifikasi"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
      <AnimatePresence>
        {!isAuthenticated && (
          <>
            {authView === 'welcome' && (
              <WelcomeScreen
                onRegister={() => setAuthView('register')}
                onSuccess={(user) => handleAuth('login', user)}
                onScanBarcode={() => setShowScanner(true)}
                onGuest={() => handleAuth('guest')}
              />
            )}
            {authView === 'login' && (
              <LoginView
                onBack={() => setAuthView('welcome')}
                onSuccess={(user) => {
                  handleAuth('login', user);
                }}
              />
            )}
            {authView === 'register' && (
              <RegisterView
                onBack={() => setAuthView('welcome')}
                onSuccess={() => setAuthView('welcome')}
                onGuest={() => handleAuth('guest')}
              />
            )}
          </>
        )}
      </AnimatePresence>

      {/* Professional Notification Overlay */}

      {/* Logout Confirmation Modal */}
      <AnimatePresence>
        {showLogoutConfirm && (
          <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowLogoutConfirm(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="bg-white w-full max-w-sm rounded-[32px] p-6 relative z-10 shadow-2xl"
            >
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4">
                <LogIn size={28} className="rotate-180" />
              </div>
              <h3 className="text-xl font-black text-slate-800 text-center mb-2">Konfirmasi Logout</h3>
              <p className="text-slate-500 text-center text-sm font-medium mb-8">
                Apakah Anda yakin ingin keluar dari akun ini? Anda akan diarahkan kembali ke halaman login.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setShowLogoutConfirm(false)}
                  className="flex-1 py-3.5 rounded-2xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
                >
                  Batal
                </button>
                <button
                  onClick={() => {
                    setShowLogoutConfirm(false);
                    handleLogout();
                  }}
                  className="flex-1 py-3.5 rounded-2xl font-bold text-white bg-red-500 hover:bg-red-600 shadow-lg shadow-red-200 transition-colors"
                >
                  Ya, Logout
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <Header
        tableNumber={tableNumber}
        isGuest={isGuest}
        zoneName={zoneName}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        points={points}
        onPointsClick={() => {
          setActiveTab('profile');
          setIsPointsModalOpen(true);
        }}
        onLogout={() => setShowLogoutConfirm(true)}
        onProfileClick={() => setActiveTab('profile')}
        activeTab={activeTab}
        cartCount={cart.reduce((sum, item) => sum + item.quantity, 0)}
        onCartClick={() => setActiveTab('cart')}
        userName={currentUser?.name || currentUser?.nama}
      />

      <PointsModal
        isOpen={isPointsModalOpen}
        onClose={() => setIsPointsModalOpen(false)}
        points={points}
        userId={currentUser?.id}
        onRefreshPoints={() => {
          // Point refresh logic will be triggered by useEffect
        }}
        onClaim={handleClaimPoints}
      />


      <motion.main 
        className="max-w-4xl mx-auto px-4 space-y-8 relative z-40"
        animate={{ 
          marginTop: activeTab === 'dashboard' ? -64 : 0 
        }}
        transition={{ duration: 0.4, ease: "easeInOut" }}
      >
        <AnimatePresence mode="wait">
          {activeTab === 'dashboard' && (
            <motion.div 
              key="dashboard"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
            {!isGuest && (
              <div className="grid grid-cols-4 gap-2 sm:gap-4 mb-2 relative z-40">
                <button 
                  onClick={() => setIsPointsModalOpen(true)}
                  className="bg-white border border-border-light rounded-2xl p-2 sm:p-3 flex flex-col items-center justify-start gap-2 hover:shadow-md transition-all active:scale-95 shadow-sm"
                >
                  <div className="w-10 h-10 sm:w-12 sm:h-12 bg-orange-50 rounded-full flex items-center justify-center text-primary shadow-sm border border-orange-100">
                    <Coins size={20} />
                  </div>
                  <span className="text-[9px] sm:text-[10px] font-bold text-text-dark text-center leading-tight">Poin<br/><span className="text-primary">{points.toLocaleString('id-ID')}</span></span>
                </button>
                
                <button 
                  onClick={() => setActiveTab('voucher')}
                  className="bg-white border border-border-light rounded-2xl p-2 sm:p-3 flex flex-col items-center justify-start gap-2 hover:shadow-md transition-all active:scale-95 shadow-sm"
                >
                  <div className="w-10 h-10 sm:w-12 sm:h-12 bg-red-50 rounded-full flex items-center justify-center text-red-500 shadow-sm border border-red-100">
                    <Ticket size={20} />
                  </div>
                  <span className="text-[9px] sm:text-[10px] font-bold text-text-dark text-center leading-tight">Katalog<br/>Promo</span>
                </button>
                
                <button 
                  onClick={() => setIsPointsModalOpen(true)}
                  className="bg-white border border-border-light rounded-2xl p-2 sm:p-3 flex flex-col items-center justify-start gap-2 hover:shadow-md transition-all active:scale-95 shadow-sm"
                >
                  <div className="w-10 h-10 sm:w-12 sm:h-12 bg-blue-50 rounded-full flex items-center justify-center text-blue-500 shadow-sm border border-blue-100">
                    <History size={20} />
                  </div>
                  <span className="text-[9px] sm:text-[10px] font-bold text-text-dark text-center leading-tight">Riwayat<br/>Koin</span>
                </button>

                <button 
                  onClick={() => setActiveTab('game')}
                  className="bg-white border border-border-light rounded-2xl p-2 sm:p-3 flex flex-col items-center justify-start gap-2 hover:shadow-md transition-all active:scale-95 shadow-sm"
                >
                  <div className="w-10 h-10 sm:w-12 sm:h-12 bg-purple-50 rounded-full flex items-center justify-center text-purple-500 shadow-sm border border-purple-100">
                    <Gamepad2 size={20} />
                  </div>
                  <span className="text-[9px] sm:text-[10px] font-bold text-text-dark text-center leading-tight">Main<br/>Game</span>
                </button>
              </div>
            )}

            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white border border-border-light rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
            >
              <div className="flex items-center gap-4">
                <div className={`text-white p-3.5 rounded-2xl shadow-sm ${tableNumber === 'Belum Scan' || tableNumber === 'Mode Tamu' ? 'bg-slate-300' : 'bg-primary'}`}>
                  <QrCode size={24} />
                </div>
                <div className="text-left">
                  <h3 className="font-black text-text-dark text-base">
                    {tableNumber === 'Belum Scan' || tableNumber === 'Mode Tamu' ? 'Belum Terhubung ke Meja' : (
                      (() => {
                        const base = /^\d+$/.test(tableNumber) ? `Meja ${tableNumber}` : tableNumber;
                        return zoneName && zoneName !== 'Area Meja' ? `Terhubung ke ${base} (${zoneName})` : `Terhubung ke ${base}`;
                      })()
                    )}
                  </h3>
                  <p className="text-text-light text-xs font-semibold mt-0.5">
                    {tableNumber === 'Belum Scan' || tableNumber === 'Mode Tamu'
                      ? 'Scan QR di meja Anda untuk mulai memesan.'
                      : `Pesanan akan diantar ke ${/^\d+$/.test(tableNumber) ? 'meja' : 'lokasi'} ini.`}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setScanResult(null);
                  setScannerError(null);
                  setShowScanner(true);
                }}
                className={`${tableNumber === 'Belum Scan' || tableNumber === 'Mode Tamu' ? 'bg-text-dark hover:bg-slate-700' : 'bg-primary hover:bg-primary-hover'} text-white font-black text-xs uppercase tracking-wider px-6 py-3.5 rounded-2xl shadow-sm active:scale-95 transition-all self-start sm:self-center flex items-center gap-2 cursor-pointer`}
              >
                <QrCode size={16} />
                {tableNumber === 'Belum Scan' || tableNumber === 'Mode Tamu' ? 'Scan Sekarang' : 'Scan Ulang'}
              </button>
            </motion.div>

                {!storeStatus.is_open && (
                  <div className="mb-3 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                      <Clock size={18} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-black text-red-700">Restoran sedang tutup</p>
                      <p className="mt-0.5 text-xs font-semibold text-red-600/90">{storeStatus.message}</p>
                    </div>
                  </div>
                )}

                <CategoryFilter
                  activeCategory={activeCategory}
                  setActiveCategory={setActiveCategory}
                  categories={menuCategories}
                />

                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                  {filteredMenu.map((item) => (
                    <MenuCard key={item.id} item={item} onAdd={(item) => addToCartWithNote(item, '')} />
                  ))}
                </div>

                {/* Rekomendasi ditaruh SETELAH kategori + daftar menu: pilihan
                    kategori adalah hal pertama yang dicari pelanggan. */}
                {recommendedMenuItems.length > 0 && (
                  <div className="space-y-4 pt-6">
                    <div className="flex items-center justify-between pl-1">
                      <div>
                        <h3 className="text-lg font-black text-text-dark tracking-tight">Rekomendasi Spesial Untukmu</h3>
                        <p className="text-[10px] font-bold text-text-light">Pilihan hidangan terbaik berdasarkan profil Tangolab Anda</p>
                      </div>
                      <span className="bg-slate-50 border border-border-light text-primary text-[9px] font-black px-2.5 py-1 rounded-full uppercase tracking-widest">
                        Personalized
                      </span>
                    </div>
                    <div className="flex items-stretch gap-4 overflow-x-auto pb-4 no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 scroll-smooth">
                      {recommendedMenuItems.map((item) => (
                        <div key={`rec-${item.id}`} className="w-[170px] sm:w-[190px] shrink-0 flex">
                          <MenuCard item={item} onAdd={(item) => addToCartWithNote(item, '')} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {isLoadingMenu && (
                  <div className="flex flex-col items-center justify-center py-20">
                    <div className="w-12 h-12 border-4 border-orange-200 border-t-[#FF6B00] rounded-full animate-spin mb-4" />
                    <p className="font-bold text-slate-400">Menghubungkan ke Kasir...</p>
                  </div>
                )}

                {!isLoadingMenu && filteredMenu.length === 0 && (
                  <div className="flex flex-col items-center justify-center py-20 grayscale opacity-40">
                    <ShoppingBag size={64} />
                    <p className="mt-4 font-bold text-slate-400">
                      {menuData.length === 0 ? (menuError || "Menu tidak ditemukan di database") : "Menu tidak ditemukan"}
                    </p>
                    {menuData.length === 0 && (
                      <button
                        onClick={() => window.location.reload()}
                        className="mt-4 text-[#FF6B00] font-bold underline"
                      >
                        Coba Lagi
                      </button>
                    )}
                  </div>
                )}
            </motion.div>
          )}
        {activeTab === 'orders' && (
          <motion.div 
            key="orders"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <OrderHistoryModal
            isOpen={true}
            onClose={() => setActiveTab('dashboard')}
            orders={orderHistory}
            onViewReceipt={(order) => {
              setCompletedOrder(order);
              setIsNewOrder(false);
              setShowStatus(true);
            }}
            isInline={true}
            onReorder={handleReorder}
            onStartOrdering={() => setActiveTab('dashboard')}
            />
          </motion.div>
        )}

        {activeTab === 'game' && (
          <motion.div 
            key="game"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <GameScreen
            onClose={() => setActiveTab('dashboard')}
            onGameComplete={handleGameComplete}
            userId={currentUser?.id || (isGuest ? 'GUEST' : null)}
            isInline={true}
            />
          </motion.div>
        )}

        {activeTab === 'voucher' && (
          <motion.div 
            key="voucher"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <VoucherRedeemModal
            isOpen={true}
            onClose={() => setActiveTab('dashboard')}
            userId={currentUser?.id}
            points={points}
            onRefreshPoints={() => {
              if (currentUser?.id) {
                fetch(`${API_BASE_URL}/api/users/${currentUser.id}/points`, {
                  headers: { 'Authorization': `Bearer ${currentUser.token || ''}` }
                }).then(r => r.json()).then(data => {
                  if (data?.points !== undefined) {
                    setPoints(data.points);
                    localStorage.setItem('maslahat_points', data.points.toString());
                  }
                }).catch(() => {});
              }
            }}
            myVouchers={myVouchers}
            onRefreshVouchers={() => refreshVouchers()}
            onVoucherRedeemed={(voucher, promo) => {
              // Simpan voucher hasil redeem ke localStorage agar muncul di Voucher Saya
              if (currentUser?.id) {
                const voucherCode = voucher?.voucherCode || voucher?.voucher_code || voucher?.code;
                if (voucherCode) {
                  const rewardVoucher = {
                    id: `redeemed-${promo.id}-${Date.now()}`,
                    name: promo.title,
                    title: promo.title,
                    description: promo.description || `Reward: ${promo.title}`,
                    code: voucherCode,
                    voucher_code: voucherCode,
                    discount: promo.title,
                    expiry: '30 hari',
                    color: 'from-green-500 to-teal-600',
                    icon: '🎁',
                    used: false,
                    claimedAt: new Date().toLocaleString('id-ID'),
                  };
                  saveRedeemedVoucherToStorage(String(currentUser.id), rewardVoucher);
                  // Langsung perbarui state — jangan panggil refreshVouchers agar tidak tertimpa
                  setMyVouchers((prev: any[]) => [rewardVoucher, ...prev]);
                }
              }
              // Jangan panggil refreshVouchers() di sini — sudah ada onRefreshVouchers
            }}
            isInline={true}
            />
          </motion.div>
        )}

        {activeTab === 'profile' && (
          <motion.div 
            key="profile"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <ProfileModal
            isOpen={true}
            onClose={() => setActiveTab('dashboard')}
            user={currentUser}
            points={points}
            onPointsClick={() => setIsPointsModalOpen(true)}
            onHistoryClick={() => setActiveTab('orders')}
            onLogout={handleLogout}
            onRedeemVoucherClick={() => setActiveTab('voucher')}
            isInline={true}
            />
          </motion.div>
        )}
        {activeTab === 'cart' && (
          <motion.div 
            key="cart"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <CartModal
              isOpen={true}
              onClose={() => setActiveTab('dashboard')}
              cart={cart}
              updateQuantity={updateQuantity}
              onCheckout={() => { if (requireTableScan()) setActiveTab('payment'); }}
              selectedItemForNote={selectedItemForNote}
              setSelectedItemForNote={setSelectedItemForNote}
              addToCartWithNote={addToCartWithNote}
              onPlayGame={handlePlayGame}
              orderType={orderType}
              setOrderType={setOrderType}
              deliveryAddress={deliveryAddress}
              setDeliveryAddress={setDeliveryAddress}
              isInline={true}
            />
          </motion.div>
        )}

        {activeTab === 'payment' && (
          <motion.div 
            key="payment"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <PaymentModal
              isOpen={true}
              onClose={() => setActiveTab('cart')}
              total={cartTotal}
              onConfirm={async (method, customerName, orderNote, paymentProof) => {
                // Call use-voucher API to mark voucher as used on the backend
                if (appliedVoucher && currentUser?.id) {
                  const vCode = appliedVoucher.voucher_code || appliedVoucher.code;
                  if (vCode) {
                    await claimPromoCode(currentUser.id, vCode);
                  }
                  setAppliedVoucher(null);
                  refreshVouchers();
                }
                handleConfirmPayment(method, customerName, orderNote, paymentProof);
              }}
              myVouchers={isGuest ? [] : myVouchers}
              appliedVoucher={isGuest ? null : appliedVoucher}
              setAppliedVoucher={setAppliedVoucher}
              userId={currentUser?.id}
              cartItems={cart}
              orderType={orderType}
              setOrderType={setOrderType}
              deliveryAddress={deliveryAddress}
              setDeliveryAddress={setDeliveryAddress}
              isInline={true}
            />
          </motion.div>
        )}
        </AnimatePresence>
      </motion.main>

      {/* Global Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="fixed top-20 left-1/2 -translate-x-1/2 z-[100] bg-emerald-700 text-white px-4 py-2.5 rounded-2xl shadow-lg border border-emerald-800 flex items-center gap-2.5 w-max max-w-[90vw]"
          >
            <div className="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center shrink-0">
              <span className="text-white text-[10px] font-black">✓</span>
            </div>
            <p className="font-bold text-xs whitespace-nowrap">{toastMessage}</p>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showLoginPrompt && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowLoginPrompt(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white w-full max-w-sm rounded-[40px] p-8 relative z-10 text-center space-y-6"
            >
              <div className="w-20 h-20 bg-amber-50 rounded-full flex items-center justify-center text-amber-500 mx-auto">
                <LogIn size={40} />
              </div>
              <div className="space-y-2">
                <h3 className="text-xl font-black text-slate-800">Login Diperlukan</h3>
                <p className="text-slate-400 text-sm font-medium leading-relaxed">
                  Fitur Voucher &amp; Profil hanya tersedia untuk pengguna yang sudah login. Silakan login untuk melanjutkan.
                </p>
              </div>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => {
                    setIsAuthenticated(false);
                    setIsGuest(false);
                    setShowLoginPrompt(false);
                    localStorage.removeItem('maslahat_auth');
                  }}
                  className="w-full bg-[#FF6B00] text-white py-4 rounded-2xl font-black text-sm shadow-lg shadow-orange-100"
                >
                  HALAMAN LOGIN
                </button>
                <button
                  onClick={() => setShowLoginPrompt(false)}
                  className="w-full bg-slate-100 text-slate-500 py-4 rounded-2xl font-black text-sm"
                >
                  KEMBALI KE MENU
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Pemberitahuan Wajib Scan Barcode Meja */}
      <AnimatePresence>
        {showScanRequired && (
          <div className="fixed inset-0 z-[115] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowScanRequired(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white w-full max-w-sm rounded-[40px] p-8 relative z-10 text-center space-y-6"
            >
              <div className="w-20 h-20 bg-orange-50 rounded-full flex items-center justify-center text-primary mx-auto">
                <QrCode size={40} />
              </div>
              <div className="space-y-2">
                <h3 className="text-xl font-black text-slate-800">Scan Barcode Meja Dulu</h3>
                <p className="text-slate-400 text-sm font-medium leading-relaxed">
                  Anda belum terhubung ke meja. Silakan scan barcode/QR di meja Anda untuk mulai memesan.
                </p>
              </div>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => {
                    setShowScanRequired(false);
                    setScanResult(null);
                    setScannerError(null);
                    setShowScanner(true);
                  }}
                  className="w-full bg-[#FF6B00] text-white py-4 rounded-2xl font-black text-sm shadow-lg shadow-orange-100 flex items-center justify-center gap-2"
                >
                  <QrCode size={18} />
                  SCAN SEKARANG
                </button>
                <button
                  onClick={() => setShowScanRequired(false)}
                  className="w-full bg-slate-100 text-slate-500 py-4 rounded-2xl font-black text-sm"
                >
                  NANTI SAJA
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* QR Scanner Overlay */}
      <AnimatePresence>
        {showScanner && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowScanner(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="w-full max-w-md bg-white rounded-[40px] p-8 space-y-6 overflow-hidden relative z-10"
            >
              <button
                onClick={() => setShowScanner(false)}
                className="absolute top-6 right-6 p-2 bg-slate-100 rounded-full text-slate-500 hover:bg-slate-200 transition-colors"
              >
                <X size={20} />
              </button>

              <div className="text-center space-y-2 pt-4">
                <h2 className="text-2xl font-black text-slate-800">Scan QR Meja</h2>
                <p className="text-slate-400 text-sm font-medium">Arahkan kamera ke kode QR di meja Anda</p>
              </div>

              <div id="qr-reader" className="rounded-3xl overflow-hidden shadow-inner bg-slate-50 border-2 border-slate-100" />

              {scannerError && (
                <div className="bg-red-50 border border-red-100 p-4 rounded-2xl text-center">
                  <p className="text-red-500 font-bold text-sm">{scannerError}</p>
                </div>
              )}

              {scanResult && (
                <motion.div
                  initial={{ y: 20, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  className="bg-green-50 border border-green-100 p-4 rounded-2xl text-center"
                >
                  <p className="text-green-600 font-black text-sm">Terdeteksi:</p>
                  <p className="text-green-800 font-bold break-all">{scanResult}</p>
                </motion.div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {completedOrder && showStatus && (
        <Receipt
          order={completedOrder}
          onClose={() => {
            setShowStatus(false);
            if (activeTab === 'payment' || activeTab === 'cart') {
              setActiveTab('dashboard');
            }
          }}
          onUpdateOrder={handleUpdateOrder}
        />
      )}

      {/* Professional Order Ready Notification */}
      <AnimatePresence>
        {isRinging && completedOrder && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => { setIsRinging(false); setShowStatus(true); }}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 30 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 30 }}
              transition={{ type: 'spring', stiffness: 300, damping: 25 }}
              className="bg-white w-full max-w-sm rounded-3xl overflow-hidden relative z-10 shadow-2xl"
            >
              {/* Top accent bar */}
              <div className="h-1.5 bg-gradient-to-r from-[#FF6B00] via-orange-500 to-amber-500" />
              
              <div className="p-8 text-center">
                {/* Success icon */}
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 15, delay: 0.1 }}
                  className="mx-auto w-20 h-20 bg-orange-50 rounded-full flex items-center justify-center mb-6 relative"
                >
                  <motion.div
                    animate={{ scale: [1, 1.15, 1] }}
                    transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }}
                    className="w-16 h-16 bg-gradient-to-br from-[#FF6B00] to-amber-500 rounded-full flex items-center justify-center shadow-lg shadow-orange-200"
                  >
                    <Bell size={28} className="text-white" />
                  </motion.div>
                  {/* Subtle pulse ring */}
                  <motion.div
                    animate={{ scale: [1, 1.6], opacity: [0.3, 0] }}
                    transition={{ repeat: Infinity, duration: 1.5, ease: 'easeOut' }}
                    className="absolute inset-0 border-2 border-[#FF6B00] rounded-full"
                  />
                </motion.div>

                {/* Status badge */}
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-orange-50 text-[#FF6B00] text-[10px] font-bold uppercase tracking-widest mb-4">
                  <span className="w-1.5 h-1.5 bg-[#FF6B00] rounded-full animate-pulse" />
                  Pesanan Siap
                </div>

                <h3 className="text-2xl font-extrabold text-slate-800 tracking-tight mb-2">Pesananmu Sudah Siap</h3>
                <p className="text-slate-500 text-sm font-medium leading-relaxed">
                  Pesanan <span className="font-bold text-slate-700">#{completedOrder.id}</span> telah selesai disiapkan dan siap disajikan ke meja Anda.
                </p>
              </div>

              <div className="px-8 pb-8 flex flex-col gap-3">
                <button
                  onClick={() => {
                    setIsRinging(false);
                    setShowStatus(true);
                  }}
                  className="w-full bg-gradient-to-r from-[#FF6B00] to-amber-500 hover:from-[#e66000] hover:to-amber-600 text-white py-4 rounded-2xl font-bold text-sm shadow-lg shadow-orange-200 active:scale-[0.98] transition-all"
                >
                  Lihat Detail Pesanan
                </button>
                <button
                  onClick={() => setIsRinging(false)}
                  className="w-full text-slate-400 hover:text-slate-600 py-2 font-semibold text-sm transition-colors"
                >
                  Tutup
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Floating Cart Summary */}
      <AnimatePresence>
        {cart.length > 0 && activeTab === 'dashboard' && (
          <motion.div
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 50 }}
            className="fixed bottom-[85px] left-0 right-0 z-[45] px-4 sm:px-6 pointer-events-none"
          >
            <div className="max-w-md mx-auto flex items-center justify-between gap-3 pointer-events-auto">
              <button
                onClick={() => setActiveTab('payment')}
                className="flex-1 bg-[#E85D04] hover:bg-[#D05303] text-white rounded-3xl p-4 flex items-center justify-between shadow-xl shadow-orange-500/20 active:scale-95 transition-all"
              >
                <div className="flex flex-col items-start">
                  <span className="font-black text-sm tracking-wide">
                    {cart.reduce((sum, item) => sum + item.quantity, 0)} item
                  </span>
                  <span className="text-[11px] text-white/80 font-medium">Lanjut ke Pembayaran</span>
                </div>
                <span className="font-extrabold text-lg">
                  {cartTotal.toLocaleString('id-ID')}
                </span>
              </button>
              
              <button
                onClick={() => setActiveTab('cart')}
                className="w-[72px] h-[72px] bg-white rounded-3xl flex items-center justify-center shadow-xl shadow-slate-200/50 text-[#E85D04] active:scale-95 transition-transform"
              >
                <ShoppingBag size={28} strokeWidth={2.5} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {isAuthenticated && (
        <BottomNavigation
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          cartCount={cart.reduce((sum, item) => sum + item.quantity, 0)}
          onScanClick={() => {
            setScanResult(null);
            setScannerError(null);
            setShowScanner(true);
          }}
          isGuest={isGuest}
          onGuestTabClick={() => setShowLoginPrompt(true)}
        />
      )}
    </div>
  );
}