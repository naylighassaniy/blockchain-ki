'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');

const BASE_URL = process.env.VERICHAIN_URL || 'http://127.0.0.1:3000';
const FAST_MODE = process.argv.includes('--fast');

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  blue: '\x1b[34m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, FAST_MODE ? 0 : ms));
}

function header(step, title) {
  console.log(`\n${C.cyan}${C.bold}[${step}] ${title}${C.reset}`);
}

function info(label, value) {
  console.log(`  ${C.dim}${label}:${C.reset} ${value}`);
}

async function api(endpoint, options = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json();
  return { status: res.status, ok: res.ok, data };
}

async function isServerUp() {
  try {
    const res = await fetch(`${BASE_URL}/api/overview`);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await isServerUp()) {
    console.log(`${C.green}Server VeriChain aktif di ${BASE_URL}${C.reset}`);
    return null;
  }

  console.log(`${C.yellow}Menyalakan server VeriChain sementara...${C.reset}`);
  const proc = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    stdio: 'ignore',
  });

  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    if (await isServerUp()) {
      console.log(`${C.green}Server siap di ${BASE_URL}${C.reset}`);
      return proc;
    }
  }

  proc.kill();
  throw new Error('Gagal menjalankan server VeriChain.');
}

async function runDemo() {
  let spawnedServer = null;

  try {
    console.log(`${C.blue}${C.bold}Demo VeriChain${C.reset}`);

    spawnedServer = await ensureServer();

    header(1, 'Reset Data & Cek Status Awal');
    await api('/api/demo/reset', { method: 'POST' });
    const ov = await api('/api/overview');
    info('Total Sertifikat (Off-Chain)', ov.data.totalCertificates);
    info('Total Blok (On-Chain)', `${ov.data.totalBlocks} (termasuk Genesis Block #0)`);
    info('Integritas Rantai', ov.data.isChainValid ? `${C.green}VALID & UTUH${C.reset}` : `${C.red}RUSAK${C.reset}`);
    info('Difficulty PoW', `${ov.data.difficulty} (Prefix: "${ov.data.targetPrefix}")`);
    await sleep(900);

    header(2, 'Terbitkan Sertifikat Baru + Mining PoW');
    const sampleFileHash = crypto
      .createHash('sha256')
      .update('FILE_PDF_DEMO_VERICHAIN_2026')
      .digest('hex');

    const issueRes = await api('/api/certificates', {
      method: 'POST',
      body: JSON.stringify({
        recipientName: 'Nayla Ghassaniy',
        recipientId: '2206012345',
        programName: 'Keamanan Informasi & Sistem Blockchain',
        issuer: 'Fakultas Ilmu Komputer',
        issueDate: '2026-12-11',
        fileName: 'sertifikat-nayla-demo.pdf',
        fileHash: sampleFileHash,
      }),
    });

    const cert = issueRes.data.certificate;
    const block = issueRes.data.block;
    info('ID Sertifikat', `${C.bold}${cert.id}${C.reset}`);
    info('Penerima', `${cert.recipientName} (${cert.recipientId})`);
    info('Blok Ditambang', `#${block.index}`);
    info('Nonce Ditemukan', issueRes.data.nonce);
    info('Durasi Mining', `${issueRes.data.miningDurationMs} ms`);
    info('Data Hash (Off-Chain)', block.dataHash);
    info('Block Hash (PoW)', `${C.green}${block.hash}${C.reset}`);
    await sleep(1000);

    header(3, 'Verifikasi Sertifikat (ID & File SHA-256)');
    const verifyIdRes = await api(`/api/verify/${encodeURIComponent(cert.id)}`);
    info('Status Verifikasi ID', `${C.green}${verifyIdRes.data.status}${C.reset}`);
    info('Hash Off-Chain == On-Chain', verifyIdRes.data.offChainMatchesOnChain ? `${C.green}COCOK${C.reset}` : `${C.red}TIDAK COCOK${C.reset}`);

    const verifyFileRes = await api('/api/verify/file', {
      method: 'POST',
      body: JSON.stringify({
        fileHash: sampleFileHash,
        fileName: 'sertifikat-nayla-demo.pdf',
      }),
    });
    info('Status Verifikasi File', `${C.green}${verifyFileRes.data.status}${C.reset} (${verifyFileRes.data.certificate.id})`);
    await sleep(1000);

    header(4, 'Simulasi Manipulasi Off-Chain');
    const tamperOff = await api(`/api/demo/tamper-offchain/${encodeURIComponent(cert.id)}`, {
      method: 'POST',
    });
    info('Aksi', tamperOff.data.message);

    const verifyAfterOff = await api(`/api/verify/${encodeURIComponent(cert.id)}`);
    info('Status Setelah Manipulasi', `${C.red}${verifyAfterOff.data.status}${C.reset}`);
    info('Hash Off-Chain (Baru)', `${C.red}${verifyAfterOff.data.offChainHash}${C.reset}`);
    info('Hash On-Chain (Asli)', `${C.yellow}${verifyAfterOff.data.onChainHash}${C.reset}`);
    await sleep(1000);

    header(5, 'Simulasi Manipulasi Blok #1 (Avalanche & Cascading)');
    const tamperBlk = await api('/api/demo/tamper-block/1', { method: 'POST' });
    info('Aksi', tamperBlk.data.message);

    const blocksRes = await api('/api/blocks');
    info('Integritas Rantai', blocksRes.data.isChainValid ? `${C.green}VALID${C.reset}` : `${C.red}RUSAK (${blocksRes.data.brokenBlockCount} Blok Terdampak)${C.reset}`);
    for (const b of blocksRes.data.blocks) {
      const statusStr = b.isChainValid
        ? `${C.green}VALID${C.reset}`
        : `${C.red}RUSAK${C.reset} (HashValid=${b.isHashValid}, PrevValid=${b.isPrevHashValid})`;
      info(`Blok #${b.index} (${b.certificateId})`, statusStr);
    }
    await sleep(1000);

    header(6, 'Reset Data Demo');
    const resetEnd = await api('/api/demo/reset', { method: 'POST' });
    const ovEnd = await api('/api/overview');
    info('Status Reset', resetEnd.data.message);
    info('Integritas Akhir', ovEnd.data.isChainValid ? `${C.green}VALID & UTUH (${ovEnd.data.totalBlocks} Blok)${C.reset}` : `${C.red}RUSAK${C.reset}`);

    console.log(`\n${C.green}Demo selesai.${C.reset}\n`);
  } catch (err) {
    console.error(`\n${C.red}Demo gagal: ${err.message}${C.reset}`);
    process.exitCode = 1;
  } finally {
    if (spawnedServer) {
      spawnedServer.kill();
    }
  }
}

runDemo();
