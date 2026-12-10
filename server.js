'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const blockchain = require('./blockchain');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readRequestBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('INVALID_JSON'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function enrichCertificates() {
  const certificates = blockchain.getCertificates();
  const chainReport = blockchain.validateChain();
  const blockMap = new Map();
  for (const b of chainReport.blocks) {
    blockMap.set(b.certificateId, b);
  }

  return certificates
    .map((cert) => {
      const block = blockMap.get(cert.id) || null;
      const offChainHash = blockchain.computeCertificateHash(cert);
      const onChainHash = block ? block.dataHash : null;
      const offChainMatchesOnChain = Boolean(block && offChainHash === onChainHash);

      let status = 'VALID';
      if (!chainReport.isChainValid || !block) {
        status = 'CHAIN_BROKEN';
      } else if (!offChainMatchesOnChain) {
        status = 'TAMPERED_OFFCHAIN';
      }

      return {
        ...cert,
        blockIndex: block ? block.index : null,
        blockHash: block ? block.hash : null,
        nonce: block ? block.nonce : null,
        offChainHash,
        onChainHash,
        status,
      };
    })
    .reverse();
}

function serveStaticFile(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolvedPath = path.normalize(path.join(PUBLIC_DIR, safePath));

  if (!resolvedPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Akses ditolak');
    return;
  }

  fs.stat(resolvedPath, (err, stats) => {
    if (err || !stats.isFile()) {
      // SPA fallback for unknown non-API routes
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(indexPath, (idxErr, content) => {
        if (idxErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Berkas tidak ditemukan');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
      });
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    fs.readFile(resolvedPath, (readErr, content) => {
      if (readErr) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Gagal membaca berkas');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    });
  });
}

async function handleApiRequest(req, res, pathname) {
  const method = req.method.toUpperCase();

  try {
    // GET /api/overview
    if (method === 'GET' && pathname === '/api/overview') {
      const chainReport = blockchain.validateChain();
      const enriched = enrichCertificates();
      const tamperedCertCount = enriched.filter((c) => c.status !== 'VALID').length;

      return sendJson(res, 200, {
        totalCertificates: enriched.length,
        totalBlocks: chainReport.totalBlocks,
        isChainValid: chainReport.isChainValid,
        difficulty: blockchain.DIFFICULTY,
        targetPrefix: blockchain.TARGET_PREFIX,
        brokenBlockCount: chainReport.brokenBlockCount,
        firstBrokenIndex: chainReport.firstBrokenIndex,
        tamperedCertCount,
        recentCertificates: enriched.slice(0, 10),
      });
    }

    // GET /api/certificates
    if (method === 'GET' && pathname === '/api/certificates') {
      const enriched = enrichCertificates();
      return sendJson(res, 200, {
        total: enriched.length,
        certificates: enriched,
      });
    }

    // POST /api/certificates
    if (method === 'POST' && pathname === '/api/certificates') {
      const body = await readRequestBody(req);
      const requiredFields = [
        ['recipientName', 'Nama Penerima'],
        ['recipientId', 'NIM / ID Peserta'],
        ['programName', 'Nama Program'],
        ['issuer', 'Institusi Penerbit'],
        ['issueDate', 'Tanggal Terbit'],
      ];

      for (const [key, label] of requiredFields) {
        if (!body[key] || !String(body[key]).trim()) {
          return sendJson(res, 400, {
            error: `Kolom "${label}" wajib diisi.`,
          });
        }
      }

      if (body.fileHash && !/^[a-fA-F0-9]{64}$/.test(String(body.fileHash).trim())) {
        return sendJson(res, 400, {
          error: 'Format SHA-256 fileHash tidak valid (harus 64 karakter heksadesimal).',
        });
      }

      const issued = blockchain.issueCertificate(body);
      return sendJson(res, 201, {
        message: 'Sertifikat berhasil diterbitkan dan ditambang ke Blockchain.',
        ...issued,
      });
    }

    // POST /api/verify/file
    if (method === 'POST' && pathname === '/api/verify/file') {
      const body = await readRequestBody(req);
      if (!body.fileHash || !/^[a-fA-F0-9]{64}$/.test(String(body.fileHash).trim())) {
        return sendJson(res, 400, {
          error: 'Hash SHA-256 file tidak valid.',
        });
      }
      const result = blockchain.verifyCertificateByFileHash(body.fileHash, body.fileName);
      return sendJson(res, result.found ? 200 : 404, result);
    }

    // GET /api/verify/:id
    if (method === 'GET' && pathname.startsWith('/api/verify/')) {
      const certId = decodeURIComponent(pathname.slice('/api/verify/'.length));
      if (!certId) {
        return sendJson(res, 400, { error: 'ID Sertifikat wajib diisi.' });
      }
      const result = blockchain.verifyCertificateById(certId);
      return sendJson(res, result.found ? 200 : 404, result);
    }

    // GET /api/blocks
    if (method === 'GET' && pathname === '/api/blocks') {
      const chainReport = blockchain.validateChain();
      const certs = blockchain.getCertificates();
      const certMap = new Map(certs.map((c) => [c.id, c]));

      const blocks = chainReport.blocks.map((block) => {
        const cert = certMap.get(block.certificateId) || null;
        return {
          ...block,
          certificateSummary: cert
            ? {
                recipientName: cert.recipientName,
                programName: cert.programName,
                issuer: cert.issuer,
                offChainMatchesOnChain:
                  blockchain.computeCertificateHash(cert) === block.dataHash,
              }
            : null,
        };
      });

      return sendJson(res, 200, {
        difficulty: blockchain.DIFFICULTY,
        targetPrefix: blockchain.TARGET_PREFIX,
        isChainValid: chainReport.isChainValid,
        totalBlocks: chainReport.totalBlocks,
        brokenBlockCount: chainReport.brokenBlockCount,
        firstBrokenIndex: chainReport.firstBrokenIndex,
        blocks,
      });
    }

    // POST /api/demo/tamper-offchain/:id
    if (method === 'POST' && pathname.startsWith('/api/demo/tamper-offchain/')) {
      const certId = decodeURIComponent(pathname.slice('/api/demo/tamper-offchain/'.length));
      const result = blockchain.tamperOffChain(certId);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    // POST /api/demo/tamper-block/:index
    if (method === 'POST' && pathname.startsWith('/api/demo/tamper-block/')) {
      const indexStr = decodeURIComponent(pathname.slice('/api/demo/tamper-block/'.length));
      const result = blockchain.tamperBlock(indexStr);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    // POST /api/demo/reset
    if (method === 'POST' && pathname === '/api/demo/reset') {
      const seeded = blockchain.resetAndSeed();
      return sendJson(res, 200, {
        ok: true,
        message: 'Data demo berhasil direset dan 3 sertifikat sampel telah ditambang ulang.',
        issuedCount: seeded.issuedCount,
        totalBlocks: seeded.blocks.length,
      });
    }

    return sendJson(res, 404, { error: 'Endpoint API tidak ditemukan.' });
  } catch (err) {
    if (err.message === 'INVALID_JSON') {
      return sendJson(res, 400, { error: 'Format JSON permintaan tidak valid.' });
    }
    if (err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(res, 413, { error: 'Ukuran payload terlalu besar.' });
    }
    console.error('[VeriChain API Error]', err);
    return sendJson(res, 500, { error: 'Terjadi kesalahan internal pada server.' });
  }
}

// Initialize data & auto-seed on first run
const seededOnBoot = blockchain.initializeStorage();
if (seededOnBoot) {
  console.log(
    `[VeriChain] Auto-seed selesai: Genesis Block #0 + ${seededOnBoot.issuedCount} sertifikat sampel berhasil ditambang.`
  );
}

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  if (pathname.startsWith('/api/')) {
    handleApiRequest(req, res, pathname);
    return;
  }

  serveStaticFile(pathname, res);
});

server.listen(PORT, () => {
  console.log(`[VeriChain] Server berjalan di http://localhost:${PORT}`);
  console.log(`[VeriChain] Mode: Zero-Dependency Pure Node.js | PoW Difficulty: ${blockchain.DIFFICULTY} ("${blockchain.TARGET_PREFIX}")`);
});
