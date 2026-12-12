// JOKI.IN Workplace — Produk, Promo & Integrasi Katalog Module
// Mengelola produk/layanan jasa, kuota, harga, diskon, banner Penawaran Spesial, dan sinkronisasi ke katalog publik.
(function () {
  'use strict';

  const CATALOG_API = 'https://xdbnwjvxqtpkoaigedsk.supabase.co/functions/v1/jokiin-catalog';
  const SUPABASE_REST_SERVICES = 'https://xdbnwjvxqtpkoaigedsk.supabase.co/rest/v1/services';
  const SUPABASE_KEY = 'sb_publishable_WuihnHZo0ZJbVGCMe1sWJg_QVdRKw4z';
  const DEFAULT_CATALOG_URL = 'https://jokiin.my.id';

  // Seed default 21 layanan riil dari database Supabase public.services
  const DEFAULT_PRODUCTS = [
    { id: 1, nama: 'Joki Makalah', slug: 'makalah', kategori: 'Akademik', deskripsi: 'Pengerjaan penyusunan makalah yang rapi dan terstruktur. Tarif Rp2.000 per lembar, minimal pemesanan 10 lembar.', harga_dasar: 2000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 2, nama: 'Joki PPT', slug: 'ppt', kategori: 'Desain', deskripsi: 'Presentasi yang lebih rapi, menarik, dan mudah dipahami.', harga_dasar: 13000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 3, nama: 'Joki Artikel', slug: 'artikel', kategori: 'Penulisan', deskripsi: 'Pengerjaan penulisan artikel populer atau tugas artikel sesuai tema. Tarif Rp8.000 per lembar.', harga_dasar: 8000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 4, nama: 'Desain Poster', slug: 'poster', kategori: 'Desain', deskripsi: 'Desain visual yang disesuaikan dengan kebutuhan dan identitas acara. Tarif mulai Rp80.000.', harga_dasar: 140000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 5, nama: 'Edit & Revisi Karya Ilmiah', slug: 'editing', kategori: 'Editing', deskripsi: 'Penyuntingan kata dan kalimat, revisi, serta perapian struktur dan format dokumen karya ilmiah. Tarif mulai Rp60.000.', harga_dasar: 60000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 6, nama: 'Joki Skripsi', slug: 'skripsi', kategori: 'Penelitian', deskripsi: 'Konsultasi dan pendampingan formatting untuk tugas akhir mahasiswa.', harga_dasar: 16000000, diskon_persen: 0, stok: null, is_active: false, is_limited_edition: false, status: 'active' },
    { id: 7, nama: 'Cek Turnitin', slug: 'turnitin', kategori: 'Pengecekan', deskripsi: 'Pengecekan similarity untuk karya ilmiah dengan proses cepat.', harga_dasar: 4000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 8, nama: 'Joki Jurnal', slug: 'jurnal', kategori: 'Penelitian', deskripsi: 'Pengerjaan review jurnal dan penyesuaian format template.', harga_dasar: 80000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 9, nama: 'Joki Parafrase', slug: 'bimbingan-parafrase', kategori: 'Penulisan', deskripsi: 'Pengerjaan perbaikan kalimat, sitasi, dan gaya bahasa tanpa mengubah substansi karya.', harga_dasar: 50000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 10, nama: 'Joki Olah Data Kualitatif', slug: 'konsultasi-olah-data-kualitatif', kategori: 'Analisis', deskripsi: 'Pengerjaan analisis data kualitatif dan penggunaan NVivo berbasis data milik mahasiswa.', harga_dasar: 900000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 11, nama: 'Joki Olah Data Kuantitatif', slug: 'konsultasi-olah-data-kuantitatif', kategori: 'Analisis', deskripsi: 'Pengerjaan SPSS, regresi, dan PLS menggunakan data milik mahasiswa.', harga_dasar: 500000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 12, nama: 'Joki Konversi Artikel', slug: 'bimbingan-konversi-artikel', kategori: 'Publikasi', deskripsi: 'Pendampingan mengubah naskah menjadi format artikel sesuai panduan publikasi.', harga_dasar: 500000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 13, nama: 'Joki Laporan', slug: 'bimbingan-laporan', kategori: 'Akademik', deskripsi: 'Review struktur, format, dan penyusunan laporan berdasarkan data milik mahasiswa.', harga_dasar: 250000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 14, nama: 'Joki Mini Riset', slug: 'bimbingan-mini-riset', kategori: 'Penelitian', deskripsi: 'Pendampingan perencanaan mini riset, metodologi, dan interpretasi hasil.', harga_dasar: 500000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 15, nama: 'Joki Proposal Skripsi', slug: 'bimbingan-proposal-skripsi', kategori: 'Penelitian', deskripsi: 'Pendampingan proposal skripsi: struktur, metodologi, sitasi, dan review naskah.', harga_dasar: 1300000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 16, nama: 'Joki Proposal Tesis', slug: 'bimbingan-proposal-tesis', kategori: 'Penelitian', deskripsi: 'Pengerjaan proposal tesis: struktur, metodologi, sitasi, dan review naskah.', harga_dasar: 1800000, diskon_persen: 0, stok: null, is_active: false, is_limited_edition: false, status: 'active' },
    { id: 17, nama: 'Joki Skripsi Bab 4', slug: 'bimbingan-bab-4', kategori: 'Penelitian', deskripsi: 'Pengerjaan membaca hasil analisis dan menyusun pembahasan berbasis data mahasiswa.', harga_dasar: 700000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 18, nama: 'Joki Skripsi Bab 5', slug: 'bimbingan-bab-5', kategori: 'Penelitian', deskripsi: 'Pengerjaan menyusun kesimpulan, implikasi, dan saran dari hasil penelitian.', harga_dasar: 800000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 19, nama: 'Joki Artikel Jurnal', slug: 'bimbingan-artikel-jurnal', kategori: 'Penelitian', deskripsi: 'Review struktur artikel jurnal studi literatur dan kesesuaian dengan template.', harga_dasar: 500000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 20, nama: 'Joki Systematic Literature Review', slug: 'bimbingan-slr', kategori: 'Penelitian', deskripsi: 'Pengerjaan alur SLR, strategi pencarian, seleksi artikel, dan pelaporan metode.', harga_dasar: 1300000, diskon_persen: 0, stok: null, is_active: true, is_limited_edition: false, status: 'active' },
    { id: 21, nama: 'Gemini Pro 18 Bulan', slug: 'gemini-pro-18-bulan', kategori: 'Digital', deskripsi: 'Akses penuh Gemini Advanced 18 bulan, Garansi penuh selama masa aktif, Akun pribadi siap pakai', harga_dasar: 50000, diskon_persen: 60, stok: 0, is_active: true, is_limited_edition: true, status: 'active' }
  ];

  const catalogState = {
    products: [...DEFAULT_PRODUCTS],
    selectedProductId: 21,
    isCreatingNew: false,
    penawaranSpesialAktif: true,
    promoJudul: 'Penawaran Spesial Minggu Ini',
    promoDeadline: new Date(Date.now() + ((1 * 86400 + 3 * 3600 + 17 * 60 + 25) * 1000)).toISOString(),
    serverTimeOffsetMs: 0,
    countdownInterval: null,
    bannerUrl: '',
    bannerMobileUrl: '',
    bannerTitle: 'Gemini Pro 18 Bulan',
    pendingBannerFile: null,
    pendingBannerMobileFile: null,
    autoSync: true,
    lastSyncTime: null,
    catalogUrl: DEFAULT_CATALOG_URL,
    syncLogs: [],
    initialized: false
  };

  function getServerNowMs() {
    return Date.now() + (catalogState.serverTimeOffsetMs || 0);
  }

  function toDatetimeLocalValue(isoStr) {
    const ms = isoStr ? Date.parse(isoStr) : NaN;
    const d = Number.isFinite(ms) ? new Date(ms) : new Date(getServerNowMs() + 86400000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatIdr(amount) {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(Number(amount) || 0);
  }

  function escapeStr(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeCatalogUrl(url) {
    try {
      const parsed = new URL(String(url || '').trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
    } catch (_) {}
    return DEFAULT_CATALOG_URL;
  }

  function slugify(text) {
    return String(text || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  function getCurrentRole() {
    const admin = window.state?.admin;
    if (!admin) return '';
    if (admin.workplace_role === 'worker' || admin.role === 'worker') return 'worker';
    return 'admin';
  }

  async function getAuthHeaders() {
    try {
      if (typeof window.getSupabase === 'function') {
        const sb = await window.getSupabase();
        const { data } = await sb.auth.getSession();
        if (data?.session?.access_token) {
          return { Authorization: `Bearer ${data.session.access_token}` };
        }
      }
    } catch (_) {}
    return {};
  }

  function showCatalogToast(message, isError = false) {
    let toast = document.getElementById('catalog-action-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'catalog-action-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.className = 'cat-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.toggle('cat-toast--error', Boolean(isError));
    toast.classList.add('cat-toast--visible');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.classList.remove('cat-toast--visible');
    }, 3200);
  }

  function askConfirm(title, message) {
    return new Promise((resolve) => {
      const modal = document.getElementById('modal-confirm');
      const titleEl = document.getElementById('confirm-title');
      const msgEl = document.getElementById('confirm-message');
      const okBtn = document.getElementById('btn-confirm-ok');
      const cancelBtn = document.getElementById('btn-confirm-cancel');

      if (!modal || !okBtn || !cancelBtn) {
        resolve(window.confirm(`${title}\n\n${message}`));
        return;
      }

      if (titleEl) titleEl.textContent = title;
      if (msgEl) msgEl.textContent = message;
      okBtn.onclick = null;
      modal.classList.add('open');
      modal.style.display = '';

      let settled = false;
      const cleanup = (result) => {
        if (settled) return;
        settled = true;
        modal.classList.remove('open');
        modal.style.display = '';
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        modal.removeEventListener('click', onOverlayClick);
        document.removeEventListener('keydown', onKeyDown);
        resolve(result);
      };
      const onOk = () => cleanup(true);
      const onCancel = () => cleanup(false);
      const onOverlayClick = (e) => {
        if (e.target === modal) cleanup(false);
      };
      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          cleanup(false);
        }
      };

      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      modal.addEventListener('click', onOverlayClick);
      document.addEventListener('keydown', onKeyDown);
    });
  }

  function isUnlimitedStockValue(val) {
    if (val === null || val === undefined) return true;
    if (typeof val === 'number') return false;
    const trimmed = String(val).trim();
    if (!trimmed || trimmed === '-') return true;
    return /^(tidak|tak|tanpa)\s*(terbatas|batas)$|^unlimited$/i.test(trimmed);
  }

  /**
   * Normalizes stock input from forms or DB rows:
   * - non-negative integer strings/numbers -> integer
   * - empty / "-" / "Tidak terbatas" / "tak terbatas" / "unlimited" -> null (unlimited)
   */
  function parseStockInput(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return Math.max(0, Math.floor(raw));
    }
    const trimmed = String(raw ?? '').trim();
    if (/^\d+$/.test(trimmed)) {
      return Math.max(0, parseInt(trimmed, 10));
    }
    if (isUnlimitedStockValue(trimmed)) {
      return null;
    }
    return trimmed;
  }

  function formatStockInputValue(stok) {
    return isUnlimitedStockValue(stok) ? 'Tidak terbatas' : String(stok);
  }

  function renderStockCellHtml(product) {
    if (isUnlimitedStockValue(product?.stok)) {
      return '<span style="color:#0e8a5c;font-weight:600;font-size:12px;">Tidak terbatas</span>';
    }
    if (product.is_limited_edition) {
      return `<span style="font-weight:700;color:#b45309;background:#fef3c7;padding:3px 8px;border-radius:6px;font-size:12px;">${escapeStr(product.stok)} Slot</span>`;
    }
    return `<span style="color:#6b7785;font-size:12px;">${escapeStr(product.stok)}</span>`;
  }

  function formatMobileKuotaText(product) {
    if (isUnlimitedStockValue(product?.stok)) return 'Tidak terbatas';
    if (product.is_limited_edition) return `Slot: ${escapeStr(product.stok)}`;
    return `Stok: ${escapeStr(product.stok)}`;
  }

  function mapDbServiceToProduct(s) {
    const isLimited = Boolean(s.slug === 'gemini-pro-18-bulan' || s.is_limited_edition || s.sale_label === 'LIMITED EDITION');
    const isActive = s.is_active !== undefined ? Boolean(s.is_active) : (s.status === 'active');
    return {
      id: s.id,
      nama: s.name || s.title || s.nama || '',
      slug: s.slug || slugify(s.name || ''),
      kategori: s.category || s.kategori || 'Akademik',
      deskripsi: s.description || s.deskripsi || '',
      harga_dasar: Number(s.price || s.harga_dasar || 0),
      diskon_persen: Number(s.sale_percent || s.diskon_persen || 0),
      stok: parseStockInput(s.stok),
      is_active: isActive,
      is_limited_edition: isLimited,
      status: s.status || (isActive ? 'active' : 'inactive'),
      gambar_url: s.image || s.gambar_url || null
    };
  }

  function injectStyles() {
    if (document.getElementById('jokiin-catalog-admin-styles')) return;
    const style = document.createElement('style');
    style.id = 'jokiin-catalog-admin-styles';
    style.textContent = `
      .cat-admin-wrap { display:flex; flex-direction:column; gap:20px; width:100%; min-width:0; font-family:'Manrope',system-ui,sans-serif; color:#141F1A; }
      .cat-card { background:#FFFFFF; border:1px solid #E6E4DD; border-radius:16px; padding:22px; display:flex; flex-direction:column; gap:14px; min-width:0; box-shadow:0 1px 3px rgba(20,31,26,0.04), 0 4px 12px -4px rgba(20,31,26,0.03); }
      .cat-card.sp { background:#FAF7EE; border-color:#E7DAB4; }
      .cat-hd { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
      .cat-hd h3 { margin:0; font-size:17px; font-weight:700; color:#141F1A; font-family:'Fraunces',Georgia,serif; }
      .cat-hd p { margin:3px 0 0; font-size:12.5px; color:#5C6961; }
      .cat-sw { position:relative; display:inline-flex; flex:none; align-items:center; cursor:pointer; }
      .cat-sw input { position:absolute; opacity:0; width:100%; height:100%; margin:0; cursor:pointer; }
      .cat-sw span { width:50px; height:28px; border-radius:999px; background:#CFCAC0; position:relative; transition:background-color .2s ease; display:inline-block; }
      .cat-sw span::after { content:""; position:absolute; left:3px; top:3px; width:22px; height:22px; border-radius:50%; background:#FFFFFF; box-shadow:0 1px 3px rgba(0,0,0,0.16); transition:left .2s cubic-bezier(0.22, 1, 0.36, 1); }
      .cat-sw input:checked + span { background:#146C43; }
      .cat-sw input:checked + span::after { left:25px; }
      .cat-sw input:focus-visible + span { outline:2.5px solid #146C43; outline-offset:2px; }
      .cat-cd-wrap { background:#FFFFFF; border:1px solid #E7DAB4; border-radius:14px; padding:16px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:14px; }
      .cat-cd-boxes { display:flex; gap:8px; align-items:center; }
      .cat-cd-box { background:#141F1A; color:#F4F3EF; border-radius:10px; padding:8px 12px; min-width:56px; text-align:center; display:flex; flex-direction:column; gap:2px; }
      .cat-cd-box b { font-size:18px; font-weight:800; color:#FCD34D; line-height:1.1; font-variant-numeric:tabular-nums; }
      .cat-cd-box small { font-size:10px; font-weight:700; color:#A8B5AD; text-transform:uppercase; letter-spacing:.05em; }
      .cat-cd-controls { display:flex; flex-wrap:wrap; gap:8px; align-items:center; flex:1; min-width:240px; justify-content:flex-end; }
      .cat-preset-btn { min-height:36px; padding:0 12px; border-radius:8px; border:1px solid #E5D4A1; background:#FBF4E4; color:#78350f; font:700 12px inherit; cursor:pointer; transition:background-color .18s ease, transform .18s ease; }
      .cat-preset-btn:hover:not(:disabled) { background:#F6E8C6; transform:translateY(-1px); }
      .cat-btn { min-height:42px; padding:0 16px; border-radius:10px; border:1px solid var(--border, #DCD9D0); background:#FFFFFF; color:var(--ink, #141F1A); font:600 13px 'Manrope',system-ui,sans-serif; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:8px; transition:background-color .18s ease, border-color .18s ease, transform .2s cubic-bezier(0.22, 1, 0.36, 1), box-shadow .2s ease; }
      .cat-btn:hover:not(:disabled) { background:#F4F2EC; border-color:#C3BEB3; transform:translateY(-1px); }
      .cat-btn:active:not(:disabled) { transform:scale(0.985); }
      .cat-btn:focus-visible, .cat-preset-btn:focus-visible { outline:2px solid #146C43; outline-offset:2px; }
      .cat-btn.p { background:#146C43; border-color:#146C43; color:#FFFFFF; }
      .cat-btn.p:hover:not(:disabled) { background:#0F5635; border-color:#0F5635; box-shadow:0 8px 18px -6px rgba(20, 108, 67, 0.35); }
      .cat-btn.y { background:#FBF4E4; border-color:#E5D4A1; color:#78350f; }
      .cat-btn.y:hover:not(:disabled) { background:#F6E8C6; border-color:#D9C07C; }
      .cat-btn.danger { background:#FDEEEF; border-color:#F5C2C7; color:#B93842; }
      .cat-btn.danger:hover:not(:disabled) { background:#FADBD8; border-color:#EC9FA7; }
      .cat-btn:disabled, .cat-preset-btn:disabled { opacity:.55; cursor:not-allowed; transform:none; box-shadow:none; }
      .cat-g2 { display:grid; grid-template-columns:minmax(0, 1.3fr) minmax(0, 1fr); gap:20px; align-items:start; width:100%; }
      .cat-g2 > * { min-width:0; }
      .cat-desktop-table-wrap { width:100%; overflow-x:auto; }
      .cat-table { width:100%; border-collapse:collapse; font-size:13px; }
      .cat-table th { text-align:left; color:#5C6961; font-size:11px; font-weight:700; letter-spacing:.06em; padding:10px 8px; border-bottom:1px solid #E6E4DD; }
      .cat-table td { padding:12px 8px; border-bottom:1px solid #EFECE6; vertical-align:middle; }
      .cat-table tr.selected-row { background:#F4FAF6; }
      .cat-table tr.clickable-row { cursor:pointer; transition:background-color .15s ease; }
      .cat-table tr.clickable-row:hover { background:#FAF9F5; }
      .cat-lb { border:1px solid #D9C07C; color:#8A5D00; font-weight:800; font-size:10px; letter-spacing:.08em; padding:3px 8px; border-radius:999px; display:inline-block; background:#FBF4E4; }
      .cat-label { display:flex; flex-direction:column; gap:6px; font-size:12.5px; font-weight:600; color:#414D46; min-width:0; }
      .cat-input { height:44px; min-height:44px; border:1px solid #DCD9D0; border-radius:10px; padding:10px 14px; font:500 14px/1.35 'Manrope',system-ui,sans-serif; background:#FAF9F5; color:#141F1A; width:100%; box-sizing:border-box; transition:border-color .18s ease, box-shadow .18s ease, background-color .18s ease; outline:none; }
      .cat-input:hover:not(:focus):not(:disabled) { border-color:#B9B4A9; background:#FFFFFF; }
      .cat-input:focus { background:#FFFFFF; border-color:#146C43; box-shadow:0 0 0 3px rgba(20, 108, 67, 0.12); }
      textarea.cat-input { height:auto; min-height:84px; resize:vertical; }
      .cat-fr { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:12px; }
      .cat-ok { display:inline-flex; align-items:center; gap:6px; color:#146C43; background:#E8F3EC; border:1px solid #CFE3D6; border-radius:8px; padding:4px 10px; font-weight:700; font-size:12px; }
      .cat-ok::before { content:""; width:7px; height:7px; border-radius:50%; background:#146C43; }
      .cat-row { display:flex; gap:10px; flex-wrap:wrap; align-items:center; }
      .cat-ln { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 0; border-top:1px solid #EFECE6; }
      .cat-mobile-list { display:none; flex-direction:column; }
      .cat-toast { position:fixed; bottom:84px; right:20px; z-index:10001; background:#141F1A; color:#F4F3EF; padding:12px 18px; border-radius:12px; font-size:13px; font-weight:600; box-shadow:0 10px 25px rgba(20,31,26,.22); opacity:0; transform:translateY(10px); pointer-events:none; transition:opacity .2s,transform .2s; }
      .cat-toast--visible { opacity:1; transform:translateY(0); }
      .cat-toast--error { background:#B93842; color:#FFFFFF; }

      /* Portal Modal Pop-up Tambah Layanan (mounted on document.body) */
      .cat-modal-overlay { position:fixed; inset:0; background:rgba(20,31,26,0.48); z-index:10000; display:none; align-items:center; justify-content:center; padding:16px; box-sizing:border-box; }
      .cat-modal-sheet { background:#FFFFFF; border:1px solid #E6E4DD; border-radius:20px; max-width:520px; width:100%; max-height:90dvh; overflow-y:auto; padding:24px; box-shadow:0 24px 48px -12px rgba(20,31,26,0.26); display:flex; flex-direction:column; gap:16px; box-sizing:border-box; animation:cat-pop-modal .24s cubic-bezier(0.22, 1, 0.36, 1) both; }
      .cat-modal-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; border-bottom:1px solid #EFECE6; padding-bottom:14px; }
      .cat-modal-head h3 { margin:0; font-family:'Fraunces',Georgia,serif; font-size:21px; font-weight:600; color:#141F1A; line-height:1.25; }
      .cat-modal-head p { margin:3px 0 0; font-size:12.5px; color:#5C6961; }
      .cat-modal-close { width:36px; height:36px; flex:0 0 36px; border-radius:10px; border:1px solid #E6E4DD; background:#F4F2EC; color:#414D46; display:inline-flex; align-items:center; justify-content:center; font-size:20px; line-height:1; cursor:pointer; transition:background-color .18s ease, color .18s ease; }
      .cat-modal-close:hover { background:#EAE6DC; color:#141F1A; }
      @keyframes cat-pop-modal { from { opacity:0; transform:translate3d(0, 10px, 0) scale(0.97); } to { opacity:1; transform:translate3d(0, 0, 0) scale(1); } }

      @media (max-width: 900px) {
        .cat-g2 { grid-template-columns:1fr; }
        .cat-fr { grid-template-columns:1fr; }
        .cat-desktop-table-wrap { display:none; }
        .cat-mobile-list { display:flex; }
        .cat-cd-controls { justify-content:flex-start; }
        .cat-input { font-size:16px; }
      }
    `;
    document.head.appendChild(style);
  }

  async function fetchCatalogData() {
    try {
      const headers = await getAuthHeaders();

      // 1. Prioritaskan load dari Supabase public.services (tabel asli 21 layanan)
      let dbServices = null;
      if (window.state?.services && Array.isArray(window.state.services) && window.state.services.length) {
        dbServices = window.state.services;
      } else if (typeof window.getSupabase === 'function') {
        try {
          const sb = await window.getSupabase();
          const { data } = await sb.from('services').select('*').order('id', { ascending: true });
          if (Array.isArray(data) && data.length) dbServices = data;
        } catch (_) {}
      }

      if (!dbServices || !dbServices.length) {
        try {
          const res = await fetch(`${SUPABASE_REST_SERVICES}?select=*&order=id.asc`, {
            headers: {
              apikey: SUPABASE_KEY,
              Authorization: `Bearer ${SUPABASE_KEY}`
            }
          });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data) && data.length) dbServices = data;
          }
        } catch (_) {}
      }

      if (dbServices && Array.isArray(dbServices) && dbServices.length) {
        catalogState.products = dbServices.map(mapDbServiceToProduct);
        if (!catalogState.products.some(p => p.id === catalogState.selectedProductId)) {
          catalogState.selectedProductId = catalogState.products[0].id;
        }
      }

      // 2. Fetch promo banners & sync logs
      const [bannerRes, syncRes] = await Promise.all([
        fetch(`${CATALOG_API}/api/promo/banner`).catch(() => null),
        fetch(`${CATALOG_API}/api/admin/sync/status`, { headers }).catch(() => null)
      ]);

      if (bannerRes && bannerRes.ok) {
        const bData = await bannerRes.json();
        catalogState.penawaranSpesialAktif = Boolean(bData.penawaran_spesial_aktif);
        if (bData.promo_judul) catalogState.promoJudul = bData.promo_judul;
        if (bData.promo_deadline && Number.isFinite(Date.parse(bData.promo_deadline))) {
          catalogState.promoDeadline = bData.promo_deadline;
        }
        if (bData.server_time && Number.isFinite(Date.parse(bData.server_time))) {
          catalogState.serverTimeOffsetMs = Date.parse(bData.server_time) - Date.now();
        }
        if (Array.isArray(bData.banners) && bData.banners.length) {
          const desk = bData.banners.find(b => !/mobile/i.test(b.judul || '') && b.urutan !== 1);
          const mob = bData.banners.find(b => /mobile/i.test(b.judul || '') || b.urutan === 1);
          catalogState.bannerUrl = desk?.gambar_url || '';
          catalogState.bannerMobileUrl = mob?.gambar_url || '';
          catalogState.bannerTitle = desk?.judul || bData.banners[0]?.judul || 'Gemini Pro 18 Bulan';
        }
      }

      if (syncRes && syncRes.ok) {
        const sData = await syncRes.json();
        if (Array.isArray(sData.logs)) {
          catalogState.syncLogs = sData.logs;
          if (sData.logs[0]?.waktu) catalogState.lastSyncTime = sData.logs[0].waktu;
        }
        if (sData.catalog_url) catalogState.catalogUrl = sData.catalog_url;
      }
    } catch (_) {
      // Fallback tetap menggunakan DEFAULT_PRODUCTS
    }
  }

  function getSelectedProduct() {
    return catalogState.products.find(p => p.id === catalogState.selectedProductId) || catalogState.products[0] || DEFAULT_PRODUCTS[0];
  }

  function renderIntegrationCardHtml() {
    const syncTimeText = catalogState.lastSyncTime
      ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(catalogState.lastSyncTime))
      : 'Baru saja tersinkron';

    const logsHtml = catalogState.syncLogs.length
      ? catalogState.syncLogs.slice(0, 5).map(log => `
          <div class="cat-ln" style="font-size:12px;">
            <div>
              <strong style="color:${log.status === 'success' ? '#0e8a5c' : '#be123c'}">${log.status === 'success' ? 'Berhasil' : 'Gagal'}</strong>
              <p style="margin:2px 0 0;color:#6b7785;">${escapeStr(log.pesan)}</p>
            </div>
            <small style="color:#6b7785;white-space:nowrap;">${new Intl.DateTimeFormat('id-ID', { timeStyle: 'short', dateStyle: 'short' }).format(new Date(log.waktu))}</small>
          </div>
        `).join('')
      : `<div class="cat-ln" style="font-size:12px;color:#6b7785;">Belum ada riwayat log sinkron.</div>`;

    return `
      <div class="cat-card" data-integration-card>
        <div class="cat-hd">
          <div>
            <h3>Integrasi Langsung</h3>
            <p>Perubahan produk, status aktif, dan banner tayang ke website katalog.</p>
          </div>
          <span class="cat-ok">Tersambung</span>
        </div>
        <div class="cat-ln">
          <div>
            <b>Sinkron otomatis</b>
            <p style="font-size:12px;color:#6b7785">Setiap simpan langsung tampil di katalog.</p>
          </div>
          <label class="cat-sw">
            <input type="checkbox" role="switch" aria-label="Sinkron otomatis" data-action="toggle-autosync" ${catalogState.autoSync ? 'checked' : ''}>
            <span></span>
          </label>
        </div>
        <div class="cat-ln">
          <div>
            <b>Sinkron terakhir</b>
            <p style="font-size:12px;color:#6b7785" data-sync-last-time>${escapeStr(syncTimeText)}</p>
          </div>
          <button type="button" class="cat-btn" data-action="sync-now">Sinkronkan Sekarang</button>
        </div>
        <div class="cat-ln">
          <div>
            <b>Situs tujuan</b>
            <p style="font-size:12px;color:#6b7785"><a href="${escapeStr(safeCatalogUrl(catalogState.catalogUrl))}" target="_blank" rel="noopener" style="color:#3b4ba8;text-decoration:none;font-weight:600;">${escapeStr(safeCatalogUrl(catalogState.catalogUrl))}</a></p>
          </div>
        </div>
        <div style="margin-top:4px;">
          <small style="font-size:11px;font-weight:700;color:#6b7785;letter-spacing:.05em;">RIWAYAT LOG SINKRON</small>
          ${logsHtml}
        </div>
      </div>
    `;
  }

  function startAdminCountdown(mount) {
    if (catalogState.countdownInterval) {
      clearInterval(catalogState.countdownInterval);
      catalogState.countdownInterval = null;
    }
    const cdWrap = mount.querySelector('#cat-admin-countdown');
    if (!cdWrap) return;

    function tick() {
      const targetMs = catalogState.promoDeadline && Number.isFinite(Date.parse(catalogState.promoDeadline))
        ? Date.parse(catalogState.promoDeadline)
        : (getServerNowMs() + 86400000);
      const diff = Math.max(0, targetMs - getServerNowMs());
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);

      const dEl = cdWrap.querySelector('[data-admin-cd="d"]');
      const hEl = cdWrap.querySelector('[data-admin-cd="h"]');
      const mEl = cdWrap.querySelector('[data-admin-cd="m"]');
      const sEl = cdWrap.querySelector('[data-admin-cd="s"]');
      if (dEl) dEl.textContent = String(d).padStart(2, '0');
      if (hEl) hEl.textContent = String(h).padStart(2, '0');
      if (mEl) mEl.textContent = String(m).padStart(2, '0');
      if (sEl) sEl.textContent = String(s).padStart(2, '0');
    }

    tick();
    catalogState.countdownInterval = setInterval(tick, 1000);
  }

  function isAddModalOpen() {
    const modal = document.getElementById('cat-modal-add-service');
    return Boolean(modal && modal.style.display === 'flex');
  }

  function ensureAddServiceModal() {
    let modal = document.getElementById('cat-modal-add-service');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'cat-modal-add-service';
      modal.className = 'cat-modal-overlay';
      modal.innerHTML = `
        <div class="cat-modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-add-title">
          <div class="cat-modal-head">
            <div>
              <h3 id="modal-add-title">Tambah Layanan Baru</h3>
              <p>Layanan jasa baru akan langsung tersimpan ke database.</p>
            </div>
            <button type="button" id="btn-close-modal-add" class="cat-modal-close" aria-label="Tutup modal">&times;</button>
          </div>
          <form id="form-modal-add-service" style="display:flex;flex-direction:column;gap:14px;">
            <label class="cat-label">Nama Layanan
              <input class="cat-input" id="modal-add-nama" placeholder="Contoh: Joki Analisis Data SPSS" required>
            </label>
            <div class="cat-fr">
              <label class="cat-label">Kategori
                <input class="cat-input" id="modal-add-kategori" placeholder="Akademik / Desain / dll." value="Akademik" required>
              </label>
              <label class="cat-label">Harga Dasar (Rp)
                <input class="cat-input" type="number" min="0" step="500" id="modal-add-harga" placeholder="Contoh: 50000" required>
              </label>
            </div>
            <div class="cat-fr">
              <label class="cat-label">Diskon (%)
                <input class="cat-input" type="number" min="0" max="100" step="1" id="modal-add-diskon" value="0">
              </label>
              <label class="cat-label">Kuota / Stok Layanan
                <input class="cat-input" type="text" id="modal-add-stok" value="Tidak terbatas" placeholder="Tidak terbatas">
              </label>
            </div>
            <label class="cat-label">Deskripsi Layanan &amp; Manfaat
              <textarea class="cat-input" id="modal-add-deskripsi" rows="3" placeholder="Jelaskan cakupan pengerjaan atau poin manfaat..."></textarea>
            </label>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0;">
              <div>
                <b style="font-size:13px;color:#141F1A;">Status Langsung Aktif</b>
                <p style="margin:2px 0 0;font-size:11.5px;color:#5C6961;">Layanan akan langsung aktif dan tayang di website katalog.</p>
              </div>
              <label class="cat-sw">
                <input type="checkbox" id="modal-add-active" checked>
                <span></span>
              </label>
            </div>
            <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:6px;">
              <button type="button" class="cat-btn" id="btn-cancel-modal-add">Batal</button>
              <button type="submit" class="cat-btn p" id="btn-submit-modal-add">Simpan Layanan</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(modal);
    } else if (modal.parentElement !== document.body && document.body) {
      document.body.appendChild(modal);
    }

    if (!modal.dataset.bound) {
      modal.dataset.bound = '1';
      const closeBtn = modal.querySelector('#btn-close-modal-add');
      const cancelBtn = modal.querySelector('#btn-cancel-modal-add');
      const form = modal.querySelector('#form-modal-add-service');

      closeBtn?.addEventListener('click', closeAddModal);
      cancelBtn?.addEventListener('click', closeAddModal);
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeAddModal();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isAddModalOpen()) {
          e.preventDefault();
          closeAddModal();
        }
      });

      form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = form.querySelector('#btn-submit-modal-add');
        const nama = (form.querySelector('#modal-add-nama')?.value || '').trim();
        const kategori = (form.querySelector('#modal-add-kategori')?.value || 'Akademik').trim();
        const harga = Math.max(0, parseInt(form.querySelector('#modal-add-harga')?.value || '0', 10) || 0);
        const diskon = Math.min(100, Math.max(0, parseInt(form.querySelector('#modal-add-diskon')?.value || '0', 10) || 0));
        const stokInput = (form.querySelector('#modal-add-stok')?.value || '').trim();
        const deskripsi = (form.querySelector('#modal-add-deskripsi')?.value || '').trim();
        const isActive = Boolean(form.querySelector('#modal-add-active')?.checked);

        if (!nama) {
          showCatalogToast('Nama layanan wajib diisi.', true);
          return;
        }

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Menyimpan...';
        }

        const parsedStok = parseStockInput(stokInput);
        const dbNumericStok = typeof parsedStok === 'number' ? parsedStok : null;

        const newServiceObj = {
          name: nama,
          description: deskripsi,
          price: harga,
          sale_percent: diskon,
          status: isActive ? 'active' : 'inactive',
          is_active: isActive,
          stok: dbNumericStok,
          slug: slugify(nama)
        };

        let createdId = Date.now();
        try {
          if (typeof window.getSupabase === 'function') {
            const sb = await window.getSupabase();
            const { data } = await sb.from('services').insert([newServiceObj]).select().single();
            if (data?.id) createdId = data.id;
          }
        } catch (_) {}

        const newProduct = {
          id: createdId,
          nama: nama,
          slug: slugify(nama),
          kategori: kategori,
          deskripsi: deskripsi,
          harga_dasar: harga,
          diskon_persen: diskon,
          stok: parsedStok,
          is_active: isActive,
          is_limited_edition: false,
          status: isActive ? 'active' : 'inactive'
        };

        catalogState.products.unshift(newProduct);
        catalogState.selectedProductId = createdId;

        if (window.state?.services && Array.isArray(window.state.services)) {
          window.state.services.unshift({
            id: createdId,
            ...newServiceObj
          });
        }

        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Simpan Layanan';
        }
        broadcastCatalogChange();
        closeAddModal();
        showCatalogToast(`Layanan "${nama}" berhasil ditambahkan!`);
        renderAllViews({ force: true });
      });
    }

    return modal;
  }

  function openAddModal() {
    const modal = ensureAddServiceModal();
    modal.style.display = 'flex';
    const inputNama = modal.querySelector('#modal-add-nama');
    if (inputNama) inputNama.focus();
  }

  function closeAddModal() {
    const modal = document.getElementById('cat-modal-add-service');
    if (!modal) return;
    modal.style.display = 'none';
    const form = modal.querySelector('#form-modal-add-service');
    if (form) form.reset();
  }

  function renderAllViews(options = {}) {
    injectStyles();
    ensureAddServiceModal();

    // Hitung layanan aktif dari data riil (is_active !== false)
    const activeCount = catalogState.products.filter(p => p.is_active !== false && p.status !== 'inactive').length;
    const discountCount = catalogState.products.filter(p => (p.diskon_persen || 0) > 0).length;

    // Sinkronkan ke card Ringkasan Produk di bagian atas
    const oldActiveEl = document.getElementById('prod-active-count');
    const oldDiscEl = document.getElementById('prod-discount-count');
    const oldBannerEl = document.getElementById('prod-banner-status');
    if (oldActiveEl) oldActiveEl.textContent = String(activeCount);
    if (oldDiscEl) oldDiscEl.textContent = String(discountCount);
    if (oldBannerEl) {
      oldBannerEl.textContent = catalogState.penawaranSpesialAktif
        ? 'Banner promo sedang aktif'
        : 'Banner promo tidak aktif';
    }

    let mount = document.getElementById('catalog-workplace-mount');
    const oldMenu = document.getElementById('product-menu-section');
    const viewProducts = document.getElementById('view-products');
    if (!mount && (oldMenu || viewProducts)) {
      mount = document.createElement('div');
      mount.id = 'catalog-workplace-mount';
      mount.className = 'cat-admin-wrap';
      mount.style.marginTop = '20px';
      if (oldMenu) {
        oldMenu.appendChild(mount);
      } else if (viewProducts) {
        viewProducts.appendChild(mount);
      }
    }

    // Do not wipe DOM during background polling while add-service modal is open or user is typing in a field
    const activeEl = document.activeElement;
    const editingInsideMount = Boolean(
      mount && activeEl && mount.contains(activeEl) && /^(INPUT|TEXTAREA|SELECT)$/.test(activeEl.tagName || '')
    );
    if (!options.force && (isAddModalOpen() || editingInsideMount)) {
      return;
    }

    if (mount) {
      const sel = getSelectedProduct();
      const role = getCurrentRole();
      const isWorker = role !== 'admin';
      const hargaAkhir = Math.round((sel.harga_dasar || 0) * (1 - (sel.diskon_persen || 0) / 100));

      const tableRowsHtml = catalogState.products.map(p => {
        const finalPrice = Math.round((p.harga_dasar || 0) * (1 - (p.diskon_persen || 0) / 100));
        const isSelected = p.id === sel.id;

        // Tampilan kuota/stok: tampilkan "Tidak terbatas" jika kuota unlimited meskipun badge Limited Edition aktif
        const stockCellHtml = renderStockCellHtml(p);

        return `
          <tr class="clickable-row ${isSelected ? 'selected-row' : ''}" data-select-product="${escapeStr(p.id)}">
            <td>
              <b>${escapeStr(p.nama)}</b>
              ${p.is_limited_edition ? `<div style="margin-top:2px;"><span class="cat-lb">LIMITED EDITION</span></div>` : ''}
            </td>
            <td>
              <span style="font-size:12px;color:#6b7785;background:#f1f5f9;padding:2px 8px;border-radius:6px;">${escapeStr(p.kategori || 'Akademik')}</span>
            </td>
            <td>${stockCellHtml}</td>
            <td>
              <b>${formatIdr(finalPrice)}</b>
              ${p.diskon_persen > 0 ? `<br><small style="color:#6b7785;text-decoration:line-through;">${formatIdr(p.harga_dasar)}</small>` : ''}
            </td>
            <td onclick="event.stopPropagation()">
              <label class="cat-sw">
                <input type="checkbox" role="switch" aria-label="Aktifkan ${escapeStr(p.nama)}" data-toggle-product="${escapeStr(p.id)}" ${p.is_active ? 'checked' : ''} ${isWorker ? 'disabled' : ''}>
                <span></span>
              </label>
            </td>
          </tr>
        `;
      }).join('');

      const mobileRowsHtml = catalogState.products.map(p => {
        const finalPrice = Math.round((p.harga_dasar || 0) * (1 - (p.diskon_persen || 0) / 100));
        const isSelected = p.id === sel.id;
        const kuotaText = formatMobileKuotaText(p);

        return `
          <div class="cat-ln ${isSelected ? 'selected-row' : ''}" style="min-height:56px;cursor:pointer;padding:12px 10px;border-bottom:1px solid #f1f5f9;" data-select-product="${escapeStr(p.id)}">
            <div>
              <b style="font-size:14px;color:#1b2430;">${escapeStr(p.nama)}</b>
              ${p.is_limited_edition ? `<div style="margin:2px 0;"><span class="cat-lb">LIMITED EDITION</span></div>` : ''}
              <p style="font-size:12px;color:#6b7785;margin:2px 0 0;">${escapeStr(p.kategori || 'Akademik')} · ${kuotaText} · ${formatIdr(finalPrice)}</p>
            </div>
            <label class="cat-sw" onclick="event.stopPropagation()">
              <input type="checkbox" role="switch" aria-label="Aktifkan ${escapeStr(p.nama)}" data-toggle-product="${escapeStr(p.id)}" ${p.is_active ? 'checked' : ''} ${isWorker ? 'disabled' : ''}>
              <span></span>
            </label>
          </div>
        `;
      }).join('');

      const activeLimitedProd = catalogState.products.find(p => p.is_limited_edition && p.is_active !== false);
      const specialProd = activeLimitedProd || catalogState.products.find(p => p.slug === 'gemini-pro-18-bulan') || catalogState.products.find(p => p.is_limited_edition) || catalogState.products[0];
      const rawTitle = specialProd?.nama || catalogState.bannerTitle || catalogState.promoJudul || 'Penawaran Spesial';
      const offerText = rawTitle.replace(/\s+\d+\s+Bulan$/i, '') || rawTitle;
      const featuredNoticeHtml = activeLimitedProd
        ? `<div style="background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;border-radius:10px;padding:9px 12px;font-size:12px;">Produk unggulan aktif di banner: <b>${escapeStr(activeLimitedProd.nama)}</b> (Limited Edition aktif).</div>`
        : `<div style="background:#FEF3C7;border:1px solid #FCD34D;color:#92400E;border-radius:10px;padding:9px 12px;font-size:12px;">Belum ada layanan aktif dengan <b>Badge Limited Edition</b>. Aktifkan saklar <b>Badge Limited Edition</b> pada salah satu layanan aktif agar banner tampil di katalog.</div>`;

      const hasBannerUrl = Boolean(catalogState.bannerUrl);
      const hasMobileBannerUrl = Boolean(catalogState.bannerMobileUrl);

      const desktopStyle = hasBannerUrl
        ? `background-image:url('${escapeStr(catalogState.bannerUrl)}'); background-size:cover; background-position:center;`
        : '';
      const mobileStyle = hasMobileBannerUrl
        ? `background-image:url('${escapeStr(catalogState.bannerMobileUrl)}'); background-size:cover; background-position:center;`
        : '';

      mount.innerHTML = `
        <!-- Card Penawaran Spesial (Mockup Light Mode #fff8e6) -->
        <div class="cat-card sp" style="background:#fff8e6;border:1px solid #f6d98a;border-radius:12px;padding:1rem 1.25rem;display:flex;flex-direction:column;gap:14px;font-family:'Plus Jakarta Sans',system-ui,sans-serif;color:#1b2430">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
            <div>
              <p style="font-size:16px;font-weight:700;margin:0;color:#1b2430">Penawaran Spesial</p>
              <p style="font-size:13px;color:#6b7785;margin:2px 0 0">Tampilkan atau sembunyikan banner Promo Terbatas di katalog.</p>
            </div>
            <label class="cat-sw">
              <input type="checkbox" role="switch" aria-label="Penawaran Spesial aktif" id="cat-toggle-special-offer" ${catalogState.penawaranSpesialAktif ? 'checked' : ''} ${isWorker ? 'disabled' : ''}>
              <span></span>
            </label>
          </div>
          ${featuredNoticeHtml}

          <!-- Fitur Hitung Mundur Promo Tetap Dipertahankan (Waktu Server) -->
          <div class="cat-cd-wrap" id="cat-admin-countdown" style="background:#fff;border:1px solid #f2d279;border-radius:12px;padding:14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px">
            <div>
              <b style="font-size:13px;display:block;color:#1b2430;">Hitung Mundur Promo (Waktu Server)</b>
              <p style="margin:2px 0 8px;font-size:12px;color:#6b7785;">Sisa waktu tayang di halaman Harga &amp; Layanan:</p>
              <div class="cat-cd-boxes" aria-label="Hitung mundur promo">
                <div class="cat-cd-box"><b data-admin-cd="d">01</b><small>Hari</small></div>
                <div class="cat-cd-box"><b data-admin-cd="h">03</b><small>Jam</small></div>
                <div class="cat-cd-box"><b data-admin-cd="m">17</b><small>Menit</small></div>
                <div class="cat-cd-box"><b data-admin-cd="s">25</b><small>Detik</small></div>
              </div>
            </div>
            <div class="cat-cd-controls">
              <label class="cat-label" style="min-width:210px;flex:1;">Batas akhir hitung mundur
                <input type="datetime-local" class="cat-input" id="cat-promo-deadline-input" value="${escapeStr(toDatetimeLocalValue(catalogState.promoDeadline))}" ${isWorker ? 'disabled' : ''}>
              </label>
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-self:flex-end;padding-bottom:4px;">
                <button type="button" class="cat-preset-btn" data-preset-days="1" ${isWorker ? 'disabled' : ''}>+1 Hari</button>
                <button type="button" class="cat-preset-btn" data-preset-days="3" ${isWorker ? 'disabled' : ''}>+3 Hari</button>
                <button type="button" class="cat-preset-btn" data-preset-days="7" ${isWorker ? 'disabled' : ''}>+7 Hari</button>
              </div>
            </div>
          </div>

          <!-- Banner Preview Box: Desktop 1:1 & Mobile 16:9 Sesuai Mockup -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;align-items:start">
            <div style="display:flex;flex-direction:column;gap:8px">
              <p style="font-size:13px;font-weight:600;margin:0;color:#1b2430">Desktop (1:1)</p>
              <div id="cat-banner-preview-desktop" style="aspect-ratio:1/1;border-radius:10px;background:linear-gradient(135deg,#1b3b8f,#6a4bd8 55%,#1fd18b);display:flex;align-items:center;justify-content:center;color:#fff;font-size:18px;font-weight:700;text-align:center;padding:12px;background-size:cover;background-position:center;${desktopStyle}">
                ${hasBannerUrl ? '' : escapeStr(offerText)}
              </div>
              <p style="font-size:12px;color:#6b7785;margin:0">Min. 1080 × 1080 px · JPG, PNG, WebP · maks 2 MB</p>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px">
              <p style="font-size:13px;font-weight:600;margin:0;color:#1b2430">Mobile (16:9)</p>
              <div id="cat-banner-preview-mobile" style="aspect-ratio:16/9;border-radius:10px;background:linear-gradient(135deg,#1b3b8f,#6a4bd8 55%,#1fd18b);display:flex;align-items:center;justify-content:center;color:#fff;font-size:16px;font-weight:600;text-align:center;padding:12px;background-size:cover;background-position:center;${mobileStyle}">
                ${hasMobileBannerUrl ? '' : escapeStr(offerText)}
              </div>
              <p style="font-size:12px;color:#6b7785;margin:0">Min. 1280 × 720 px · JPG, PNG, WebP · maks 2 MB</p>
            </div>
          </div>

          <!-- Buttons Banner -->
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input type="file" id="cat-banner-file-input" accept="image/jpeg,image/png,image/webp" hidden>
            <input type="file" id="cat-banner-mobile-file-input" accept="image/jpeg,image/png,image/webp" hidden>
            <button type="button" class="cat-btn y" id="cat-btn-pick-banner" ${isWorker ? 'disabled' : ''}>Unggah banner desktop</button>
            <button type="button" class="cat-btn y" id="cat-btn-pick-banner-mobile" ${isWorker ? 'disabled' : ''}>Unggah banner mobile</button>
            <button type="button" class="cat-btn" id="cat-btn-preview-catalog">Pratinjau</button>
            <button type="button" class="cat-btn p" id="cat-btn-save-banner" ${isWorker ? 'disabled' : ''}>Simpan &amp; tayangkan</button>
            ${(hasBannerUrl || hasMobileBannerUrl) && !isWorker ? `<button type="button" class="cat-btn danger" id="cat-btn-remove-banner">Hapus Pratinjau Banner</button>` : ''}
          </div>
        </div>

        <!-- Bagian Tabel Layanan & Form Edit -->
        <div class="cat-g2">
          <div class="cat-card">
            <div class="cat-hd">
              <div>
                <h3>Detail Layanan &amp; Produk</h3>
                <p>Total ${catalogState.products.length} layanan terdaftar (${activeCount} aktif)</p>
              </div>
              ${!isWorker ? `<button type="button" class="cat-btn p" id="cat-btn-add-product" style="font-weight:700;">+ Tambah Layanan</button>` : ''}
            </div>
            <div class="cat-desktop-table-wrap">
              <table class="cat-table">
                <thead>
                  <tr>
                    <th>LAYANAN</th>
                    <th>KATEGORI</th>
                    <th>KUOTA / STOK</th>
                    <th>HARGA</th>
                    <th>AKTIF</th>
                  </tr>
                </thead>
                <tbody>${tableRowsHtml}</tbody>
              </table>
            </div>
            <div class="cat-mobile-list">${mobileRowsHtml}</div>
          </div>

          <!-- Panel Edit Layanan Terpilih -->
          <form class="cat-card" id="cat-product-edit-form">
            <div class="cat-hd">
              <div>
                <h3>Edit: ${escapeStr(sel.nama)}</h3>
                <p>
                  ${sel.is_limited_edition ? '<span class="cat-lb">LIMITED EDITION</span>' : `<span style="font-size:12px;color:#6b7785;">Harga tayang: ${formatIdr(hargaAkhir)}</span>`}
                </p>
              </div>
              <label class="cat-sw">
                <input type="checkbox" role="switch" aria-label="Layanan aktif" id="cat-form-active" ${sel.is_active ? 'checked' : ''} ${isWorker ? 'disabled' : ''}>
                <span></span>
              </label>
            </div>

            <div class="cat-fr">
              <label class="cat-label">Nama layanan
                <input class="cat-input" id="cat-form-nama" value="${escapeStr(sel.nama)}" required ${isWorker ? 'disabled' : ''}>
              </label>
              <label class="cat-label">Kategori
                <input class="cat-input" id="cat-form-kategori" value="${escapeStr(sel.kategori || 'Akademik')}" required ${isWorker ? 'disabled' : ''}>
              </label>
            </div>

            <div class="cat-fr">
              <label class="cat-label">Harga dasar (Rp)
                <input class="cat-input" type="number" min="0" step="500" id="cat-form-harga" value="${escapeStr(sel.harga_dasar)}" required>
              </label>
              <label class="cat-label">Diskon (%)
                <input class="cat-input" type="number" min="0" max="100" step="1" id="cat-form-diskon" value="${escapeStr(sel.diskon_persen || 0)}" ${isWorker ? 'disabled' : ''}>
              </label>
            </div>

            <label class="cat-label">Kuota / Stok Layanan
              <input class="cat-input" type="text" id="cat-form-stok" value="${escapeStr(formatStockInputValue(sel.stok))}" placeholder="Tidak terbatas">
              <small style="color:#6b7785;font-size:11px;margin-top:2px;display:block;">Untuk penjualan jasa on-demand, isi <b>Tidak terbatas</b> (bisa ditulis teks tanpa nomor).</small>
            </label>

            <label class="cat-label">Deskripsi &amp; manfaat
              <input class="cat-input" id="cat-form-deskripsi" value="${escapeStr(sel.deskripsi || '')}" placeholder="Pisahkan poin manfaat dengan koma" ${isWorker ? 'disabled' : ''}>
            </label>

            <div class="cat-ln" style="padding:6px 0;">
              <div>
                <b style="font-size:13px;">Badge Limited Edition</b>
                <p style="font-size:11px;color:#6b7785;">Tampilkan badge khusus terpisah dari judul</p>
              </div>
              <label class="cat-sw">
                <input type="checkbox" role="switch" aria-label="Limited Edition" id="cat-form-limited" ${sel.is_limited_edition ? 'checked' : ''} ${isWorker ? 'disabled' : ''}>
                <span></span>
              </label>
            </div>

            <div class="cat-row">
              <button type="submit" class="cat-btn p">Simpan Perubahan</button>
              ${!isWorker && catalogState.products.length > 1 ? `<button type="button" class="cat-btn danger" id="cat-btn-delete-product" style="margin-left:auto;">Hapus Layanan</button>` : ''}
            </div>
          </form>
        </div>

        ${renderIntegrationCardHtml()}
      `;

      bindMountEvents(mount);
      startAdminCountdown(mount);
    }

    // Render inside dedicated #view-integration if present
    const viewIntegration = document.getElementById('view-integration');
    if (viewIntegration) {
      viewIntegration.innerHTML = `<div class="cat-admin-wrap">${renderIntegrationCardHtml()}</div>`;
      bindIntegrationEvents(viewIntegration);
    }
  }

  function bindIntegrationEvents(root) {
    const syncBtn = root.querySelector('[data-action="sync-now"]');
    if (syncBtn) {
      syncBtn.addEventListener('click', async () => {
        syncBtn.disabled = true;
        syncBtn.textContent = 'Menyinkronkan...';
        try {
          const headers = await getAuthHeaders();
          const res = await fetch(`${CATALOG_API}/api/admin/sync`, { method: 'POST', headers }).catch(() => null);
          const nowIso = new Date().toISOString();
          catalogState.lastSyncTime = nowIso;
          catalogState.syncLogs.unshift({
            id: String(Date.now()),
            waktu: nowIso,
            status: 'success',
            pesan: `Sinkron ke katalog selesai (${catalogState.products.filter(p => p.is_active).length} layanan aktif).`
          });
          if (res && res.ok) {
            showCatalogToast('Katalog berhasil disinkronkan!');
          } else {
            showCatalogToast('Sinkron lokal berhasil dicatat.');
          }
          broadcastCatalogChange();
          renderAllViews();
        } catch (_) {
          showCatalogToast('Gagal menghubungi server sinkronisasi.', true);
        } finally {
          syncBtn.disabled = false;
          syncBtn.textContent = 'Sinkronkan Sekarang';
        }
      });
    }

    const autoSyncToggle = root.querySelector('[data-action="toggle-autosync"]');
    if (autoSyncToggle) {
      autoSyncToggle.addEventListener('change', () => {
        catalogState.autoSync = autoSyncToggle.checked;
        showCatalogToast(catalogState.autoSync ? 'Sinkron otomatis diaktifkan.' : 'Sinkron otomatis dimatikan.');
      });
    }
  }

  function broadcastCatalogChange() {
    try {
      localStorage.setItem('jokiin_catalog_cache', JSON.stringify({
        updatedAt: Date.now(),
        penawaran_spesial_aktif: catalogState.penawaranSpesialAktif,
        promo_deadline: catalogState.promoDeadline,
        promo_judul: catalogState.promoJudul,
        bannerTitle: catalogState.bannerTitle,
        bannerUrl: catalogState.bannerUrl,
        bannerMobileUrl: catalogState.bannerMobileUrl,
        products: catalogState.products
      }));
    } catch (_) {}
  }

  function bindMountEvents(mount) {
    bindIntegrationEvents(mount);

    // Countdown deadline input & preset buttons
    const deadlineInput = mount.querySelector('#cat-promo-deadline-input');
    if (deadlineInput) {
      deadlineInput.addEventListener('change', () => {
        const parsed = Date.parse(deadlineInput.value);
        if (Number.isFinite(parsed)) {
          catalogState.promoDeadline = new Date(parsed).toISOString();
          broadcastCatalogChange();
          startAdminCountdown(mount);
        }
      });
    }

    mount.querySelectorAll('[data-preset-days]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const days = Number(btn.getAttribute('data-preset-days')) || 1;
        const newTarget = new Date(getServerNowMs() + days * 86400000);
        catalogState.promoDeadline = newTarget.toISOString();
        if (deadlineInput) deadlineInput.value = toDatetimeLocalValue(catalogState.promoDeadline);
        broadcastCatalogChange();
        startAdminCountdown(mount);
        try {
          const authHeaders = await getAuthHeaders();
          await fetch(`${CATALOG_API}/api/admin/promo/penawaran-spesial`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              aktif: catalogState.penawaranSpesialAktif,
              promo_deadline: catalogState.promoDeadline
            })
          });
        } catch (_) {}
        showCatalogToast(`Hitung mundur diatur ke +${days} hari dari sekarang!`);
      });
    });

    // Select service row to edit
    mount.querySelectorAll('[data-select-product]').forEach(row => {
      row.addEventListener('click', () => {
        const pid = row.getAttribute('data-select-product');
        catalogState.selectedProductId = isNaN(Number(pid)) ? pid : Number(pid);
        renderAllViews({ force: true });
      });
    });

    // Toggle product active switch with live Supabase update
    mount.querySelectorAll('[data-toggle-product]').forEach(input => {
      input.addEventListener('change', async () => {
        const rawPid = input.getAttribute('data-toggle-product');
        const pid = isNaN(Number(rawPid)) ? rawPid : Number(rawPid);
        const prod = catalogState.products.find(p => p.id === pid || String(p.id) === String(pid));
        if (!prod) return;

        if (!input.checked) {
          const confirmed = await askConfirm(
            'Nonaktifkan Layanan?',
            `Layanan "${prod.nama}" akan dinonaktifkan dari katalog website.`
          );
          if (!confirmed) {
            input.checked = true;
            return;
          }
        }

        const nextStatus = input.checked ? 'active' : 'inactive';
        prod.is_active = input.checked;
        prod.status = nextStatus;

        // Update in Supabase public.services directly
        try {
          if (typeof window.getSupabase === 'function') {
            const sb = await window.getSupabase();
            await sb.from('services').update({
              status: nextStatus,
              is_active: input.checked
            }).eq('id', pid);

            await sb.from('products').update({
              is_active: input.checked
            }).eq('slug', prod.slug || slugify(prod.nama));

            if (prod.is_limited_edition || prod.slug === 'gemini-pro-18-bulan' || pid === 21) {
              if (!input.checked) {
                catalogState.penawaranSpesialAktif = false;
                await sb.from('promo_settings').update({
                  value: 'false',
                  updated_at: new Date().toISOString()
                }).eq('key', 'penawaran_spesial_aktif');
              }
            }
          }
        } catch (_) {}

        // Sinkronkan ke window.state.services di app.js
        if (window.state?.services && Array.isArray(window.state.services)) {
          const match = window.state.services.find(s => s.id === pid || String(s.id) === String(pid));
          if (match) {
            match.status = nextStatus;
            match.is_active = input.checked;
          }
        }

        broadcastCatalogChange();
        showCatalogToast(`Status "${prod.nama}" diperbarui (${input.checked ? 'Aktif' : 'Nonaktif'}).`);
        renderAllViews();
      });
    });

    // Special offer toggle
    const specialToggle = mount.querySelector('#cat-toggle-special-offer');
    if (specialToggle) {
      specialToggle.addEventListener('change', async () => {
        if (!specialToggle.checked) {
          const ok = await askConfirm(
            'Sembunyikan Penawaran Spesial?',
            'Banner di paling atas katalog akan langsung hilang tanpa menghapus gambarnya.'
          );
          if (!ok) {
            specialToggle.checked = true;
            return;
          }
        }
        const prevAktif = catalogState.penawaranSpesialAktif;
        const nextAktif = specialToggle.checked;
        catalogState.penawaranSpesialAktif = nextAktif;

        try {
          const headers = { 'Content-Type': 'application/json', ...(await getAuthHeaders()) };
          const res = await fetch(`${CATALOG_API}/api/admin/promo/penawaran-spesial`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              aktif: nextAktif,
              promo_deadline: catalogState.promoDeadline
            })
          });
          if (!res.ok) {
            const errJson = await res.json().catch(() => ({}));
            throw new Error(errJson?.error || `Server error (${res.status})`);
          }
          broadcastCatalogChange();
          const hasActiveLimited = catalogState.products.some(p => p.is_limited_edition && p.is_active !== false);
          if (nextAktif && !hasActiveLimited) {
            showCatalogToast('Penawaran Spesial diaktifkan, tetapi aktifkan minimal 1 layanan Limited Edition agar tampil di katalog.');
          } else {
            showCatalogToast(nextAktif
              ? 'Banner Penawaran Spesial diaktifkan!'
              : 'Banner Penawaran Spesial disembunyikan.');
          }
        } catch (err) {
          catalogState.penawaranSpesialAktif = prevAktif;
          specialToggle.checked = prevAktif;
          showCatalogToast(`Gagal mengubah Penawaran Spesial: ${err?.message || 'Coba lagi.'}`, true);
        }
        renderAllViews();
      });
    }

    // Banner file upload (desktop & mobile pickers + drag & drop)
    const fileInput = mount.querySelector('#cat-banner-file-input');
    const mobileFileInput = mount.querySelector('#cat-banner-mobile-file-input');
    const pickBtn = mount.querySelector('#cat-btn-pick-banner');
    const pickMobileBtn = mount.querySelector('#cat-btn-pick-banner-mobile');
    const desktopPreview = mount.querySelector('#cat-banner-preview-desktop');
    const mobilePreview = mount.querySelector('#cat-banner-preview-mobile');

    function handleBannerFile(file, type = 'desktop') {
      if (!file) return;
      const allowed = ['image/jpeg', 'image/png', 'image/webp'];
      if (!allowed.includes(file.type)) {
        showCatalogToast('Format gambar harus JPG, PNG, atau WebP.', true);
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        showCatalogToast('Ukuran gambar maksimal 2 MB.', true);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (type === 'mobile') {
          catalogState.pendingBannerMobileFile = file;
          catalogState.bannerMobileUrl = String(reader.result || '');
          showCatalogToast('Pratinjau banner mobile siap. Klik "Simpan & tayangkan".');
        } else {
          catalogState.pendingBannerFile = file;
          catalogState.bannerUrl = String(reader.result || '');
          showCatalogToast('Pratinjau banner desktop siap. Klik "Simpan & tayangkan".');
        }
        renderAllViews();
      };
      reader.readAsDataURL(file);
    }

    if (pickBtn && fileInput) {
      pickBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => handleBannerFile(fileInput.files?.[0], 'desktop'));
    }
    if (pickMobileBtn && mobileFileInput) {
      pickMobileBtn.addEventListener('click', () => mobileFileInput.click());
      mobileFileInput.addEventListener('change', () => handleBannerFile(mobileFileInput.files?.[0], 'mobile'));
    }

    [
      { el: desktopPreview, type: 'desktop' },
      { el: mobilePreview, type: 'mobile' }
    ].forEach(({ el, type }) => {
      if (!el) return;
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.style.filter = 'brightness(1.15)'; });
      el.addEventListener('dragleave', () => { el.style.filter = ''; });
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.style.filter = '';
        handleBannerFile(e.dataTransfer?.files?.[0], type);
      });
    });

    // Save & publish banner
    const saveBannerBtn = mount.querySelector('#cat-btn-save-banner');
    if (saveBannerBtn) {
      saveBannerBtn.addEventListener('click', async () => {
        saveBannerBtn.disabled = true;
        saveBannerBtn.textContent = 'Menyimpan...';
        try {
          const authHeaders = await getAuthHeaders();
          const activeLimited = catalogState.products.find(p => p.is_limited_edition && p.is_active !== false);
          const effectiveTitle = activeLimited?.nama || catalogState.bannerTitle || 'Gemini Pro 18 Bulan';
          catalogState.bannerTitle = effectiveTitle;

          if (catalogState.pendingBannerFile) {
            const fd = new FormData();
            fd.append('file', catalogState.pendingBannerFile);
            fd.append('judul', effectiveTitle);
            const upRes = await fetch(`${CATALOG_API}/api/admin/promo/banner/upload`, {
              method: 'POST',
              headers: authHeaders,
              body: fd
            });
            const upData = await upRes.json().catch(() => ({}));
            if (!upRes.ok) throw new Error(upData?.error || 'Upload banner desktop gagal.');
            if (upData.url) catalogState.bannerUrl = upData.url;
            catalogState.pendingBannerFile = null;
          }
          if (catalogState.pendingBannerMobileFile) {
            const fdMobile = new FormData();
            fdMobile.append('file', catalogState.pendingBannerMobileFile);
            fdMobile.append('judul', `${effectiveTitle} (Mobile)`);
            const upResM = await fetch(`${CATALOG_API}/api/admin/promo/banner/upload`, {
              method: 'POST',
              headers: authHeaders,
              body: fdMobile
            });
            const upDataM = await upResM.json().catch(() => ({}));
            if (!upResM.ok) throw new Error(upDataM?.error || 'Upload banner mobile gagal.');
            if (upDataM.url) catalogState.bannerMobileUrl = upDataM.url;
            catalogState.pendingBannerMobileFile = null;
          }
          const patchRes = await fetch(`${CATALOG_API}/api/admin/promo/penawaran-spesial`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              aktif: catalogState.penawaranSpesialAktif,
              promo_deadline: catalogState.promoDeadline
            })
          });
          if (!patchRes.ok) {
            const patchErr = await patchRes.json().catch(() => ({}));
            throw new Error(patchErr?.error || 'Gagal menyimpan pengaturan Penawaran Spesial.');
          }

          broadcastCatalogChange();
          renderAllViews();
          if (catalogState.penawaranSpesialAktif && !activeLimited) {
            showCatalogToast('Banner tersimpan, tetapi aktifkan minimal 1 layanan Limited Edition agar tampil di katalog.');
          } else {
            showCatalogToast('Banner promo berhasil disimpan dan ditayangkan!');
          }
        } catch (err) {
          showCatalogToast(err?.message || 'Gagal menyimpan banner.', true);
        } finally {
          saveBannerBtn.disabled = false;
          saveBannerBtn.textContent = 'Simpan & tayangkan';
        }
      });
    }

    // Remove banner preview
    const removeBannerBtn = mount.querySelector('#cat-btn-remove-banner');
    if (removeBannerBtn) {
      removeBannerBtn.addEventListener('click', async () => {
        const confirmed = await askConfirm(
          'Hapus Banner?',
          'Gambar banner pratinjau akan dihapus.'
        );
        if (!confirmed) return;
        try {
          if (typeof window.getSupabase === 'function') {
            const sb = await window.getSupabase();
            await sb.from('promo_banners').update({ is_active: false }).eq('is_active', true);
          }
        } catch (_) {}
        catalogState.bannerUrl = '';
        catalogState.bannerMobileUrl = '';
        catalogState.pendingBannerFile = null;
        catalogState.pendingBannerMobileFile = null;
        broadcastCatalogChange();
        renderAllViews();
        showCatalogToast('Gambar banner dihapus.');
      });
    }

    // Preview catalog button
    const previewBtn = mount.querySelector('#cat-btn-preview-catalog');
    if (previewBtn) {
      previewBtn.addEventListener('click', () => {
        const base = safeCatalogUrl(catalogState.catalogUrl).replace(/\/+$/, '');
        window.open(`${base}/prices`, '_blank', 'noopener');
      });
    }

    // Bind + Tambah Layanan button to persistent document.body portal modal
    const addProdBtn = mount.querySelector('#cat-btn-add-product');
    if (addProdBtn) {
      addProdBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openAddModal();
      });
    }

    // ── FORM EDIT LAYANAN (Panel Kanan) ──
    const editForm = mount.querySelector('#cat-product-edit-form');
    if (editForm) {
      editForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const sel = getSelectedProduct();
        const namaInput = editForm.querySelector('#cat-form-nama');
        const kategoriInput = editForm.querySelector('#cat-form-kategori');
        const nama = namaInput ? namaInput.value.trim() : sel.nama;
        const kategori = kategoriInput ? kategoriInput.value.trim() : sel.kategori;
        const harga = Math.max(0, parseInt(editForm.querySelector('#cat-form-harga')?.value || '0', 10) || 0);
        const diskon = Math.min(100, Math.max(0, parseInt(editForm.querySelector('#cat-form-diskon')?.value || '0', 10) || 0));
        const stokRaw = (editForm.querySelector('#cat-form-stok')?.value || '').trim();
        const deskripsi = (editForm.querySelector('#cat-form-deskripsi')?.value || '').trim();
        const isLimited = Boolean(editForm.querySelector('#cat-form-limited')?.checked);
        const isActive = Boolean(editForm.querySelector('#cat-form-active')?.checked);

        if (!nama) {
          showCatalogToast('Nama layanan wajib diisi.', true);
          return;
        }

        const parsedStok = parseStockInput(stokRaw);
        const dbNumericStok = typeof parsedStok === 'number' ? parsedStok : null;

        const updatedData = {
          nama,
          kategori: kategori || 'Akademik',
          deskripsi,
          harga_dasar: harga,
          diskon_persen: diskon,
          stok: parsedStok,
          is_active: isActive,
          is_limited_edition: isLimited,
          status: isActive ? 'active' : 'inactive'
        };

        Object.assign(sel, updatedData);

        // Update ke database Supabase
        try {
          if (typeof window.getSupabase === 'function') {
            const sb = await window.getSupabase();
            const { error: svcErr } = await sb.from('services').update({
              name: nama,
              description: deskripsi,
              price: harga,
              sale_percent: diskon,
              status: isActive ? 'active' : 'inactive',
              is_active: isActive,
              stok: dbNumericStok,
              sale_label: isLimited ? 'LIMITED EDITION' : null
            }).eq('id', sel.id);
            if (svcErr) throw new Error(svcErr.message || 'Gagal menyimpan layanan.');

            try {
              const slugVal = sel.slug || slugify(nama);
              const prodUpdateQuery = sb.from('products').update({
                nama,
                deskripsi,
                harga_dasar: harga,
                diskon_persen: diskon,
                stok: typeof dbNumericStok === 'number' ? dbNumericStok : 0,
                is_active: isActive,
                is_limited_edition: isLimited
              }).eq('slug', slugVal);
              const prodUpdateRes = typeof prodUpdateQuery?.select === 'function'
                ? await prodUpdateQuery.select('id')
                : await prodUpdateQuery;

              if (isLimited && Array.isArray(prodUpdateRes?.data) && prodUpdateRes.data.length === 0) {
                await sb.from('products').insert([{
                  nama,
                  slug: slugVal,
                  kategori: kategori || 'Akademik',
                  deskripsi,
                  harga_dasar: harga,
                  diskon_persen: diskon,
                  stok: typeof dbNumericStok === 'number' ? dbNumericStok : 0,
                  is_active: isActive,
                  is_limited_edition: true
                }]);
              }
            } catch (_) {}

            if (isLimited || sel.slug === 'gemini-pro-18-bulan' || sel.id === 21) {
              if (!isActive) {
                catalogState.penawaranSpesialAktif = false;
                await sb.from('promo_settings').update({
                  value: 'false',
                  updated_at: new Date().toISOString()
                }).eq('key', 'penawaran_spesial_aktif');
              }
            }
          }
        } catch (err) {
          showCatalogToast(`Gagal menyimpan perubahan: ${err?.message || 'Coba lagi.'}`, true);
          return;
        }

        // Sinkronkan ke state.services di app.js
        if (window.state?.services && Array.isArray(window.state.services)) {
          const match = window.state.services.find(s => s.id === sel.id || String(s.id) === String(sel.id));
          if (match) {
            match.name = nama;
            match.description = deskripsi;
            match.price = harga;
            match.sale_percent = diskon;
            match.status = isActive ? 'active' : 'inactive';
            match.is_active = isActive;
            match.stok = dbNumericStok;
            match.sale_label = isLimited ? 'LIMITED EDITION' : null;
          }
        }

        broadcastCatalogChange();
        renderAllViews({ force: true });
        showCatalogToast(`Perubahan "${nama}" berhasil disimpan!`);
      });
    }

    // Delete product with confirmation
    const deleteProdBtn = mount.querySelector('#cat-btn-delete-product');
    if (deleteProdBtn) {
      deleteProdBtn.addEventListener('click', async () => {
        if (getCurrentRole() !== 'admin') return;
        const sel = getSelectedProduct();
        if (!sel) return;
        const confirmed = await askConfirm(
          'Hapus Layanan?',
          `Apakah Anda yakin ingin menghapus "${sel.nama}" dari database?`
        );
        if (!confirmed) return;

        deleteProdBtn.disabled = true;
        const prevLabel = deleteProdBtn.textContent;
        deleteProdBtn.textContent = 'Menghapus...';

        try {
          if (typeof window.getSupabase === 'function') {
            const sb = await window.getSupabase();
            const delRes = await sb.from('services').delete().eq('id', sel.id);
            if (delRes && delRes.error) {
              const code = String(delRes.error.code || '');
              const msg = String(delRes.error.message || '');
              if (code === '23503' || /foreign key|violates/i.test(msg)) {
                throw new Error(`Layanan "${sel.nama}" sudah punya riwayat pesanan sehingga tidak bisa dihapus permanen. Matikan saklar Aktif untuk menyembunyikannya.`);
              }
              throw new Error(msg || 'Gagal menghapus layanan dari database.');
            }
            if (sel.slug) {
              try {
                await sb.from('products').delete().eq('slug', sel.slug);
              } catch (_) {}
            }
          }

          catalogState.products = catalogState.products.filter(p => p.id !== sel.id);
          catalogState.selectedProductId = catalogState.products[0]?.id ?? null;

          if (window.state?.services && Array.isArray(window.state.services)) {
            window.state.services = window.state.services.filter(s => s.id !== sel.id && String(s.id) !== String(sel.id));
          }

          broadcastCatalogChange();
          showCatalogToast(`Layanan "${sel.nama}" telah dihapus.`);
          renderAllViews({ force: true });
        } catch (err) {
          showCatalogToast(err?.message || 'Gagal menghapus layanan.', true);
        } finally {
          if (deleteProdBtn) {
            deleteProdBtn.disabled = false;
            deleteProdBtn.textContent = prevLabel;
          }
        }
      });
    }
  }

  async function initProdukPromo() {
    if (!catalogState.initialized) {
      catalogState.initialized = true;
      await fetchCatalogData();
    }
    renderAllViews();
  }

  window.ProdukPromo = {
    init: initProdukPromo,
    render: renderAllViews,
    state: catalogState
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initProdukPromo();
    });
  } else {
    initProdukPromo();
  }
})();
