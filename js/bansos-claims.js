// JOKI.IN Workplace - Tab Verifikasi Bansos Turnitin & Rilis Laporan (Production)
(() => {
  const API_BASE = 'https://jokiin.my.id/api/bansos';
  const ADMIN_REVIEW_BASE = 'https://jokiin.my.id/api/admin/origin-check';
  const state = {
    filter: 'all',
    query: '',
    stats: { pending: 0, approved: 0, rejected: 0, total: 0 },
    claims: [],
    pendingJobs: [],
    jobsError: '',
    loading: false,
    error: '',
    selected: null,
    blobUrls: [],
  };

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clearBlobs() {
    for (const u of state.blobUrls) {
      try { URL.revokeObjectURL(u); } catch {}
    }
    state.blobUrls = [];
  }

  function statusBadge(status) {
    const s = String(status || '').toUpperCase();
    if (s === 'APPROVED') return '<span style="background:rgba(16,185,129,.16);color:#10b981;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;">Disetujui</span>';
    if (s === 'REJECTED') return '<span style="background:rgba(239,68,68,.16);color:#ef4444;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;">Ditolak</span>';
    return '<span style="background:rgba(245,158,11,.16);color:#f59e0b;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;">Menunggu</span>';
  }

  function formatRemaining(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return 'Batas 30 menit';
    const n = Number(sec);
    if (n <= 0) return 'Lewat batas (auto-rilis segera)';
    const m = Math.floor(n / 60);
    const s = n % 60;
    return `Sisa ${m}m ${s}d`;
  }

  async function getAccessToken() {
    if (typeof getSupabase !== 'function') throw new Error('Klien Supabase belum siap.');
    const client = await getSupabase();
    const { data: { session } } = await client.auth.getSession();
    if (!session?.access_token) throw new Error('Sesi login berakhir. Silakan login kembali.');
    return session.access_token;
  }

  async function fetchClaims() {
    const container = document.getElementById('view-bansos-claims');
    if (!container) return;
    state.loading = true;
    state.error = '';
    state.jobsError = '';
    renderTab(container);
    try {
      const token = await getAccessToken();
      const params = new URLSearchParams({ status: state.filter });
      if (state.query.trim()) params.set('q', state.query.trim());

      const [claimsRes, jobsRes] = await Promise.all([
        fetch(`${API_BASE}/admin/claims?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        fetch(`${ADMIN_REVIEW_BASE}/pending`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }).catch(() => null),
      ]);

      const data = await claimsRes.json().catch(() => ({}));
      if (!claimsRes.ok || !data?.ok) {
        throw new Error(data?.error || `Gagal memuat antrean klaim (HTTP ${claimsRes.status}).`);
      }
      state.stats = data.stats || { pending: 0, approved: 0, rejected: 0, total: 0 };
      state.claims = Array.isArray(data.claims) ? data.claims : [];

      if (jobsRes) {
        const jData = await jobsRes.json().catch(() => ({}));
        if (jobsRes.ok && jData?.ok) {
          state.pendingJobs = Array.isArray(jData.jobs) ? jData.jobs : [];
        } else {
          state.jobsError = jData?.error || `Gagal memuat antrean laporan (HTTP ${jobsRes.status}).`;
        }
      } else {
        state.jobsError = 'Koneksi ke antrean laporan terganggu.';
      }
    } catch (err) {
      state.error = err?.message || 'Gagal memuat antrean klaim.';
    } finally {
      state.loading = false;
      renderTab(container);
    }
  }

  async function loadEvidencePreview(container, claim) {
    clearBlobs();
    const token = await getAccessToken().catch(() => null);
    if (!token) return;
    for (const img of container.querySelectorAll('img[data-bansos-ev]')) {
      const path = img.dataset.bansosEv;
      if (!path) continue;
      try {
        const res = await fetch(`https://jokiin.my.id${path}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (!res.ok) continue;
        const blobUrl = URL.createObjectURL(await res.blob());
        state.blobUrls.push(blobUrl);
        if (img.isConnected) img.src = blobUrl;
      } catch {}
    }
  }

  async function submitDecision(claimId, decision, note) {
    const cleanNote = String(note || '').trim();
    if (decision === 'REJECTED' && !cleanNote) {
      alert('Catatan peninjau wajib diisi saat menolak klaim.');
      return;
    }
    const token = await getAccessToken();
    const res = await fetch(`${API_BASE}/admin/claims/${encodeURIComponent(claimId)}/review`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ decision, note: cleanNote }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      alert(data?.error || `Gagal menyimpan keputusan (HTTP ${res.status}).`);
      return;
    }
    state.selected = null;
    clearBlobs();
    await fetchClaims();
    if (typeof showNotice === 'function') {
      showNotice(`Klaim ${data.claim?.claim_code || ''} berhasil ${decision === 'APPROVED' ? 'disetujui' : 'ditolak'}.`);
    }
  }

  async function submitJobReview(jobId, action, reason) {
    const token = await getAccessToken();
    const res = await fetch(`${ADMIN_REVIEW_BASE}/jobs/${encodeURIComponent(jobId)}/review`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action, reason: String(reason || '').trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      alert(data?.error || `Gagal merilis laporan (HTTP ${res.status}).`);
      return;
    }
    await fetchClaims();
    if (typeof showNotice === 'function') {
      const label = action === 'APPROVE' ? 'disetujui & dirilis ke pengguna' : action === 'HOLD' ? 'ditahan' : 'ditolak';
      showNotice(`Laporan ${jobId} berhasil ${label}.`);
    }
  }

  async function previewJobPdf(jobId) {
    try {
      const token = await getAccessToken();
      const res = await fetch(`${ADMIN_REVIEW_BASE}/jobs/${encodeURIComponent(jobId)}/report`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d?.error || `PDF belum bisa dibuka (HTTP ${res.status}).`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      alert(err?.message || 'Gagal membuka PDF laporan.');
    }
  }

  function renderPendingJobsSection() {
    const items = state.pendingJobs.map((j) => {
      const kindBadge = j.billing_kind === 'FREE_QUOTA'
        ? '<span style="background:rgba(16,185,129,.16);color:#10b981;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;">GRATIS</span>'
        : `<span style="background:rgba(59,130,246,.16);color:#3b82f6;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;">BERBAYAR · ${esc(j.order_code || '')}</span>`;
      const simLabel = j.overall_similarity_pct !== null && j.overall_similarity_pct !== undefined
        ? `Similarity ${esc(j.overall_similarity_pct)}%`
        : 'Skor siap';
      return `
        <div style="border:1px solid var(--border,#2d3748);border-radius:12px;padding:14px;background:var(--surface-2,rgba(255,255,255,.02));margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong style="font-size:14px;word-break:break-word;">${esc(j.document_filename || j.job_id)}</strong>
                ${kindBadge}
              </div>
              <div style="font-size:12px;color:var(--ink-secondary);margin-top:4px;">
                ${esc(j.job_id)} · ${simLabel} · ${esc(formatRemaining(j.remaining_seconds))}
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              <button type="button" class="btn-outline" data-job-pdf="${esc(j.job_id)}">Lihat PDF</button>
              <button type="button" class="btn-primary" data-job-approve="${esc(j.job_id)}">Setujui &amp; Rilis</button>
              <button type="button" class="btn-outline" data-job-hold="${esc(j.job_id)}">Tahan</button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="entry-card" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <h2 class="section-title" style="margin:0;">Rilis Laporan Cek Turnitin (${state.pendingJobs.length})</h2>
            <p style="font-size:13px;color:var(--ink-secondary);margin:4px 0 0;">Laporan yang menunggu persetujuan admin sebelum tampil ke mahasiswa (batas 30 menit otomatis).</p>
          </div>
        </div>
        ${state.jobsError ? `<div style="padding:12px;border-radius:10px;background:rgba(239,68,68,.12);color:#ef4444;font-size:13px;margin-bottom:10px;">${esc(state.jobsError)}</div>` : ''}
        ${state.loading ? '<p style="font-size:13px;">Memuat antrean laporan...</p>' : (items || '<p style="font-size:13px;color:var(--ink-secondary);">Tidak ada laporan Turnitin yang sedang menunggu rilis admin.</p>')}
      </div>
    `;
  }

  function renderDetailHtml(c) {
    const proofsHtml = (c.evidence_files || []).map((f) => `
      <div style="border:1px solid var(--border,#2d3748);border-radius:12px;padding:10px;background:var(--surface-2,rgba(255,255,255,.03));">
        <div style="font-size:12px;font-weight:700;margin-bottom:8px;">Grup ${Number(f.group_index) + 1} · ${esc(f.filename)}</div>
        <img data-bansos-ev="${esc(f.url)}" alt="Bukti grup ${Number(f.group_index) + 1}" style="width:100%;height:190px;object-fit:contain;border-radius:8px;background:#0b0d0f;">
      </div>
    `).join('');

    const historyHtml = (c.history || []).map((h) => `
      <li style="margin-bottom:6px;font-size:13px;">
        <strong>${esc(h.action)}</strong> · <span style="opacity:.75">${esc(h.actor || '')}</span>
        ${h.note ? `<div style="opacity:.85;margin-top:2px;">${esc(h.note)}</div>` : ''}
      </li>
    `).join('');

    const actionsHtml = c.status === 'PENDING' ? `
      <div style="margin-top:16px;">
        <label for="bansos-review-note" class="form-label">Catatan untuk mahasiswa (wajib jika menolak)</label>
        <textarea id="bansos-review-note" class="form-input" rows="3" maxlength="500" placeholder="Tulis alasan penolakan atau catatan verifikasi..."></textarea>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
          <button type="button" id="bansos-btn-approve" class="btn-primary" style="flex:1;min-width:140px;">Setujui Klaim</button>
          <button type="button" id="bansos-btn-reject" class="btn-outline" style="flex:1;min-width:140px;color:#ef4444;border-color:rgba(239,68,68,.5);">Tolak Klaim</button>
        </div>
      </div>
    ` : (c.review_note ? `<div style="margin-top:14px;padding:12px;border-radius:10px;background:rgba(245,158,11,.12);font-size:13px;"><strong>Catatan admin:</strong> ${esc(c.review_note)}</div>` : '');

    return `
      <div class="entry-card" style="margin-top:16px;border:1px solid var(--accent,#10b981);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h3 style="margin:0;">Tinjau ${esc(c.claim_code)}</h3>
            <p style="margin:4px 0 0;font-size:13px;color:var(--ink-secondary);">${esc(c.user_name)} · ${esc(c.user_email)}</p>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            ${statusBadge(c.status)}
            <button type="button" id="bansos-btn-close" class="btn-outline">Tutup</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:16px;">
          ${proofsHtml || '<p style="font-size:13px;">Tidak ada bukti gambar.</p>'}
        </div>
        ${actionsHtml}
        ${historyHtml ? `<div style="margin-top:16px;border-top:1px solid var(--border,#2d3748);padding-top:12px;"><strong style="font-size:13px;">Riwayat</strong><ol style="padding-left:18px;margin:8px 0 0;">${historyHtml}</ol></div>` : ''}
      </div>
    `;
  }

  function renderTab(container) {
    const rowsHtml = state.loading
      ? '<p style="font-size:13px;padding:16px 0;">Memuat antrean klaim Bansos Turnitin...</p>'
      : state.error
        ? `<div style="padding:14px;border-radius:10px;background:rgba(239,68,68,.12);color:#ef4444;font-size:13px;">${esc(state.error)}</div>`
        : state.claims.length === 0
          ? '<p style="font-size:13px;color:var(--ink-secondary);padding:16px 0;">Belum ada pengajuan klaim yang cocok dengan filter.</p>'
          : state.claims.map((c) => `
            <button type="button" data-bansos-open="${esc(c.id)}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;text-align:left;padding:14px 12px;border-radius:12px;border:1px solid var(--border,#2d3748);background:var(--surface-2,rgba(255,255,255,.02));margin-bottom:8px;cursor:pointer;color:inherit;">
              <div style="min-width:0;">
                <div style="font-weight:700;font-size:14px;">${esc(c.user_name)} <span style="font-weight:500;opacity:.65;">· ${esc(c.claim_code)}</span></div>
                <div style="font-size:12px;color:var(--ink-secondary);overflow:hidden;text-overflow:ellipsis;">${esc(c.user_email)} · ${(c.evidence_files || []).length}/3 bukti</div>
              </div>
              <div>${statusBadge(c.status)}</div>
            </button>
          `).join('');

    container.innerHTML = `
      ${renderPendingJobsSection()}
      <div class="entry-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h2 class="section-title" style="margin:0;">Verifikasi Bansos Turnitin</h2>
            <p style="font-size:13px;color:var(--ink-secondary);margin:4px 0 0;">Tinjau bukti berbagi 3 grup dari /tools/cekturnitin/ sebelum mengaktifkan akses cek gratis.</p>
          </div>
          <button type="button" id="bansos-btn-refresh" class="btn-outline">Muat ulang</button>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin:16px 0;">
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border,#2d3748);"><small style="opacity:.7">Menunggu</small><div style="font-size:24px;font-weight:800;color:#f59e0b;">${state.stats.pending}</div></div>
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border,#2d3748);"><small style="opacity:.7">Disetujui</small><div style="font-size:24px;font-weight:800;color:#10b981;">${state.stats.approved}</div></div>
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border,#2d3748);"><small style="opacity:.7">Ditolak</small><div style="font-size:24px;font-weight:800;color:#ef4444;">${state.stats.rejected}</div></div>
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border,#2d3748);"><small style="opacity:.7">Total</small><div style="font-size:24px;font-weight:800;">${state.stats.total}</div></div>
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
          <input type="search" id="bansos-search" class="form-input" style="flex:1;min-width:200px;" placeholder="Cari nama, email, atau kode XMS-..." value="${esc(state.query)}">
          <select id="bansos-filter" class="form-input form-select" style="min-width:150px;">
            <option value="all" ${state.filter === 'all' ? 'selected' : ''}>Semua status</option>
            <option value="PENDING" ${state.filter === 'PENDING' ? 'selected' : ''}>Menunggu</option>
            <option value="APPROVED" ${state.filter === 'APPROVED' ? 'selected' : ''}>Disetujui</option>
            <option value="REJECTED" ${state.filter === 'REJECTED' ? 'selected' : ''}>Ditolak</option>
          </select>
        </div>

        <div>${rowsHtml}</div>
      </div>
      ${state.selected ? renderDetailHtml(state.selected) : ''}
    `;

    container.querySelector('#bansos-btn-refresh')?.addEventListener('click', () => fetchClaims());
    container.querySelector('#bansos-filter')?.addEventListener('change', (e) => {
      state.filter = e.target.value;
      fetchClaims();
    });
    container.querySelector('#bansos-search')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        state.query = e.target.value;
        fetchClaims();
      }
    });
    container.querySelectorAll('[data-job-pdf]').forEach((btn) => {
      btn.addEventListener('click', () => void previewJobPdf(btn.dataset.jobPdf));
    });
    container.querySelectorAll('[data-job-approve]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await submitJobReview(btn.dataset.jobApprove, 'APPROVE', 'Disetujui admin via JOKI.IN Workplace');
      });
    });
    container.querySelectorAll('[data-job-hold]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const note = prompt('Alasan menahan laporan (opsional):') || 'Ditahan admin untuk peninjauan lanjutan';
        btn.disabled = true;
        await submitJobReview(btn.dataset.jobHold, 'HOLD', note);
      });
    });
    container.querySelectorAll('[data-bansos-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.bansosOpen;
        state.selected = state.claims.find((c) => String(c.id) === String(id)) || null;
        renderTab(container);
        if (state.selected) void loadEvidencePreview(container, state.selected);
      });
    });
    container.querySelector('#bansos-btn-close')?.addEventListener('click', () => {
      state.selected = null;
      clearBlobs();
      renderTab(container);
    });
    container.querySelector('#bansos-btn-approve')?.addEventListener('click', async (e) => {
      if (!state.selected) return;
      e.target.disabled = true;
      await submitDecision(state.selected.id, 'APPROVED', container.querySelector('#bansos-review-note')?.value || '');
    });
    container.querySelector('#bansos-btn-reject')?.addEventListener('click', async (e) => {
      if (!state.selected) return;
      const note = container.querySelector('#bansos-review-note')?.value || '';
      if (!note.trim()) {
        alert('Catatan peninjau wajib diisi saat menolak klaim.');
        return;
      }
      e.target.disabled = true;
      await submitDecision(state.selected.id, 'REJECTED', note);
    });
  }

  window.loadBansosClaimsTab = fetchClaims;
})();
