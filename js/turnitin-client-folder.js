// JOKI.IN Workplace - Folder Turnitin Client (Tab Berkas)
// Lists all Turnitin PDF outputs in private R2 storage with preview, download, and delete actions.
(() => {
  const API_BASE = 'https://jokiin.my.id/api/admin/origin-check/client-reports';

  const ui = {
    loading: false,
    loaded: false,
    error: '',
    query: '',
    filter: 'all', // all | free | paid | in_r2
    canDelete: false,
    r2Bound: true,
    stats: { total: 0, in_r2: 0, deleted: 0, free: 0, paid: 0, total_r2_bytes: 0 },
    reports: [],
    previewItem: null,
    previewUrl: '',
    previewVariant: 'standard',
    previewLoading: false,
    previewError: '',
    deleteTarget: null,
    deletingId: '',
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  }

  function formatShortDate(iso) {
    if (!iso) return '-';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '-';
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(ms));
  }

  function shortJobId(id) {
    const s = String(id || '').trim();
    if (s.length <= 14) return s || '-';
    return s.slice(0, 12);
  }

  function deliveryLabel(item) {
    if (!item.in_r2) return 'Dihapus dari R2';
    const d = String(item.delivery_status || '').toUpperCase();
    const r = String(item.review_status || '').toUpperCase();
    if (d === 'DELIVERED' || d === 'DELIVERED_UNREVIEWED') return 'Terkirim';
    if (r === 'PENDING_ADMIN_REVIEW') return 'Menunggu rilis';
    if (r === 'ON_HOLD') return 'Ditahan';
    if (r === 'ARCHIVED') return 'R2';
    return 'Siap di R2';
  }

  function simTone(pct, inR2) {
    if (!inR2) return 'muted';
    if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return 'muted';
    const n = Number(pct);
    if (n >= 40) return 'high';
    if (n >= 20) return 'mid';
    return 'low';
  }

  function formatPct(pct) {
    if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return '-';
    const n = Number(pct);
    return Number.isInteger(n) ? `${n}%` : `${n.toFixed(1).replace('.', ',')}%`;
  }

  function cleanDownloadName(filename, fallbackId, variant) {
    const base = String(filename || fallbackId || 'turnitin-report')
      .replace(/\.[a-z0-9]{1,8}$/i, '')
      .replace(/[^A-Za-z0-9_.\- ]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
    const suffix = variant === 'annotated' ? '-annotated' : '';
    return `TURNITIN-${base || fallbackId}${suffix}.pdf`;
  }

  function revokePreviewUrl() {
    if (ui.previewUrl) {
      try { URL.revokeObjectURL(ui.previewUrl); } catch {}
      ui.previewUrl = '';
    }
  }

  async function getAccessToken() {
    if (typeof getSupabase !== 'function') {
      throw new Error('Klien Supabase belum siap.');
    }
    const client = await getSupabase();
    const { data: { session } } = await client.auth.getSession();
    if (!session?.access_token) {
      throw new Error('Sesi login berakhir. Silakan login kembali.');
    }
    return session.access_token;
  }

  function notify(msg) {
    if (typeof showNotice === 'function') {
      showNotice(msg);
    }
  }

  function getFilteredReports() {
    const q = ui.query.trim().toLowerCase();
    return ui.reports.filter((item) => {
      if (ui.filter === 'free' && item.billing_kind !== 'FREE_QUOTA') return false;
      if (ui.filter === 'paid' && item.billing_kind !== 'PAID') return false;
      if (ui.filter === 'in_r2' && !item.in_r2) return false;
      if (!q) return true;
      const haystack = [
        item.document_filename,
        item.job_id,
        item.engine_job_id,
        item.order_code,
        item.client_name,
        item.client_email,
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }

  async function fetchReports() {
    const root = document.getElementById('turnitin-client-folder');
    if (!root) return;
    ui.loading = true;
    ui.error = '';
    render();
    try {
      const token = await getAccessToken();
      const res = await fetch(API_BASE, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `Gagal memuat daftar PDF Turnitin (HTTP ${res.status}).`);
      }
      ui.reports = Array.isArray(data.reports) ? data.reports : [];
      ui.stats = data.stats || { total: ui.reports.length, in_r2: 0, deleted: 0, free: 0, paid: 0, total_r2_bytes: 0 };
      ui.canDelete = Boolean(data.can_delete);
      ui.r2Bound = data.r2_bound !== false;
      ui.loaded = true;
    } catch (err) {
      ui.error = err?.message || 'Gagal memuat daftar output PDF Turnitin.';
    } finally {
      ui.loading = false;
      render();
    }
  }

  async function fetchPdfBlob(item, variant = 'standard', asDownload = false) {
    const token = await getAccessToken();
    const qs = new URLSearchParams({ variant });
    if (asDownload) qs.set('download', '1');
    const id = item.engine_job_id || item.id || item.job_id;
    const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}/pdf?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error || `File PDF belum tersedia di R2 (HTTP ${res.status}).`);
    }
    return await res.blob();
  }

  async function openPreview(item, variant = 'standard') {
    const useVariant = variant === 'annotated' && item.has_annotated_pdf
      ? 'annotated'
      : item.has_standard_pdf
        ? 'standard'
        : 'annotated';
    revokePreviewUrl();
    ui.previewItem = item;
    ui.previewVariant = useVariant;
    ui.previewLoading = true;
    ui.previewError = '';
    renderModals();
    try {
      const blob = await fetchPdfBlob(item, useVariant, false);
      if (!ui.previewItem || ui.previewItem.id !== item.id) return;
      ui.previewUrl = URL.createObjectURL(blob);
    } catch (err) {
      ui.previewError = err?.message || 'Gagal memuat pratinjau PDF.';
    } finally {
      ui.previewLoading = false;
      renderModals();
    }
  }

  function closePreview() {
    revokePreviewUrl();
    ui.previewItem = null;
    ui.previewLoading = false;
    ui.previewError = '';
    renderModals();
  }

  async function downloadPdf(item, btnEl) {
    const variant = item.has_standard_pdf ? 'standard' : 'annotated';
    const prevHtml = btnEl ? btnEl.innerHTML : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Mengunduh...';
    }
    try {
      const blob = await fetchPdfBlob(item, variant, true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = cleanDownloadName(item.document_filename, item.job_id || item.id, variant);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      notify('PDF laporan berhasil diunduh.');
    } catch (err) {
      notify(err?.message || 'Gagal mengunduh PDF.');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = prevHtml;
      }
    }
  }

  function askDelete(item) {
    if (!ui.canDelete) {
      notify('Penghapusan dari R2 hanya tersedia untuk supervisor atau founder.');
      return;
    }
    ui.deleteTarget = item;
    renderModals();
  }

  function closeDelete() {
    if (ui.deletingId) return;
    ui.deleteTarget = null;
    renderModals();
  }

  async function confirmDelete() {
    const target = ui.deleteTarget;
    if (!target || ui.deletingId) return;
    const id = target.engine_job_id || target.id || target.job_id;
    ui.deletingId = id;
    renderModals();
    try {
      const token = await getAccessToken();
      const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `Gagal menghapus PDF dari R2 (HTTP ${res.status}).`);
      }
      const freedBytes = Number(target.r2_size_bytes || 0);
      ui.reports = ui.reports.map((r) => (r.id === target.id
        ? {
            ...r,
            in_r2: false,
            has_standard_pdf: false,
            has_annotated_pdf: false,
            r2_size_bytes: 0,
            standard_size_bytes: 0,
            annotated_size_bytes: 0,
            r2_keys: [],
          }
        : r));
      const inR2 = ui.reports.filter((r) => r.in_r2).length;
      ui.stats = {
        ...ui.stats,
        in_r2: inR2,
        deleted: ui.reports.length - inR2,
        total_r2_bytes: Math.max(0, Number(ui.stats.total_r2_bytes || 0) - freedBytes),
      };
      if (ui.previewItem?.id === target.id) {
        closePreview();
      }
      ui.deleteTarget = null;
      notify(
        data.already_missing
          ? 'File sudah tidak ada di R2 dan status diperbarui.'
          : `PDF dihapus dari R2 (${formatBytes(data.freed_bytes || freedBytes)} dibebaskan).`
      );
    } catch (err) {
      notify(err?.message || 'Gagal menghapus file dari R2.');
    } finally {
      ui.deletingId = '';
      renderModals();
      render();
    }
  }

  const ICONS = {
    refresh: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/></svg>',
    search: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
    doc: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    eye: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
    download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    external: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  };

  function ensureModalHost() {
    let host = document.getElementById('berkas-modal-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'berkas-modal-host';
      document.body.appendChild(host);
    }
    return host;
  }

  function renderModals() {
    const host = ensureModalHost();
    let html = '';

    if (ui.previewItem) {
      const item = ui.previewItem;
      const canSwitch = item.has_standard_pdf && item.has_annotated_pdf;
      html += `
        <div class="berkas-modal-backdrop" role="dialog" aria-modal="true" aria-label="Pratinjau PDF Turnitin" data-berkas-backdrop="preview">
          <div class="berkas-modal berkas-modal-pdf">
            <div class="berkas-modal-head">
              <div class="berkas-modal-titles">
                <h3>${esc(item.document_filename || item.job_id)}</h3>
                <p>${esc(item.job_id)} · ${item.billing_kind === 'FREE_QUOTA' ? 'Gratis' : `Berbayar (${esc(item.order_code)})`} · Similarity ${esc(formatPct(item.similarity_pct))}</p>
              </div>
              <button type="button" class="berkas-icon-btn" data-berkas-close-preview aria-label="Tutup pratinjau">${ICONS.close}</button>
            </div>
            <div class="berkas-modal-toolbar">
              <div class="berkas-variant-tabs">
                ${canSwitch ? `
                  <button type="button" class="berkas-chip ${ui.previewVariant === 'standard' ? 'active' : ''}" data-berkas-variant="standard">Standar</button>
                  <button type="button" class="berkas-chip ${ui.previewVariant === 'annotated' ? 'active' : ''}" data-berkas-variant="annotated">Beranotasi</button>
                ` : `<span class="berkas-meta-note">Versi: ${ui.previewVariant === 'annotated' ? 'Beranotasi' : 'Standar'}</span>`}
              </div>
              <div class="berkas-modal-actions">
                ${ui.previewUrl ? `<a class="berkas-btn berkas-btn-ghost" href="${esc(ui.previewUrl)}" target="_blank" rel="noopener">${ICONS.external}<span>Tab Baru</span></a>` : ''}
                ${ui.previewUrl ? `<a class="berkas-btn berkas-btn-download" href="${esc(ui.previewUrl)}" download="${esc(cleanDownloadName(item.document_filename, item.job_id, ui.previewVariant))}">${ICONS.download}<span>Unduh PDF</span></a>` : ''}
              </div>
            </div>
            <div class="berkas-pdf-stage">
              ${ui.previewLoading
                ? '<div class="berkas-state">Memuat dokumen PDF dari R2...</div>'
                : ui.previewError
                  ? `<div class="berkas-state berkas-state-error">${esc(ui.previewError)}</div>`
                  : `<iframe src="${esc(ui.previewUrl)}" title="Pratinjau ${esc(item.document_filename || 'PDF')}"></iframe>`}
            </div>
          </div>
        </div>
      `;
    }

    if (ui.deleteTarget) {
      const target = ui.deleteTarget;
      const busy = Boolean(ui.deletingId);
      const variants = [
        target.has_standard_pdf ? 'standard.pdf' : '',
        target.has_annotated_pdf ? 'annotated.pdf' : '',
      ].filter(Boolean).join(', ') || 'PDF output';
      html += `
        <div class="berkas-modal-backdrop" role="dialog" aria-modal="true" aria-label="Konfirmasi hapus dari R2" data-berkas-backdrop="delete">
          <div class="berkas-modal berkas-modal-confirm">
            <div class="berkas-modal-head">
              <div class="berkas-modal-titles">
                <h3>Hapus PDF dari R2?</h3>
                <p>Tindakan ini menghapus file laporan secara permanen dari penyimpanan Cloudflare R2.</p>
              </div>
              <button type="button" class="berkas-icon-btn" data-berkas-close-delete aria-label="Batal" ${busy ? 'disabled' : ''}>${ICONS.close}</button>
            </div>
            <div class="berkas-confirm-detail">
              <strong>${esc(target.document_filename || target.job_id)}</strong>
              <span>${esc(target.engine_job_id || target.job_id)} · ${esc(variants)} · ${esc(formatBytes(target.r2_size_bytes))}</span>
            </div>
            <div class="berkas-confirm-actions">
              <button type="button" class="berkas-btn berkas-btn-ghost" data-berkas-close-delete ${busy ? 'disabled' : ''}>Batal</button>
              <button type="button" class="berkas-btn berkas-btn-danger-solid" data-berkas-confirm-delete ${busy ? 'disabled' : ''}>${busy ? 'Menghapus...' : 'Hapus Permanen'}</button>
            </div>
          </div>
        </div>
      `;
    }

    host.innerHTML = html;

    host.querySelectorAll('[data-berkas-close-preview]').forEach((el) => el.addEventListener('click', closePreview));
    host.querySelectorAll('[data-berkas-close-delete]').forEach((el) => el.addEventListener('click', closeDelete));
    host.querySelector('[data-berkas-confirm-delete]')?.addEventListener('click', confirmDelete);
    host.querySelectorAll('[data-berkas-variant]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (ui.previewItem) void openPreview(ui.previewItem, btn.dataset.berkasVariant);
      });
    });
    host.querySelector('[data-berkas-backdrop="preview"]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closePreview();
    });
    host.querySelector('[data-berkas-backdrop="delete"]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeDelete();
    });
  }

  function render() {
    const root = document.getElementById('turnitin-client-folder');
    if (!root) return;

    const filtered = getFilteredReports();
    const summaryText = ui.stats.in_r2 > 0
      ? `${ui.stats.in_r2} file · ${formatBytes(ui.stats.total_r2_bytes)} di R2`
      : `${ui.stats.total} riwayat`;

    const filters = [
      { id: 'all', label: 'Semua' },
      { id: 'free', label: 'Gratis' },
      { id: 'paid', label: 'Berbayar' },
      { id: 'in_r2', label: 'Ada di R2' },
    ];

    let bodyHtml = '';
    if (ui.loading && !ui.loaded) {
      bodyHtml = '<div class="berkas-state">Memuat output PDF Turnitin dari R2...</div>';
    } else if (ui.error) {
      bodyHtml = `<div class="berkas-state berkas-state-error">${esc(ui.error)}</div>`;
    } else if (!ui.r2Bound && ui.reports.length === 0) {
      bodyHtml = '<div class="berkas-state">Binding penyimpanan R2 TURNITIN_REPORTS belum aktif di server.</div>';
    } else if (filtered.length === 0) {
      bodyHtml = `<div class="berkas-state">${ui.query ? 'Tidak ada file yang cocok dengan pencarian.' : 'Belum ada output PDF Turnitin pelanggan.'}</div>`;
    } else {
      bodyHtml = `<div class="berkas-list" role="list">` + filtered.map((item) => {
        const tone = simTone(item.similarity_pct, item.in_r2);
        const kindLabel = item.billing_kind === 'FREE_QUOTA' ? 'Gratis' : 'Berbayar';
        const dateLabel = formatShortDate(item.completed_at || item.created_at);
        const sizeLabel = item.in_r2 ? formatBytes(item.r2_size_bytes) : '';
        const clientBit = item.client_email ? item.client_email : (item.client_name || '');
        const metaParts = [
          shortJobId(item.job_id || item.engine_job_id),
          kindLabel,
          dateLabel,
          sizeLabel,
          deliveryLabel(item),
          clientBit,
        ].filter(Boolean);

        const actionsHtml = item.in_r2
          ? `
            <button type="button" class="berkas-btn berkas-btn-ghost" data-tc-preview="${esc(item.id)}" aria-label="Cek PDF ${esc(item.document_filename || item.id)}">${ICONS.eye}<span>Cek PDF</span></button>
            <button type="button" class="berkas-btn berkas-btn-download" data-tc-download="${esc(item.id)}" aria-label="Unduh PDF ${esc(item.document_filename || item.id)}">${ICONS.download}<span>Unduh</span></button>
            <button type="button" class="berkas-btn berkas-btn-delete" data-tc-delete="${esc(item.id)}" ${ui.canDelete ? '' : 'disabled title="Khusus supervisor atau founder"'} aria-label="Hapus ${esc(item.document_filename || item.id)} dari R2">${ICONS.trash}<span>Hapus</span></button>
          `
          : `<span class="berkas-deleted-pill">File dihapus</span>`;

        return `
          <div class="berkas-row ${item.in_r2 ? '' : 'is-deleted'}" role="listitem">
            <div class="berkas-row-main">
              <div class="berkas-file-icon" aria-hidden="true">${ICONS.doc}</div>
              <div class="berkas-file-info">
                <strong class="berkas-file-name">${esc(item.document_filename || item.job_id)}</strong>
                <span class="berkas-file-meta">${esc(metaParts.join(' · '))}</span>
              </div>
            </div>
            <div class="berkas-row-right">
              <span class="berkas-sim-badge is-${tone}">${esc(formatPct(item.similarity_pct))}</span>
              <div class="berkas-row-actions">${actionsHtml}</div>
            </div>
          </div>
        `;
      }).join('') + `</div>`;
    }

    root.innerHTML = `
      <div class="berkas-card berkas-client-card">
        <div class="berkas-card-head">
          <div>
            <h2 class="berkas-card-title">Folder Turnitin Client</h2>
            <p class="berkas-card-desc">Kelola seluruh output PDF Turnitin yang dikirim ke pelanggan. Pratinjau, unduh, atau hapus dari penyimpanan R2.</p>
          </div>
          <div class="berkas-head-meta">
            <span class="berkas-summary-text">${esc(summaryText)}</span>
            <button type="button" id="berkas-btn-refresh" class="berkas-btn berkas-btn-ghost" ${ui.loading ? 'disabled' : ''}>${ICONS.refresh}<span>Muat ulang</span></button>
          </div>
        </div>

        <div class="berkas-toolbar">
          <div class="berkas-search-wrap">
            ${ICONS.search}
            <input type="search" id="berkas-search-input" class="berkas-search-input" placeholder="Cari nama file, ID job, atau email..." value="${esc(ui.query)}">
          </div>
          <div class="berkas-filters" role="group" aria-label="Filter laporan">
            ${filters.map((f) => `<button type="button" class="berkas-chip ${ui.filter === f.id ? 'active' : ''}" data-tc-filter="${f.id}">${f.label}</button>`).join('')}
          </div>
        </div>

        ${bodyHtml}
      </div>
    `;

    root.querySelector('#berkas-btn-refresh')?.addEventListener('click', fetchReports);

    const searchEl = root.querySelector('#berkas-search-input');
    if (searchEl) {
      searchEl.addEventListener('input', (e) => {
        const val = e.target.value;
        const pos = e.target.selectionStart;
        ui.query = val;
        render();
        const nextInput = document.getElementById('berkas-search-input');
        if (nextInput) {
          nextInput.focus();
          try { nextInput.setSelectionRange(pos, pos); } catch {}
        }
      });
    }

    root.querySelectorAll('[data-tc-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.filter = btn.dataset.tcFilter;
        render();
      });
    });

    root.querySelectorAll('[data-tc-preview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = ui.reports.find((r) => r.id === btn.dataset.tcPreview);
        if (item) void openPreview(item, 'standard');
      });
    });

    root.querySelectorAll('[data-tc-download]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = ui.reports.find((r) => r.id === btn.dataset.tcDownload);
        if (item) void downloadPdf(item, btn);
      });
    });

    root.querySelectorAll('[data-tc-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = ui.reports.find((r) => r.id === btn.dataset.tcDelete);
        if (item) askDelete(item);
      });
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (ui.deleteTarget) {
      closeDelete();
    } else if (ui.previewItem) {
      closePreview();
    }
  });

  window.loadTurnitinClientFolder = () => {
    if (!ui.loaded && !ui.loading) {
      void fetchReports();
    } else {
      render();
    }
  };
  window.refreshTurnitinClientFolder = fetchReports;
})();
