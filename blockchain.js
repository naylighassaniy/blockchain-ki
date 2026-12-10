'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const CERTIFICATES_FILE = path.join(DATA_DIR, 'certificates.json');
const BLOCKS_FILE = path.join(DATA_DIR, 'blocks.json');

const DIFFICULTY = 3;
const TARGET_PREFIX = '0'.repeat(DIFFICULTY);
const GENESIS_PREV_HASH = '0'.repeat(64);

/**
 * Compute SHA-256 hex digest of a string.
 */
function sha256(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

/**
 * Compute canonical SHA-256 hash of an off-chain certificate record.
 * Uses deterministic key order so hash verification is always consistent.
 */
function computeCertificateHash(cert) {
  const canonicalPayload = {
    id: cert.id || '',
    recipientName: cert.recipientName || '',
    recipientId: cert.recipientId || '',
    programName: cert.programName || '',
    issuer: cert.issuer || '',
    issueDate: cert.issueDate || '',
    fileName: cert.fileName || null,
    fileHash: cert.fileHash || null,
  };
  return sha256(JSON.stringify(canonicalPayload));
}

/**
 * Compute SHA-256 hash of a block from its core immutable fields.
 */
function calculateBlockHash(block) {
  const payload = [
    block.index,
    block.timestamp,
    block.certificateId,
    block.dataHash,
    block.previousHash,
    block.nonce,
  ].join('|');
  return sha256(payload);
}

/**
 * Mine a block with Proof of Work (hash must start with TARGET_PREFIX).
 */
function mineBlock({ index, timestamp, certificateId, dataHash, previousHash }) {
  const startTime = process.hrtime.bigint();
  let nonce = 0;
  let hash = '';

  while (true) {
    hash = calculateBlockHash({
      index,
      timestamp,
      certificateId,
      dataHash,
      previousHash,
      nonce,
    });
    if (hash.startsWith(TARGET_PREFIX)) {
      break;
    }
    nonce += 1;
  }

  const endTime = process.hrtime.bigint();
  const miningDurationMs = Math.max(1, Math.round(Number(endTime - startTime) / 1e6));

  return {
    block: {
      index,
      timestamp,
      certificateId,
      dataHash,
      previousHash,
      nonce,
      hash,
    },
    miningDurationMs,
    nonce,
  };
}

/**
 * Ensure /data directory exists.
 */
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    return fallback;
  }
}

function writeJsonFile(filePath, data) {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function getCertificates() {
  return readJsonFile(CERTIFICATES_FILE, []);
}

function saveCertificates(certificates) {
  writeJsonFile(CERTIFICATES_FILE, certificates);
}

function getBlocks() {
  return readJsonFile(BLOCKS_FILE, []);
}

function saveBlocks(blocks) {
  writeJsonFile(BLOCKS_FILE, blocks);
}

/**
 * Create Genesis Block #0.
 */
function createGenesisBlock() {
  const timestamp = new Date().toISOString();
  const { block } = mineBlock({
    index: 0,
    timestamp,
    certificateId: 'GENESIS',
    dataHash: sha256('VERICHAIN_GENESIS_BLOCK_V1'),
    previousHash: GENESIS_PREV_HASH,
  });
  return block;
}

/**
 * Generate a readable unique certificate ID (e.g. CERT-2026-A8F3C2).
 */
function generateCertificateId() {
  const year = new Date().getFullYear();
  const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `CERT-${year}-${randomHex}`;
}

/**
 * Issue a new certificate: save off-chain record and mine on-chain block.
 */
function issueCertificate(payload, customId = null, customTimestamp = null) {
  const certificates = getCertificates();
  let blocks = getBlocks();

  if (blocks.length === 0) {
    blocks = [createGenesisBlock()];
  }

  const id = customId || generateCertificateId();
  const createdAt = customTimestamp || new Date().toISOString();

  const certificate = {
    id,
    recipientName: String(payload.recipientName || '').trim(),
    recipientId: String(payload.recipientId || '').trim(),
    programName: String(payload.programName || '').trim(),
    issuer: String(payload.issuer || '').trim(),
    issueDate: String(payload.issueDate || '').trim(),
    fileName: payload.fileName ? String(payload.fileName).trim() : null,
    fileHash: payload.fileHash ? String(payload.fileHash).trim().toLowerCase() : null,
    createdAt,
  };

  const dataHash = computeCertificateHash(certificate);
  const latestBlock = blocks[blocks.length - 1];

  const { block, miningDurationMs, nonce } = mineBlock({
    index: latestBlock.index + 1,
    timestamp: createdAt,
    certificateId: certificate.id,
    dataHash,
    previousHash: latestBlock.hash,
  });

  certificates.push(certificate);
  blocks.push(block);

  saveCertificates(certificates);
  saveBlocks(blocks);

  return {
    certificate,
    block,
    miningDurationMs,
    nonce,
  };
}

/**
 * Validate the entire blockchain ledger.
 * Detects both Avalanche Effect (hash mismatch on tampered block)
 * and Cascading Effect (broken previousHash linkage on downstream blocks).
 */
function validateChain(blocksInput = null) {
  const blocks = blocksInput || getBlocks();
  if (!blocks || blocks.length === 0) {
    return {
      isChainValid: false,
      totalBlocks: 0,
      brokenBlockCount: 0,
      firstBrokenIndex: null,
      blocks: [],
    };
  }

  let chainIntactSoFar = true;
  let brokenBlockCount = 0;
  let firstBrokenIndex = null;
  const evaluatedBlocks = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const recalculatedHash = calculateBlockHash(block);
    const hasValidPow = block.hash.startsWith(TARGET_PREFIX);
    const isHashValid = block.hash === recalculatedHash && hasValidPow;

    let isPrevHashValid = false;
    if (i === 0) {
      isPrevHashValid = block.previousHash === GENESIS_PREV_HASH;
    } else {
      const prevEval = evaluatedBlocks[i - 1];
      isPrevHashValid =
        block.previousHash === blocks[i - 1].hash &&
        block.previousHash === prevEval.recalculatedHash;
    }

    const isBlockSelfValid = isHashValid && isPrevHashValid;
    if (!isBlockSelfValid && chainIntactSoFar) {
      chainIntactSoFar = false;
      firstBrokenIndex = block.index;
    }

    const isChainValid = chainIntactSoFar && isBlockSelfValid;
    const isCascadeAffected = !isChainValid && isHashValid;

    if (!isChainValid) {
      brokenBlockCount += 1;
    }

    evaluatedBlocks.push({
      ...block,
      recalculatedHash,
      hasValidPow,
      isHashValid,
      isPrevHashValid,
      isChainValid,
      isCascadeAffected,
    });
  }

  return {
    isChainValid: chainIntactSoFar,
    totalBlocks: blocks.length,
    brokenBlockCount,
    firstBrokenIndex,
    blocks: evaluatedBlocks,
  };
}

/**
 * Verify a certificate by ID against Off-Chain storage and On-Chain ledger.
 */
function verifyCertificateById(certId) {
  const normalizedId = String(certId || '').trim().toUpperCase();
  const certificates = getCertificates();
  const chainReport = validateChain();

  const certificate = certificates.find(
    (c) => String(c.id || '').toUpperCase() === normalizedId
  );
  const block = chainReport.blocks.find(
    (b) => String(b.certificateId || '').toUpperCase() === normalizedId
  );

  if (!certificate && !block) {
    return {
      found: false,
      status: 'NOT_FOUND',
      message: `Sertifikat dengan ID "${certId}" tidak ditemukan di database Off-Chain maupun ledger Blockchain.`,
    };
  }

  if (!certificate || !block) {
    return {
      found: true,
      status: 'CHAIN_BROKEN',
      message: 'Ketidakkonsistenan data antara database Off-Chain dan ledger On-Chain.',
      certificate: certificate || null,
      block: block || null,
      offChainHash: certificate ? computeCertificateHash(certificate) : null,
      onChainHash: block ? block.dataHash : null,
      offChainMatchesOnChain: false,
      isChainValid: chainReport.isChainValid,
      chainSummary: {
        totalBlocks: chainReport.totalBlocks,
        brokenBlockCount: chainReport.brokenBlockCount,
        firstBrokenIndex: chainReport.firstBrokenIndex,
      },
    };
  }

  const offChainHash = computeCertificateHash(certificate);
  const onChainHash = block.dataHash;
  const offChainMatchesOnChain = offChainHash === onChainHash;

  let status = 'VALID';
  let message =
    'Sertifikat ASLI & UTUH. Hash data Off-Chain cocok 100% dengan rekaman On-Chain dan seluruh rantai blok valid.';

  if (!chainReport.isChainValid) {
    status = 'CHAIN_BROKEN';
    message = offChainMatchesOnChain
      ? `Integritas rantai blok RUSAK (terdeteksi mulai Blok #${chainReport.firstBrokenIndex}). Ledger On-Chain telah dimanipulasi.`
      : `Integritas rantai blok RUSAK (Blok #${chainReport.firstBrokenIndex}) DAN hash Off-Chain tidak cocok dengan On-Chain.`;
  } else if (!offChainMatchesOnChain) {
    status = 'TAMPERED_OFFCHAIN';
    message =
      'TERINDIKASI MANIPULASI OFF-CHAIN! Data sertifikat di database telah diubah sehingga hash SHA-256 tidak lagi cocok dengan catatan abadi di Blockchain.';
  }

  return {
    found: true,
    status,
    message,
    certificate,
    block,
    offChainHash,
    onChainHash,
    offChainMatchesOnChain,
    isChainValid: chainReport.isChainValid,
    chainSummary: {
      totalBlocks: chainReport.totalBlocks,
      brokenBlockCount: chainReport.brokenBlockCount,
      firstBrokenIndex: chainReport.firstBrokenIndex,
    },
  };
}

/**
 * Verify a certificate by client-computed SHA-256 fileHash.
 */
function verifyCertificateByFileHash(fileHash, fileName = null) {
  const normalizedHash = String(fileHash || '').trim().toLowerCase();
  const certificates = getCertificates();
  const matchedCert = certificates.find(
    (c) => c.fileHash && c.fileHash.toLowerCase() === normalizedHash
  );

  if (!matchedCert) {
    return {
      found: false,
      status: 'NOT_FOUND',
      fileHash: normalizedHash,
      fileName: fileName || null,
      message:
        'Tidak ditemukan sertifikat terdaftar yang cocok dengan sidik jari SHA-256 file yang diunggah.',
    };
  }

  const result = verifyCertificateById(matchedCert.id);
  return {
    ...result,
    matchedBy: 'fileHash',
    uploadedFileHash: normalizedHash,
    uploadedFileName: fileName || null,
  };
}

/**
 * Demo simulation: tamper off-chain certificate recipientName without touching blocks.json.
 */
function tamperOffChain(certId) {
  const normalizedId = String(certId || '').trim().toUpperCase();
  const certificates = getCertificates();
  const idx = certificates.findIndex(
    (c) => String(c.id || '').toUpperCase() === normalizedId
  );

  if (idx === -1) {
    return { ok: false, message: `Sertifikat "${certId}" tidak ditemukan.` };
  }

  const originalName = certificates[idx].recipientName;
  const tamperedName = originalName.includes('[DIMANIPULASI]')
    ? `${originalName}!`
    : `${originalName} [DIMANIPULASI]`;

  certificates[idx] = {
    ...certificates[idx],
    recipientName: tamperedName,
  };
  saveCertificates(certificates);

  return {
    ok: true,
    certificate: certificates[idx],
    originalName,
    tamperedName,
    message: `Data Off-Chain untuk ${certificates[idx].id} berhasil dimanipulasi ("${originalName}" -> "${tamperedName}") tanpa memperbarui Blockchain.`,
  };
}

/**
 * Demo simulation: tamper dataHash of a specific block without re-mining.
 */
function tamperBlock(blockIndex) {
  const idx = Number(blockIndex);
  const blocks = getBlocks();

  if (!Number.isInteger(idx) || idx < 0 || idx >= blocks.length) {
    return { ok: false, message: `Blok #${blockIndex} tidak ditemukan.` };
  }

  const originalDataHash = blocks[idx].dataHash;
  const mutatedPrefix = originalDataHash.startsWith('deadbeef') ? 'cafebabe' : 'deadbeef';
  const tamperedDataHash = mutatedPrefix + originalDataHash.slice(8);

  blocks[idx] = {
    ...blocks[idx],
    dataHash: tamperedDataHash,
  };
  saveBlocks(blocks);

  const chainReport = validateChain(blocks);
  return {
    ok: true,
    block: chainReport.blocks[idx],
    originalDataHash,
    tamperedDataHash,
    isChainValid: chainReport.isChainValid,
    brokenBlockCount: chainReport.brokenBlockCount,
    message: `Data hash pada Blok #${idx} telah diubah tanpa mining ulang. Efek Avalanche & Cascading aktif pada ${chainReport.brokenBlockCount} blok.`,
  };
}

/**
 * Reset storage and seed 3 realistic Indonesian certificates with mined blocks.
 */
function resetAndSeed() {
  ensureDataDir();
  const genesis = createGenesisBlock();
  saveCertificates([]);
  saveBlocks([genesis]);

  const samples = [
    {
      id: 'CERT-2026-UI01A9',
      recipientName: 'Aisyah Putri Ramadhani',
      recipientId: '2106701842',
      programName: 'Sertifikasi Keamanan Siber & Kriptografi Terapan',
      issuer: 'Fakultas Ilmu Komputer — Universitas Indonesia',
      issueDate: '2026-08-17',
      fileName: 'sertifikat-aisyah-kriptografi.pdf',
      fileHash: sha256('SAMPLE_PDF_AISYAH_PUTRI_RAMADHANI_2026'),
      timestamp: '2026-08-17T09:15:00.000Z',
    },
    {
      id: 'CERT-2026-ITB2B4',
      recipientName: 'Budi Santoso Pratama',
      recipientId: '13521094',
      programName: 'Arsitektur Blockchain & Sistem Terdistribusi',
      issuer: 'Sekolah Teknik Elektro dan Informatika — ITB',
      issueDate: '2026-09-04',
      fileName: 'sertifikat-budi-blockchain.pdf',
      fileHash: sha256('SAMPLE_PDF_BUDI_SANTOSO_PRATAMA_2026'),
      timestamp: '2026-09-04T13:40:00.000Z',
    },
    {
      id: 'CERT-2026-UGM3C7',
      recipientName: 'Dimas Mahendra Wijaya',
      recipientId: '22/493812/PA/21205',
      programName: 'Rekayasa Perangkat Lunak & Integritas Data Digital',
      issuer: 'Departemen Ilmu Komputer dan Elektronika — UGM',
      issueDate: '2026-10-12',
      fileName: null,
      fileHash: null,
      timestamp: '2026-10-12T10:25:00.000Z',
    },
  ];

  const issued = [];
  for (const item of samples) {
    issued.push(issueCertificate(item, item.id, item.timestamp));
  }

  return {
    genesis,
    issuedCount: issued.length,
    certificates: getCertificates(),
    blocks: getBlocks(),
  };
}

/**
 * Initialize storage on startup: auto-seed if /data is empty or missing.
 */
function initializeStorage() {
  ensureDataDir();
  const certs = getCertificates();
  const blocks = getBlocks();
  if (blocks.length === 0 || certs.length === 0) {
    return resetAndSeed();
  }
  return null;
}

module.exports = {
  DIFFICULTY,
  TARGET_PREFIX,
  GENESIS_PREV_HASH,
  sha256,
  computeCertificateHash,
  calculateBlockHash,
  mineBlock,
  getCertificates,
  getBlocks,
  issueCertificate,
  validateChain,
  verifyCertificateById,
  verifyCertificateByFileHash,
  tamperOffChain,
  tamperBlock,
  resetAndSeed,
  initializeStorage,
};
