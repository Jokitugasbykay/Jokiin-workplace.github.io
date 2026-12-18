// JOKI.IN Workplace Admin - TURNITIN (legacy: ORIGIN CHECK V2) Review Panel & Real-Time Pending Queue
// Security: Uses Supabase user session token only. Zero storage credentials or S2S secrets in browser code.

(function (globalScope) {
  'use strict';

  const DEFAULT_API_BASE = 'https://jokiin.my.id';
  const STAGING_API_BASE = 'https://staging.jokiin.my.id';

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function resolveApiBase(config = {}) {
    if (config && typeof config.apiBase === 'string' && config.apiBase.trim()) {
      return config.apiBase.trim().replace(/\/+$/, '');
    }
    if (typeof globalScope.JOKIIN_API_BASE === 'string' && globalScope.JOKIIN_API_BASE.trim()) {
      return globalScope.JOKIIN_API_BASE.trim().replace(/\/+$/, '');
    }
    try {
      const saved = globalScope.localStorage?.getItem?.('jokiin_turnitin_api_base');
      if (saved && /^https?:\/\//i.test(saved.trim())) {
        return saved.trim().replace(/\/+$/, '');
      }
    } catch {
      // Ignore storage errors in sandboxed contexts.
    }
    const host = String(globalScope.location?.hostname || '').toLowerCase();
    if (host.includes('staging')) {
      return STAGING_API_BASE;
    }
    if ((host === 'localhost' || host === '127.0.0.1') && globalScope.location?.origin) {
      return String(globalScope.location.origin).replace(/\/+$/, '');
    }
    return DEFAULT_API_BASE;
  }

  function isTurnitinOrder(order) {
    if (!order || typeof order !== 'object') return false;
    const items = Array.isArray(order.items) ? order.items : [];
    for (const item of items) {
      const label = [item?.product_id, item?.slug, item?.name, item?.service_id]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (/turnitin|origin[-_\s]?check|similarity/.test(label)) return true;
    }
    const title = String(order.task?.title || order.judul_tugas || '').toLowerCase();
    return /turnitin|origin[-_\s]?check/.test(title);
  }

  function formatCountdown(deadlineIso, nowMs = Date.now()) {
    if (!deadlineIso) return '-';
    const deadlineMs = Date.parse(deadlineIso);
    if (!Number.isFinite(deadlineMs)) return '-';
    const diffMs = deadlineMs - nowMs;
    if (diffMs <= 0) return '00:00 (batas 30 menit lewat, menunggu rilis otomatis)';
    const totalSecs = Math.floor(diffMs / 1000);
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')} tersisa`;
  }

  function renderHallucinationBox(job) {
    const hal = job?.ai_hallucination_summary;
    const count = Number(job?.ai_hallucination_count ?? hal?.total_hallucination_flags ?? 0);
    const risk = String(hal?.risk_level || (count > 0 ? 'MODERATE' : 'LOW')).toUpperCase();
    const topFlags = Array.isArray(hal?.top_flags) ? hal.top_flags : [];

    if (!hal && count === 0) {
      return '';
    }

    const bg = risk === 'HIGH'
      ? 'rgba(220,38,38,0.10)'
      : risk === 'MODERATE'
        ? 'rgba(245,158,11,0.12)'
        : 'rgba(16,185,129,0.10)';
    const border = risk === 'HIGH'
      ? 'rgba(220,38,38,0.45)'
      : risk === 'MODERATE'
        ? 'rgba(245,158,11,0.45)'
        : 'rgba(16,185,129,0.40)';

    const flagsList = topFlags.slice(0, 6).map(f => {
      const cat = escHtml(f.category || 'FLAG');
      const sev = escHtml(String(f.severity || 'medium').toUpperCase());
      const ref = f.target_ref ? ` [${escHtml(f.target_ref)}]` : '';
      const reason = escHtml(f.reason || 'Perlu cross-check manual.');
      const excerpt = f.excerpt ? ` - "${escHtml(f.excerpt)}"` : '';
      return `<div style="margin-top:4px;">- <strong>[${sev} | ${cat}]</strong>${ref}: ${reason}${excerpt}</div>`;
    }).join('');

    return `
      <div class="oc-hallucination-box" data-oc-field="hallucination" style="margin-top:8px;padding:8px 10px;border-radius:8px;background:${bg};border:1px solid ${border};font-size:12px;">
        <strong>AI Hallucination Check (Risk: ${escHtml(risk)} | ${escHtml(count)} Flag):</strong>
        <div style="margin-top:2px;">
          Suspect/Fabricated DOIs: ${escHtml(hal?.fabricated_or_suspect_doi_count ?? 0)} |
          Contradicted Claims: ${escHtml(hal?.contradicted_count ?? 0)} |
          Unsupported Citations: ${escHtml(hal?.unsupported_count ?? 0)} |
          Unavailable Sources: ${escHtml(hal?.unavailable_source_count ?? 0)}
        </div>
        ${flagsList}
      </div>`;
  }

  async function openReportBlob(options, jobId, variant) {
    const token = await options.getToken();
    const suffix = variant === 'annotated' ? '?variant=annotated' : '';
    const pdfRes = await options.fetcher(
      `${options.apiBase}/api/admin/origin-check/jobs/${encodeURIComponent(jobId)}/report${suffix}`,
      { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' }
    );
    if (!pdfRes.ok) throw new Error('Laporan PDF belum tersedia.');
    const blob = await pdfRes.blob();
    const objUrl = URL.createObjectURL(blob);
    const openWin = globalScope.open ? globalScope.open(objUrl, '_blank', 'noopener') : null;
    if (!openWin && typeof document !== 'undefined') {
      const link = document.createElement('a');
      link.href = objUrl;
      link.download = `turnitin-${jobId}${variant === 'annotated' ? '-annotated' : ''}.pdf`;
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
  }

  async function submitDecision(options, jobId, action, reason) {
    const token = await options.getToken();
    const res = await options.fetcher(
      `${options.apiBase}/api/admin/origin-check/jobs/${encodeURIComponent(jobId)}/review`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({ action, reason }),
        cache: 'no-store'
      }
    );
    const resultJson = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(resultJson?.error || `Gagal menyimpan keputusan (${res.status}).`);
    }
    return resultJson;
  }

  function renderJobView(container, data, options) {
    const job = data?.job;
    const logs = Array.isArray(data?.audit_logs) ? data.audit_logs : [];
    if (!job) {
      container.innerHTML = `
        <section class="detail-origin-check-section" style="margin-top:16px;padding:12px;border:1px solid var(--border,#ddd);border-radius:12px;">
          <h3>TURNITIN REVIEW</h3>
          <p class="odm-meta-label">Belum ada job TURNITIN untuk pesanan ini.</p>
        </section>`;
      return;
    }

    const canDecide =
      ['PENDING_ADMIN_REVIEW', 'ON_HOLD'].includes(job.review_status) &&
      job.delivery_status === 'NOT_DELIVERED';
    const simPct = job.overall_similarity_pct != null ? `${Number(job.overall_similarity_pct).toFixed(1)}%` : '-';
    const exactPct = job.exact_match_pct != null ? `${Number(job.exact_match_pct).toFixed(1)}%` : '-';
    const semPct = job.paraphrase_match_pct != null ? `${Number(job.paraphrase_match_pct).toFixed(1)}%` : '-';
    const aiPct = job.ai_writing_pct != null ? `${Number(job.ai_writing_pct).toFixed(1)}%` : '-';
    const halCount = Number(job.ai_hallucination_count ?? job.ai_hallucination_summary?.total_hallucination_flags ?? 0);
    const warnings = Array.isArray(job.warnings) ? job.warnings : [];

    const warningsHtml = job.incomplete_analysis || warnings.length > 0
      ? `<div class="oc-warning-box" style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.4);font-size:12px;">
           <strong>Peringatan Analisis (${escHtml(job.ocr_status || 'WARNING')}):</strong>
           ${job.incomplete_reason ? `<div>${escHtml(job.incomplete_reason)}</div>` : ''}
           ${warnings.map(w => `<div>- ${escHtml(w)}</div>`).join('')}
         </div>`
      : '';

    const hallucinationHtml = renderHallucinationBox(job);

    const auditHtml = logs.length > 0
      ? `<div style="margin-top:10px;font-size:11px;color:var(--ink-secondary,#555);">
           <strong>Audit Trail Terbaru:</strong>
           ${logs.slice(0, 6).map(l => `<div>${escHtml(l.created_at || '')} | ${escHtml(l.actor)} | ${escHtml(l.action)} (${escHtml(l.from_status || '-')} -> ${escHtml(l.to_status || '-')}) ${l.reason ? `: ${escHtml(l.reason)}` : ''}</div>`).join('')}
         </div>`
      : '';

    container.innerHTML = `
      <section class="detail-origin-check-section" style="margin-top:16px;padding:12px;border:1px solid var(--border,#ddd);border-radius:12px;">
        <h3>TURNITIN REVIEW</h3>
        <div class="detail-field"><span class="detail-label">Order ID</span><p>${escHtml(job.order_id)} (${escHtml(job.order_code)})</p></div>
        <div class="detail-field"><span class="detail-label">Job ID</span><p data-oc-field="job_id">${escHtml(job.job_id)}</p></div>
        <div class="detail-field"><span class="detail-label">Processing Status</span><p data-oc-field="processing_status">${escHtml(job.processing_status)}</p></div>
        <div class="detail-field"><span class="detail-label">Review & Delivery</span><p data-oc-field="review_status">${escHtml(job.review_status)} | ${escHtml(job.delivery_status)}</p></div>
        <div class="detail-field"><span class="detail-label">Ringkasan Similarity</span><p data-oc-field="similarity">${escHtml(simPct)} (Exact: ${escHtml(exactPct)} | Semantic: ${escHtml(semPct)})</p></div>
        <div class="detail-field"><span class="detail-label">AI Writing & Hallucination</span><p data-oc-field="ai_writing">AI Writing: ${escHtml(aiPct)} (${escHtml(job.ai_writing_risk || '-')}) | Hallucination Flags: ${escHtml(halCount)}</p></div>
        <div class="detail-field"><span class="detail-label">Batas Review 30 Menit</span><p data-oc-field="deadline">${escHtml(formatCountdown(job.review_deadline_at, options.nowMs))}</p></div>
        ${hallucinationHtml}
        ${warningsHtml}
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
          ${job.pdf_ready ? '<button type="button" class="btn-outline" data-oc-action="view-pdf">Buka PDF Report</button>' : ''}
          ${job.pdf_ready ? '<button type="button" class="btn-outline" data-oc-action="view-pdf-annotated">Preview Annotated PDF</button>' : ''}
          ${canDecide ? '<button type="button" class="btn-primary" data-oc-action="APPROVE">Setujui & Kirim</button>' : ''}
          ${canDecide ? '<button type="button" class="btn-outline" data-oc-action="REJECT">Tolak (Tahan)</button>' : ''}
          ${canDecide ? '<button type="button" class="btn-outline" data-oc-action="HOLD">Tahan Cek Ulang</button>' : ''}
        </div>
        ${canDecide ? '<div style="margin-top:8px;"><input type="text" data-oc-reason class="form-input" placeholder="Catatan review admin (opsional)" style="width:100%;padding:6px 10px;border:1px solid var(--border,#ccc);border-radius:8px;font-size:12px;"></div>' : ''}
        <p data-oc-feedback style="margin-top:6px;font-size:12px;color:var(--ink-secondary,#555);"></p>
        ${auditHtml}
      </section>
    `;

    const bindHandlers = container.querySelectorAll?.('[data-oc-action]') || [];
    for (const btn of bindHandlers) {
      btn.onclick = async () => {
        const action = btn.getAttribute('data-oc-action');
        const feedbackEl = container.querySelector?.('[data-oc-feedback]');
        const reasonInput = container.querySelector?.('[data-oc-reason]');
        const reason = reasonInput ? String(reasonInput.value || '').trim() : '';

        btn.disabled = true;
        try {
          if (action === 'view-pdf' || action === 'view-pdf-annotated') {
            const variant = action === 'view-pdf-annotated' ? 'annotated' : 'standard';
            await openReportBlob(options, job.job_id, variant);
            if (feedbackEl) {
              feedbackEl.textContent = variant === 'annotated'
                ? 'Annotated PDF report berhasil dibuka.'
                : 'PDF report berhasil dibuka.';
            }
          } else {
            const resultJson = await submitDecision(options, job.job_id, action, reason);
            if (feedbackEl) {
              feedbackEl.textContent = `Keputusan tersimpan: ${resultJson.review_status} (${resultJson.delivery_status}).`;
            }
            if (typeof options.onDecision === 'function') {
              void options.onDecision(resultJson);
            }
            await refresh();
          }
        } catch (err) {
          if (feedbackEl) feedbackEl.textContent = err?.message || 'Terjadi kesalahan saat memproses review.';
        } finally {
          btn.disabled = false;
        }
      };
    }

    async function refresh() {
      const token = await options.getToken();
      const res = await options.fetcher(
        `${options.apiBase}/api/admin/origin-check/orders/${encodeURIComponent(job.order_code)}`,
        { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' }
      );
      if (res.ok) {
        const refreshed = await res.json();
        renderJobView(container, refreshed, options);
      }
    }
  }

  function renderPendingBanner(bannerContainer, badgeEl, jobs, options) {
    const list = Array.isArray(jobs) ? jobs : [];
    const pendingCount = list.filter(j => j.review_status === 'PENDING_ADMIN_REVIEW').length;

    if (badgeEl) {
      badgeEl.textContent = String(list.length);
      if (badgeEl.style) {
        badgeEl.style.display = list.length > 0 ? 'inline-flex' : 'none';
      }
    }

    if (!bannerContainer) return;
    if (list.length === 0) {
      bannerContainer.innerHTML = '';
      if (bannerContainer.style) bannerContainer.style.display = 'none';
      return;
    }

    if (bannerContainer.style) bannerContainer.style.display = 'block';
    const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now();

    const cardsHtml = list.slice(0, 6).map(j => {
      const simPct = j.overall_similarity_pct != null ? `${Number(j.overall_similarity_pct).toFixed(1)}%` : '-';
      const aiPct = j.ai_writing_pct != null ? `${Number(j.ai_writing_pct).toFixed(1)}%` : '-';
      const halCount = Number(j.ai_hallucination_count ?? j.ai_hallucination_summary?.total_hallucination_flags ?? 0);
      const halRisk = String(j.ai_hallucination_summary?.risk_level || (halCount > 0 ? 'MODERATE' : 'LOW')).toUpperCase();
      const warnCount = Array.isArray(j.warnings) ? j.warnings.length : 0;
      return `
        <div class="turnitin-queue-item" data-tq-job="${escHtml(j.job_id)}" style="margin-top:8px;padding:10px;border-radius:10px;background:#ffffff;border:1px solid rgba(180,83,9,0.28);">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${escHtml(j.order_code)} (${escHtml(j.document_filename || j.job_id)})</strong>
            <span data-tq-countdown="${escHtml(j.review_deadline_at || '')}" style="font-weight:700;font-size:12px;color:#b45309;">
              ${escHtml(formatCountdown(j.review_deadline_at, nowMs))}
            </span>
          </div>
          <div style="font-size:12px;color:#334155;margin-top:4px;">
            Status: <strong>${escHtml(j.review_status)}</strong> |
            Similarity: <strong>${escHtml(simPct)}</strong> |
            AI Writing: <strong>${escHtml(aiPct)}</strong> |
            Hallucination Flags: <strong>${escHtml(halCount)} (${escHtml(halRisk)})</strong>
            ${warnCount > 0 ? ` | Peringatan: <strong>${escHtml(warnCount)}</strong>` : ''}
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
            ${j.pdf_ready ? `<button type="button" class="btn-outline" data-tq-action="view-pdf" data-tq-id="${escHtml(j.job_id)}">Preview PDF</button>` : ''}
            ${j.pdf_ready ? `<button type="button" class="btn-outline" data-tq-action="view-pdf-annotated" data-tq-id="${escHtml(j.job_id)}">Annotated PDF</button>` : ''}
            <button type="button" class="btn-primary" data-tq-action="APPROVE" data-tq-id="${escHtml(j.job_id)}">Setujui & Kirim</button>
            <button type="button" class="btn-outline" data-tq-action="HOLD" data-tq-id="${escHtml(j.job_id)}">Tahan</button>
            <button type="button" class="btn-outline" data-tq-action="REJECT" data-tq-id="${escHtml(j.job_id)}">Tolak</button>
          </div>
        </div>`;
    }).join('');

    bannerContainer.innerHTML = `
      <section class="turnitin-pending-banner" aria-live="polite" style="margin:10px 16px;padding:12px 14px;border-radius:12px;background:rgba(245,158,11,0.14);border:1px solid rgba(217,119,6,0.45);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="color:#92400e;">Antrean Review TURNITIN: ${escHtml(pendingCount)} menunggu cross-check (${escHtml(list.length)} total aktif)</strong>
          <button type="button" class="btn-outline" data-tq-refresh style="font-size:12px;padding:4px 10px;">Muat Ulang</button>
        </div>
        ${cardsHtml}
        <p data-tq-feedback style="margin:6px 0 0 0;font-size:12px;color:#78350f;"></p>
      </section>`;

    const refreshBtn = bannerContainer.querySelector?.('[data-tq-refresh]');
    if (refreshBtn && typeof options.refreshQueue === 'function') {
      refreshBtn.onclick = () => void options.refreshQueue();
    }

    const actionBtns = bannerContainer.querySelectorAll?.('[data-tq-action]') || [];
    for (const btn of actionBtns) {
      btn.onclick = async () => {
        const action = btn.getAttribute('data-tq-action');
        const jobId = btn.getAttribute('data-tq-id');
        const feedbackEl = bannerContainer.querySelector?.('[data-tq-feedback]');
        if (!jobId) return;
        btn.disabled = true;
        try {
          if (action === 'view-pdf' || action === 'view-pdf-annotated') {
            await openReportBlob(options, jobId, action === 'view-pdf-annotated' ? 'annotated' : 'standard');
            if (feedbackEl) feedbackEl.textContent = 'Laporan PDF berhasil dibuka.';
          } else {
            const resultJson = await submitDecision(options, jobId, action, 'Diproses dari Antrean Review TURNITIN');
            if (feedbackEl) {
              feedbackEl.textContent = `Job ${jobId}: ${resultJson.review_status} (${resultJson.delivery_status}).`;
            }
            if (typeof options.refreshQueue === 'function') {
              await options.refreshQueue();
            }
          }
        } catch (err) {
          if (feedbackEl) feedbackEl.textContent = err?.message || 'Gagal memproses aksi antrean TURNITIN.';
        } finally {
          btn.disabled = false;
        }
      };
    }
  }

  function mountPendingQueue(bannerContainer, badgeEl, config = {}) {
    const apiBase = resolveApiBase(config);
    const fetcher = config.fetcher || globalScope.fetch;
    const getToken = config.getToken || (async () => {
      const client = await config.getSupabase();
      const { data: { session } } = await client.auth.getSession();
      if (!session?.access_token) throw new Error('Sesi admin berakhir.');
      return session.access_token;
    });

    const seenPendingIds = new Set();
    let initialized = false;
    let latestJobs = [];
    let pollTimer = null;
    let countdownTimer = null;

    const options = {
      apiBase,
      fetcher,
      getToken,
      nowMs: typeof config.nowMs === 'number' ? config.nowMs : undefined,
      refreshQueue: null
    };

    async function refreshQueue() {
      try {
        const token = await getToken();
        const res = await fetcher(`${apiBase}/api/admin/origin-check/pending`, {
          headers: { Authorization: 'Bearer ' + token },
          cache: 'no-store'
        });
        if (!res.ok) return null;
        const data = await res.json();
        const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
        latestJobs = jobs;

        const newlyArrived = [];
        for (const j of jobs) {
          if (j.review_status === 'PENDING_ADMIN_REVIEW' && !seenPendingIds.has(j.job_id)) {
            seenPendingIds.add(j.job_id);
            newlyArrived.push(j);
          }
        }
        // Alert when new pending reviews appear (including first load if notifyOnInitial !== false)
        const shouldNotify = newlyArrived.length > 0 && (initialized || config.notifyOnInitial !== false);
        initialized = true;

        renderPendingBanner(bannerContainer, badgeEl, jobs, options);

        if (shouldNotify && typeof config.onNewPending === 'function') {
          config.onNewPending(newlyArrived, data);
        }
        return data;
      } catch {
        return null;
      }
    }

    options.refreshQueue = refreshQueue;

    function tickCountdowns() {
      if (!bannerContainer?.querySelectorAll || latestJobs.length === 0) return;
      const nowMs = typeof config.nowMs === 'number' ? config.nowMs : Date.now();
      const els = bannerContainer.querySelectorAll('[data-tq-countdown]');
      for (const el of els) {
        const dl = el.getAttribute?.('data-tq-countdown');
        if (dl) el.textContent = formatCountdown(dl, nowMs);
      }
    }

    if (config.autoPoll !== false && typeof setInterval === 'function') {
      const pollMs = Math.max(5000, Number(config.pollIntervalMs) || 20000);
      pollTimer = setInterval(() => void refreshQueue(), pollMs);
      countdownTimer = setInterval(tickCountdowns, 1000);
    }

    const firstRun = refreshQueue();

    return {
      ready: firstRun,
      refresh: refreshQueue,
      stop() {
        if (pollTimer) clearInterval(pollTimer);
        if (countdownTimer) clearInterval(countdownTimer);
      }
    };
  }

  async function mount(container, order, config = {}) {
    if (!container || !order || !order.order_code) return null;
    if (!isTurnitinOrder(order) && !config.forceShow) {
      container.innerHTML = '';
      return null;
    }

    const apiBase = resolveApiBase(config);
    const fetcher = config.fetcher || globalScope.fetch;
    const getToken = config.getToken || (async () => {
      const client = await config.getSupabase();
      const { data: { session } } = await client.auth.getSession();
      if (!session?.access_token) throw new Error('Sesi admin berakhir. Silakan login kembali.');
      return session.access_token;
    });

    const options = {
      apiBase,
      fetcher,
      getToken,
      onDecision: config.onDecision,
      nowMs: typeof config.nowMs === 'number' ? config.nowMs : Date.now()
    };

    try {
      const token = await getToken();
      const res = await fetcher(
        `${apiBase}/api/admin/origin-check/orders/${encodeURIComponent(order.order_code)}`,
        { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' }
      );
      if (!res.ok) {
        throw new Error(`Status HTTP ${res.status}`);
      }
      const data = await res.json();
      renderJobView(container, data, options);
      return data;
    } catch (err) {
      container.innerHTML = `
        <section class="detail-origin-check-section" style="margin-top:16px;padding:12px;border:1px solid var(--border,#ddd);border-radius:12px;">
          <h3>TURNITIN REVIEW</h3>
          <p class="odm-file-error">Gagal memuat status review: ${escHtml(err?.message || 'Tidak diketahui')}</p>
        </section>`;
      return null;
    }
  }

  const exportedApi = {
    mount,
    mountPendingQueue,
    renderJobView,
    renderPendingBanner,
    resolveApiBase,
    isTurnitinOrder,
    formatCountdown
  };
  globalScope.TurnitinWorkplaceReview = exportedApi;
  globalScope.OriginCheckWorkplaceReview = exportedApi;
})(typeof window !== 'undefined' ? window : globalThis);
