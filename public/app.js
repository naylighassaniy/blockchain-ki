'use strict';

const state = {
  activeTab: 'dashboard',
  overview: null,
  certificates: [],
  blocksData: null,
  issueFile: {
    fileName: null,
    fileHash: null,
  },
  lastIssued: null,
  lastVerified: null,
};

// ==================== UTILITIES ====================

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatIndonesianDate(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

function formatDateTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

async function computeFileSha256(file) {
  const arrayBuffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');

  const styleMap = {
    success: 'border-emerald-400/45 bg-emerald-950/85 text-emerald-100',
    error: 'border-rose-400/50 bg-rose-950/90 text-rose-100',
    warn: 'border-amber-400/45 bg-amber-950/85 text-amber-100',
    info: 'border-sky-400/45 bg-slate-900/90 text-sky-100',
  };

  const iconMap = {
    success: 'check-circle-2',
    error: 'alert-octagon',
    warn: 'alert-triangle',
    info: 'info',
  };

  toast.className = `pointer-events-auto glass-card rounded-xl px-4 py-3 border text-xs font-medium flex items-start gap-2.5 shadow-2xl transition-all duration-300 ${
    styleMap[type] || styleMap.info
  }`;
  toast.innerHTML = `
    <i data-lucide="${iconMap[type] || 'info'}" class="w-4 h-4 shrink-0 mt-0.5"></i>
    <span class="leading-relaxed">${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);
  if (window.lucide) window.lucide.createIcons();

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    setTimeout(() => toast.remove(), 280);
  }, 4200);
}

function refreshIcons() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// ==================== NAVIGATION ====================

function switchTab(tabName) {
  state.activeTab = tabName;

  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.add('hidden');
  });
  const target = document.getElementById(`view-${tabName}`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  if (tabName === 'dashboard') {
    loadOverview();
  } else if (tabName === 'verify') {
    loadQuickVerifyIds();
  } else if (tabName === 'explorer') {
    loadExplorer();
  }
}

function updateGlobalChainIndicators(isChainValid, brokenCount = 0) {
  const sidebarDot = document.getElementById('sidebar-chain-dot');
  const sidebarLabel = document.getElementById('sidebar-chain-label');
  const mobileBadge = document.getElementById('mobile-chain-badge');

  if (isChainValid) {
    sidebarDot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_#10b981]';
    sidebarLabel.className = 'text-sm font-bold text-emerald-300';
    sidebarLabel.textContent = 'Rantai Blok Utuh & Valid';

    mobileBadge.className = 'lg:hidden px-2.5 py-1 rounded-full text-xs font-semibold badge-valid flex items-center gap-1.5';
    mobileBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400"></span><span>Valid</span>';
  } else {
    sidebarDot.className = 'w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_12px_#f43f5e] animate-pulse';
    sidebarLabel.className = 'text-sm font-bold text-rose-300';
    sidebarLabel.textContent = `Rantai Rusak (${brokenCount} Blok)`;

    mobileBadge.className = 'lg:hidden px-2.5 py-1 rounded-full text-xs font-semibold badge-danger flex items-center gap-1.5';
    mobileBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-rose-400 animate-pulse"></span><span>Rusak</span>';
  }
}

// ==================== VIEW 1: DASHBOARD ====================

async function loadOverview() {
  const { ok, data } = await apiFetch('/api/overview');
  if (!ok) {
    showToast('Gagal memuat ringkasan dashboard.', 'error');
    return;
  }

  state.overview = data;
  state.certificates = data.recentCertificates || [];

  document.getElementById('kpi-total-certs').textContent = data.totalCertificates;
  document.getElementById('kpi-total-blocks').textContent = data.totalBlocks;
  document.getElementById('kpi-difficulty').textContent = data.difficulty;
  document.getElementById('kpi-prefix').textContent = `Prefix: ${data.targetPrefix}...`;

  const chainBadge = document.getElementById('kpi-chain-status');
  const chainSub = document.getElementById('kpi-chain-sub');
  const chainIconWrap = document.getElementById('kpi-chain-icon-wrap');

  if (data.isChainValid) {
    chainBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-bold badge-valid';
    chainBadge.textContent = 'VALID & UTUH';
    chainSub.textContent = 'Seluruh tautan SHA-256 terverifikasi';
    chainIconWrap.className = 'w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300';
    chainIconWrap.innerHTML = '<i data-lucide="check-circle-2" class="w-5 h-5"></i>';
  } else {
    chainBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-bold badge-danger';
    chainBadge.textContent = 'RANTAI RUSAK';
    chainSub.textContent = `${data.brokenBlockCount} blok terdampak mulai Blok #${data.firstBrokenIndex}`;
    chainIconWrap.className = 'w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center text-rose-300';
    chainIconWrap.innerHTML = '<i data-lucide="shield-alert" class="w-5 h-5"></i>';
  }

  updateGlobalChainIndicators(data.isChainValid, data.brokenBlockCount);

  const alertBanner = document.getElementById('dashboard-alert-banner');
  const alertText = document.getElementById('dashboard-alert-text');
  if (!data.isChainValid || data.tamperedCertCount > 0) {
    alertBanner.classList.remove('hidden');
    if (!data.isChainValid) {
      alertText.textContent = `Ledger On-Chain rusak pada ${data.brokenBlockCount} blok (dimulai dari Blok #${data.firstBrokenIndex}). Efek Avalanche & Cascading aktif.`;
    } else {
      alertText.textContent = `Terdeteksi ${data.tamperedCertCount} sertifikat dengan manipulasi data Off-Chain yang tidak cocok dengan hash di Blockchain.`;
    }
  } else {
    alertBanner.classList.add('hidden');
  }

  renderDashboardTable(state.certificates);
  refreshIcons();
}

function renderStatusBadge(status) {
  if (status === 'VALID') {
    return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold badge-valid"><i data-lucide="check-circle-2" class="w-3 h-3"></i>VALID</span>';
  }
  if (status === 'TAMPERED_OFFCHAIN') {
    return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold badge-danger"><i data-lucide="alert-triangle" class="w-3 h-3"></i>MANIPULASI OFF-CHAIN</span>';
  }
  return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold badge-danger"><i data-lucide="unlink" class="w-3 h-3"></i>RANTAI RUSAK</span>';
}

function renderDashboardTable(certs) {
  const tbody = document.getElementById('dashboard-cert-tbody');
  if (!certs || certs.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="py-10 px-5 text-center text-slate-400 text-sm">
          Belum ada sertifikat diterbitkan.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = certs
    .map(
      (cert) => `
      <tr class="hover:bg-sky-500/5 transition-colors">
        <td class="py-4 px-5 align-top">
          <p class="font-mono-code text-xs font-bold text-sky-300">${escapeHtml(cert.id)}</p>
          <p class="font-mono-code text-[11px] text-slate-400 mt-0.5">Blok #${cert.blockIndex ?? '-'}</p>
        </td>
        <td class="py-4 px-5 align-top">
          <p class="font-bold text-sky-50">${escapeHtml(cert.recipientName)}</p>
          <p class="font-mono-code text-xs text-slate-400 mt-0.5">NIM: ${escapeHtml(cert.recipientId)}</p>
        </td>
        <td class="py-4 px-5 align-top max-w-xs">
          <p class="font-medium text-sky-100 leading-snug">${escapeHtml(cert.programName)}</p>
          <p class="text-xs text-slate-400 mt-0.5 truncate">${escapeHtml(cert.issuer)}</p>
        </td>
        <td class="py-4 px-5 align-top whitespace-nowrap text-xs text-slate-300">
          ${escapeHtml(formatIndonesianDate(cert.issueDate))}
        </td>
        <td class="py-4 px-5 align-top whitespace-nowrap">
          ${renderStatusBadge(cert.status)}
        </td>
        <td class="py-4 px-5 align-top text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-2">
            <button
              type="button"
              data-action="quick-verify"
              data-id="${escapeHtml(cert.id)}"
              class="btn-glass px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <i data-lucide="shield-check" class="w-3.5 h-3.5 text-cyan-300"></i>
              <span>Verifikasi</span>
            </button>
            <button
              type="button"
              data-action="view-cert"
              data-id="${escapeHtml(cert.id)}"
              class="btn-glass px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <i data-lucide="eye" class="w-3.5 h-3.5 text-sky-300"></i>
              <span>Lihat Sertifikat</span>
            </button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');
}

// ==================== VIEW 2: TERBITKAN SERTIFIKAT ====================

function setupIssueView() {
  const dateInput = document.getElementById('input-issue-date');
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }

  const dropzone = document.getElementById('issue-dropzone');
  const fileInput = document.getElementById('issue-file-input');
  const clearBtn = document.getElementById('issue-file-clear');

  async function handleIssueFile(file) {
    if (!file) return;
    try {
      const hash = await computeFileSha256(file);
      state.issueFile = { fileName: file.name, fileHash: hash };
      document.getElementById('issue-file-name').textContent = file.name;
      document.getElementById('issue-file-hash').textContent = hash;
      document.getElementById('issue-file-preview').classList.remove('hidden');
      showToast(`Hash SHA-256 berkas "${file.name}" berhasil dihitung di browser.`, 'info');
    } catch (err) {
      showToast('Gagal menghitung hash SHA-256 berkas.', 'error');
    }
  }

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      handleIssueFile(e.target.files[0]);
    }
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleIssueFile(e.dataTransfer.files[0]);
    }
  });

  clearBtn.addEventListener('click', () => {
    state.issueFile = { fileName: null, fileHash: null };
    fileInput.value = '';
    document.getElementById('issue-file-preview').classList.add('hidden');
  });

  const form = document.getElementById('issue-form');
  form.addEventListener('reset', () => {
    state.issueFile = { fileName: null, fileHash: null };
    document.getElementById('issue-file-preview').classList.add('hidden');
    setTimeout(() => {
      if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    }, 0);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const payload = {
      recipientName: document.getElementById('input-recipient-name').value.trim(),
      recipientId: document.getElementById('input-recipient-id').value.trim(),
      programName: document.getElementById('input-program-name').value.trim(),
      issuer: document.getElementById('input-issuer').value.trim(),
      issueDate: document.getElementById('input-issue-date').value,
      fileName: state.issueFile.fileName,
      fileHash: state.issueFile.fileHash,
    };

    const submitBtn = document.getElementById('issue-submit-btn');
    const miningBox = document.getElementById('mining-indicator');

    submitBtn.disabled = true;
    miningBox.classList.remove('hidden');

    // Brief visual beat so the PoW mining indicator is clearly perceptible
    const [response] = await Promise.all([
      apiFetch('/api/certificates', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
      new Promise((resolve) => setTimeout(resolve, 420)),
    ]);

    submitBtn.disabled = false;
    miningBox.classList.add('hidden');

    if (!response.ok) {
      showToast(response.data.error || 'Gagal menerbitkan sertifikat.', 'error');
      return;
    }

    state.lastIssued = response.data;
    const { certificate, block, miningDurationMs, nonce } = response.data;

    document.getElementById('issue-guide-card').classList.add('hidden');
    document.getElementById('issue-result-card').classList.remove('hidden');

    document.getElementById('result-cert-id').textContent = certificate.id;
    document.getElementById('result-block-badge').textContent = `Blok #${block.index}`;
    document.getElementById('result-nonce').textContent = nonce.toLocaleString('id-ID');
    document.getElementById('result-duration').textContent = `${miningDurationMs} ms`;
    document.getElementById('result-data-hash').textContent = block.dataHash;
    document.getElementById('result-block-hash').textContent = block.hash;

    showToast(`Sertifikat ${certificate.id} berhasil diterbitkan & ditambang di Blok #${block.index} (Nonce: ${nonce}).`, 'success');
    loadOverview();
    refreshIcons();
  });

  document.getElementById('result-preview-btn').addEventListener('click', () => {
    if (!state.lastIssued) return;
    openCertificateModal(state.lastIssued.certificate, state.lastIssued.block);
  });

  document.getElementById('result-verify-btn').addEventListener('click', () => {
    if (!state.lastIssued) return;
    navigateAndVerify(state.lastIssued.certificate.id);
  });
}

// ==================== VIEW 3: VERIFIKASI PUBLIK ====================

async function loadQuickVerifyIds() {
  const { ok, data } = await apiFetch('/api/certificates');
  if (!ok) return;
  const container = document.getElementById('verify-quick-ids');
  const certs = data.certificates || [];

  container.innerHTML = certs
    .slice(0, 5)
    .map(
      (c) => `
      <button
        type="button"
        data-quick-id="${escapeHtml(c.id)}"
        class="font-mono-code text-[11px] px-2.5 py-1 rounded-lg bg-sky-500/10 hover:bg-sky-500/25 border border-sky-400/25 text-sky-200 transition-colors"
      >
        ${escapeHtml(c.id)}
      </button>
    `
    )
    .join('');
}

async function runVerifyById(certId) {
  const trimmed = String(certId || '').trim();
  if (!trimmed) return;

  document.getElementById('verify-id-input').value = trimmed;
  const { data } = await apiFetch(`/api/verify/${encodeURIComponent(trimmed)}`);
  renderVerificationResult(data);
}

async function runVerifyByFile(file) {
  if (!file) return;
  try {
    const fileHash = await computeFileSha256(file);
    showToast(`SHA-256 berkas dihitung (${fileHash.slice(0, 12)}...). Memeriksa ke Blockchain...`, 'info');
    const { data } = await apiFetch('/api/verify/file', {
      method: 'POST',
      body: JSON.stringify({ fileHash, fileName: file.name }),
    });
    renderVerificationResult(data);
  } catch (err) {
    showToast('Gagal memverifikasi berkas.', 'error');
  }
}

function renderVerificationResult(result) {
  state.lastVerified = result;
  const container = document.getElementById('verify-result-container');
  container.classList.remove('hidden');

  const banner = document.getElementById('verify-status-banner');
  const iconBox = document.getElementById('verify-status-icon');
  const badge = document.getElementById('verify-status-badge');
  const blockPill = document.getElementById('verify-block-pill');
  const title = document.getElementById('verify-status-title');
  const message = document.getElementById('verify-status-message');
  const viewCertBtn = document.getElementById('verify-view-cert-btn');
  const hashCompare = document.getElementById('verify-hash-compare');
  const certDetails = document.getElementById('verify-cert-details');

  if (result.status === 'VALID') {
    banner.className = 'glass-card rounded-2xl p-6 border-emerald-400/50 bg-emerald-950/30';
    iconBox.className = 'w-14 h-14 rounded-2xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 flex items-center justify-center shrink-0';
    iconBox.innerHTML = '<i data-lucide="shield-check" class="w-8 h-8"></i>';
    badge.className = 'px-3 py-1 rounded-full text-xs font-extrabold tracking-wide uppercase badge-valid';
    badge.textContent = 'STATUS: VALID';
    title.className = 'text-xl sm:text-2xl font-extrabold mt-2 text-emerald-200';
    title.textContent = 'COCOK (ASLI & UTUH)';
  } else if (result.status === 'TAMPERED_OFFCHAIN') {
    banner.className = 'glass-card rounded-2xl p-6 border-rose-500/60 bg-rose-950/40';
    iconBox.className = 'w-14 h-14 rounded-2xl bg-rose-500/20 border border-rose-400/50 text-rose-300 flex items-center justify-center shrink-0';
    iconBox.innerHTML = '<i data-lucide="shield-x" class="w-8 h-8"></i>';
    badge.className = 'px-3 py-1 rounded-full text-xs font-extrabold tracking-wide uppercase badge-danger';
    badge.textContent = 'STATUS: MANIPULASI OFF-CHAIN';
    title.className = 'text-xl sm:text-2xl font-extrabold mt-2 text-rose-200';
    title.textContent = 'TIDAK COCOK (TERINDIKASI MANIPULASI)';
  } else if (result.status === 'CHAIN_BROKEN') {
    banner.className = 'glass-card rounded-2xl p-6 border-rose-500/60 bg-rose-950/40';
    iconBox.className = 'w-14 h-14 rounded-2xl bg-rose-500/20 border border-rose-400/50 text-rose-300 flex items-center justify-center shrink-0';
    iconBox.innerHTML = '<i data-lucide="unlink" class="w-8 h-8"></i>';
    badge.className = 'px-3 py-1 rounded-full text-xs font-extrabold tracking-wide uppercase badge-danger';
    badge.textContent = 'STATUS: RANTAI BLOCKCHAIN RUSAK';
    title.className = 'text-xl sm:text-2xl font-extrabold mt-2 text-rose-200';
    title.textContent = 'TIDAK COCOK (TERINDIKASI MANIPULASI)';
  } else {
    banner.className = 'glass-card rounded-2xl p-6 border-amber-400/50 bg-amber-950/30';
    iconBox.className = 'w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-400/45 text-amber-300 flex items-center justify-center shrink-0';
    iconBox.innerHTML = '<i data-lucide="search-x" class="w-8 h-8"></i>';
    badge.className = 'px-3 py-1 rounded-full text-xs font-extrabold tracking-wide uppercase badge-warn';
    badge.textContent = 'TIDAK DITEMUKAN';
    title.className = 'text-xl sm:text-2xl font-extrabold mt-2 text-amber-200';
    title.textContent = 'Sertifikat Tidak Terdaftar';
  }

  message.textContent = result.message || '';

  if (result.block) {
    blockPill.classList.remove('hidden');
    blockPill.textContent = `Blok #${result.block.index} • Nonce: ${result.block.nonce}`;
  } else {
    blockPill.classList.add('hidden');
  }

  if (result.found && result.certificate) {
    hashCompare.classList.remove('hidden');
    certDetails.classList.remove('hidden');
    viewCertBtn.classList.remove('hidden');

    const offEl = document.getElementById('verify-offchain-hash');
    const onEl = document.getElementById('verify-onchain-hash');
    offEl.textContent = result.offChainHash || '-';
    onEl.textContent = result.onChainHash || '-';

    if (result.offChainMatchesOnChain) {
      offEl.className = 'font-mono-code text-xs break-all leading-relaxed text-emerald-300';
      onEl.className = 'font-mono-code text-xs break-all leading-relaxed text-emerald-300';
    } else {
      offEl.className = 'font-mono-code text-xs break-all leading-relaxed text-rose-300';
      onEl.className = 'font-mono-code text-xs break-all leading-relaxed text-amber-300';
    }

    document.getElementById('vd-id').textContent = result.certificate.id;
    document.getElementById('vd-name').textContent = result.certificate.recipientName;
    document.getElementById('vd-nim').textContent = result.certificate.recipientId;
    document.getElementById('vd-program').textContent = result.certificate.programName;
    document.getElementById('vd-issuer').textContent = result.certificate.issuer;
    document.getElementById('vd-date').textContent = formatIndonesianDate(result.certificate.issueDate);
  } else {
    hashCompare.classList.add('hidden');
    certDetails.classList.add('hidden');
    viewCertBtn.classList.add('hidden');
  }

  refreshIcons();
}

function setupVerifyView() {
  document.getElementById('verify-id-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('verify-id-input').value.trim();
    runVerifyById(id);
  });

  document.getElementById('verify-quick-ids').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-id]');
    if (!btn) return;
    runVerifyById(btn.dataset.quickId);
  });

  const dropzone = document.getElementById('verify-dropzone');
  const fileInput = document.getElementById('verify-file-input');

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      runVerifyByFile(e.target.files[0]);
      fileInput.value = '';
    }
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      runVerifyByFile(e.dataTransfer.files[0]);
    }
  });

  document.getElementById('verify-view-cert-btn').addEventListener('click', () => {
    if (!state.lastVerified || !state.lastVerified.certificate) return;
    openCertificateModal(state.lastVerified.certificate, state.lastVerified.block);
  });
}

function navigateAndVerify(certId) {
  switchTab('verify');
  runVerifyById(certId);
}

// ==================== VIEW 4: BLOCKCHAIN EXPLORER ====================

async function loadExplorer() {
  const [blocksRes, certsRes] = await Promise.all([
    apiFetch('/api/blocks'),
    apiFetch('/api/certificates'),
  ]);

  if (!blocksRes.ok) {
    showToast('Gagal memuat data Blockchain Explorer.', 'error');
    return;
  }

  state.blocksData = blocksRes.data;
  const blocks = blocksRes.data.blocks || [];
  const certs = certsRes.ok ? certsRes.data.certificates || [] : [];

  updateGlobalChainIndicators(blocksRes.data.isChainValid, blocksRes.data.brokenBlockCount);

  // Explorer header status pill
  const statusPill = document.getElementById('explorer-status-pill');
  if (blocksRes.data.isChainValid) {
    statusPill.className = 'px-4 py-2 rounded-xl text-xs font-bold badge-valid flex items-center gap-2 self-start md:self-auto';
    statusPill.innerHTML = '<i data-lucide="shield-check" class="w-4 h-4"></i><span>Seluruh Rantai Valid (' + blocks.length + ' Blok)</span>';
  } else {
    statusPill.className = 'px-4 py-2 rounded-xl text-xs font-bold badge-danger flex items-center gap-2 self-start md:self-auto';
    statusPill.innerHTML = `<i data-lucide="shield-alert" class="w-4 h-4"></i><span>Rantai Rusak (${blocksRes.data.brokenBlockCount} Blok Terdampak)</span>`;
  }

  // Populate tamper selects
  const certSelect = document.getElementById('select-tamper-cert');
  certSelect.innerHTML = certs
    .map(
      (c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.id)} — ${escapeHtml(c.recipientName)}</option>`
    )
    .join('');

  const blockSelect = document.getElementById('select-tamper-block');
  blockSelect.innerHTML = blocks
    .map(
      (b) => `<option value="${b.index}">Blok #${b.index} (${escapeHtml(b.certificateId)})</option>`
    )
    .join('');
  if (blocks.length > 1) {
    blockSelect.value = '1';
  }

  renderBlockchainList(blocks);
  refreshIcons();
}

function renderBlockchainList(blocks) {
  const list = document.getElementById('explorer-chain-list');
  if (!blocks || blocks.length === 0) {
    list.innerHTML = '<div class="glass-card rounded-2xl p-8 text-center text-slate-400">Belum ada blok di ledger.</div>';
    return;
  }

  list.innerHTML = blocks
    .map((block, idx) => {
      const isGenesis = block.index === 0;
      const validBlock = block.isChainValid;
      const offChainMismatch =
        block.certificateSummary && !block.certificateSummary.offChainMatchesOnChain;

      const cardBorderClass = validBlock
        ? 'border-sky-400/30'
        : 'border-rose-500/65 bg-rose-950/25 shadow-[0_0_28px_-6px_rgba(244,63,94,0.45)]';

      const connectorHtml =
        idx > 0
          ? `
          <div class="flex flex-col items-center py-0.5">
            <div class="${block.isPrevHashValid && block.isChainValid ? 'chain-connector-valid' : 'chain-connector-broken'}"></div>
            ${
              !block.isPrevHashValid
                ? '<span class="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full badge-danger my-1">Tautan Previous Hash Putus (Cascading Effect)</span>'
                : !block.isChainValid
                ? '<span class="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full badge-danger my-1">Terdampak Rantai Rusak (Cascading Effect)</span>'
                : ''
            }
          </div>
        `
          : '';

      const badges = [];
      if (isGenesis) {
        badges.push('<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold badge-info">GENESIS BLOCK</span>');
      }
      if (block.isHashValid) {
        badges.push('<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold badge-valid">Hash Valid (PoW 000)</span>');
      } else {
        badges.push('<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold badge-danger">Hash Rusak (Avalanche Effect)</span>');
      }
      if (block.isCascadeAffected) {
        badges.push('<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold badge-danger">Cascading Invalid</span>');
      }
      if (offChainMismatch) {
        badges.push('<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold badge-warn">Off-Chain Tidak Cocok</span>');
      }

      return `
        ${connectorHtml}
        <article class="glass-card rounded-2xl p-5 sm:p-6 ${cardBorderClass}">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-sky-300/15">
            <div class="flex items-center gap-3">
              <div class="w-11 h-11 rounded-xl flex items-center justify-center font-mono-code font-bold text-sm ${
                validBlock
                  ? 'bg-blue-500/20 border border-sky-400/40 text-sky-200'
                  : 'bg-rose-500/25 border border-rose-400/50 text-rose-200'
              }">
                #${block.index}
              </div>
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h4 class="font-bold text-sky-50 text-base">
                    Blok #${block.index}
                  </h4>
                  <span class="font-mono-code text-xs text-cyan-300">${escapeHtml(block.certificateId)}</span>
                </div>
                <p class="text-xs text-slate-400 mt-0.5">
                  ${escapeHtml(formatDateTime(block.timestamp))} • Nonce: <span class="font-mono-code text-sky-200 font-semibold">${block.nonce}</span>
                </p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              ${badges.join('')}
            </div>
          </div>

          ${
            block.certificateSummary
              ? `
            <div class="mt-3.5 px-3.5 py-2.5 rounded-xl bg-slate-950/40 border border-sky-300/15 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span class="text-slate-400">Penerima:</span>
                <span class="font-semibold text-sky-100 ml-1">${escapeHtml(block.certificateSummary.recipientName)}</span>
                <span class="text-slate-500 mx-1.5">•</span>
                <span class="text-slate-300">${escapeHtml(block.certificateSummary.programName)}</span>
              </div>
              <button
                type="button"
                data-action="quick-verify"
                data-id="${escapeHtml(block.certificateId)}"
                class="text-cyan-300 hover:text-cyan-200 font-semibold inline-flex items-center gap-1"
              >
                <i data-lucide="shield-check" class="w-3.5 h-3.5"></i>
                <span>Verifikasi</span>
              </button>
            </div>
          `
              : ''
          }

          <div class="mt-4 grid grid-cols-1 gap-2.5 text-xs">
            <div class="p-3 rounded-xl bg-slate-950/50 border border-sky-300/15">
              <span class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Previous Hash</span>
              <p class="font-mono-code text-[11px] break-all mt-1 ${
                block.isPrevHashValid ? 'text-slate-300' : 'text-rose-300 font-semibold'
              }">${escapeHtml(block.previousHash)}</p>
            </div>

            <div class="p-3 rounded-xl bg-slate-950/50 border border-sky-300/15">
              <span class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Data Hash (On-Chain Payload)</span>
              <p class="font-mono-code text-[11px] break-all mt-1 text-sky-300">${escapeHtml(block.dataHash)}</p>
            </div>

            <div class="p-3 rounded-xl bg-slate-950/50 border ${
              block.isHashValid ? 'border-emerald-400/25' : 'border-rose-500/45'
            }">
              <div class="flex items-center justify-between">
                <span class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Block Hash (Tersimpan)</span>
                <span class="font-mono-code text-[10px] ${
                  block.isHashValid ? 'text-emerald-300' : 'text-rose-300'
                }">${block.isHashValid ? 'PoW Terverifikasi' : 'TIDAK COCOK'}</span>
              </div>
              <p class="font-mono-code text-[11px] break-all mt-1 ${
                block.isHashValid ? 'text-emerald-300' : 'text-rose-300'
              }">${escapeHtml(block.hash)}</p>

              ${
                !block.isHashValid
                  ? `
                <div class="mt-2.5 pt-2.5 border-t border-rose-500/30">
                  <span class="text-[11px] uppercase tracking-wider text-amber-300 font-bold">Hash Hasil Hitung Ulang (Avalanche Effect):</span>
                  <p class="font-mono-code text-[11px] break-all mt-1 text-amber-200">${escapeHtml(block.recalculatedHash)}</p>
                </div>
              `
                  : ''
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function setupExplorerActions() {
  document.getElementById('btn-tamper-offchain').addEventListener('click', async () => {
    const certId = document.getElementById('select-tamper-cert').value;
    if (!certId) return;
    const { ok, data } = await apiFetch(`/api/demo/tamper-offchain/${encodeURIComponent(certId)}`, {
      method: 'POST',
    });
    if (!ok) {
      showToast(data.message || 'Gagal menjalankan simulasi manipulasi Off-Chain.', 'error');
      return;
    }
    showToast(data.message, 'warn');
    await Promise.all([loadExplorer(), loadOverview()]);
  });

  document.getElementById('btn-tamper-block').addEventListener('click', async () => {
    const blockIdx = document.getElementById('select-tamper-block').value;
    if (blockIdx === '') return;
    const { ok, data } = await apiFetch(`/api/demo/tamper-block/${encodeURIComponent(blockIdx)}`, {
      method: 'POST',
    });
    if (!ok) {
      showToast(data.message || 'Gagal menjalankan simulasi manipulasi blok.', 'error');
      return;
    }
    showToast(data.message, 'error');
    await Promise.all([loadExplorer(), loadOverview()]);
  });

  document.getElementById('btn-reset-demo').addEventListener('click', async () => {
    const { ok, data } = await apiFetch('/api/demo/reset', { method: 'POST' });
    if (!ok) {
      showToast('Gagal mereset data demo.', 'error');
      return;
    }
    showToast(data.message, 'success');
    document.getElementById('verify-result-container').classList.add('hidden');
    await Promise.all([loadExplorer(), loadOverview(), loadQuickVerifyIds()]);
  });
}

// ==================== CERTIFICATE MODAL ====================

function openCertificateModal(certificate, block) {
  document.getElementById('cert-modal-id').textContent = certificate.id;
  document.getElementById('cert-modal-name').textContent = certificate.recipientName;
  document.getElementById('cert-modal-nim').textContent = certificate.recipientId;
  document.getElementById('cert-modal-program').textContent = certificate.programName;
  document.getElementById('cert-modal-issuer').textContent = certificate.issuer;
  document.getElementById('cert-modal-date').textContent = formatIndonesianDate(certificate.issueDate);

  const blockIndex = block ? block.index : certificate.blockIndex ?? '-';
  const nonce = block ? block.nonce : certificate.nonce ?? '-';
  const dataHash = block ? block.dataHash : certificate.onChainHash || '-';
  const blockHash = block ? block.hash : certificate.blockHash || '-';

  document.getElementById('cert-modal-block-info').textContent = `Blok #${blockIndex} • Nonce: ${nonce}`;
  document.getElementById('cert-modal-datahash').textContent = dataHash;
  document.getElementById('cert-modal-blockhash').textContent = blockHash;

  document.getElementById('certificate-modal').classList.remove('hidden');
  refreshIcons();
}

function closeCertificateModal() {
  document.getElementById('certificate-modal').classList.add('hidden');
}

function setupModal() {
  document.getElementById('modal-close-btn').addEventListener('click', closeCertificateModal);
  document.getElementById('modal-print-btn').addEventListener('click', () => window.print());
  document.getElementById('certificate-modal').addEventListener('click', (e) => {
    if (e.target.id === 'certificate-modal') closeCertificateModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeCertificateModal();
  });
}

// ==================== GLOBAL EVENT DELEGATION & INIT ====================

document.addEventListener('DOMContentLoaded', () => {
  // Sidebar navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // In-page navigation buttons
  document.body.addEventListener('click', async (e) => {
    const gotoBtn = e.target.closest('[data-goto]');
    if (gotoBtn) {
      switchTab(gotoBtn.dataset.goto);
      return;
    }

    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;

    const action = actionBtn.dataset.action;
    const certId = actionBtn.dataset.id;

    if (action === 'quick-verify' && certId) {
      navigateAndVerify(certId);
    } else if (action === 'view-cert' && certId) {
      const { ok, data } = await apiFetch(`/api/verify/${encodeURIComponent(certId)}`);
      if (ok && data.certificate) {
        openCertificateModal(data.certificate, data.block);
      } else {
        showToast('Gagal memuat detail sertifikat.', 'error');
      }
    }
  });

  document.getElementById('sidebar-refresh-btn').addEventListener('click', async () => {
    await loadOverview();
    if (state.activeTab === 'explorer') await loadExplorer();
    showToast('Ledger Blockchain berhasil disinkronkan.', 'info');
  });

  document.getElementById('dash-refresh-btn').addEventListener('click', async () => {
    await loadOverview();
    showToast('Data dashboard diperbarui.', 'info');
  });

  setupIssueView();
  setupVerifyView();
  setupExplorerActions();
  setupModal();

  refreshIcons();
  loadOverview();
});
