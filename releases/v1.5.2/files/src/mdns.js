'use strict';

/**
 * 极简 mDNS 应答器：把 <主机名>.local 解析到本机 IPv4。
 * 用途：局域网里不用记会变的 IP，直接打开 http://<主机名>.local:8787/parent
 * 只是锦上添花：绑不上 5353 端口（被系统或其他软件占了）就静默退出，不影响服务。
 */
const dgram = require('node:dgram');
const os = require('node:os');

const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;

function localIPv4() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const it of ifs[name] || []) {
      if (it.family === 'IPv4' && !it.internal) out.push(it.address);
    }
  }
  return [...new Set(out)];
}

/** 读取 DNS 报文里第一个问题名（小写、不带结尾点） */
function readQuestion(buf) {
  if (buf.length < 12) return null;
  let off = 12;
  const labels = [];
  while (off < buf.length) {
    const len = buf[off];
    if (len === 0) {
      off += 1;
      break;
    }
    if (len & 0xc0) return null; // 查询里不该出现压缩指针
    off += 1;
    if (off + len > buf.length) return null;
    labels.push(buf.slice(off, off + len).toString('utf8'));
    off += len;
  }
  if (off + 4 > buf.length) return null;
  const type = buf.readUInt16BE(off);
  const cls = buf.readUInt16BE(off + 2);
  return { name: labels.join('.').toLowerCase(), type, cls, qEnd: off + 4 };
}

function buildAnswer(buf, qEnd, ip) {
  const question = buf.slice(12, qEnd);
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // id: mDNS 用 0
  header.writeUInt16BE(0x8400, 2); // QR=1, AA=1
  header.writeUInt16BE(1, 4); // QDCOUNT
  header.writeUInt16BE(1, 6); // ANCOUNT
  const answer = Buffer.alloc(16);
  answer.writeUInt16BE(0xc00c, 0); // 指回问题里的名字
  answer.writeUInt16BE(1, 2); // A
  answer.writeUInt16BE(0x8001, 4); // IN + cache-flush
  answer.writeUInt32BE(120, 6); // TTL 120s
  answer.writeUInt16BE(4, 10); // RDLENGTH
  ip.split('.').forEach((n, i) => answer.writeUInt8(Number(n) & 0xff, 12 + i));
  return Buffer.concat([header, question, answer]);
}

function start(hostname) {
  const base = String(hostname || os.hostname() || '').trim().toLowerCase().replace(/\.local$/i, '');
  if (!base) return null;
  const names = new Set([`${base}.local`]);
  let sock;
  try {
    sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  } catch {
    return null;
  }
  sock.on('error', () => {
    try {
      sock.close();
    } catch {
      /* ignore */
    }
  });
  sock.on('message', (msg, rinfo) => {
    try {
      if (!rinfo || rinfo.port !== MDNS_PORT) return; // 只答标准 mDNS 查询
      const q = readQuestion(msg);
      if (!q || q.type !== 1) return;
      if (!names.has(q.name)) return;
      const ips = localIPv4();
      if (!ips.length) return;
      for (const ip of ips) {
        sock.send(buildAnswer(msg, q.qEnd, ip), rinfo.port, rinfo.address);
      }
    } catch {
      /* 解析失败就忽略 */
    }
  });
  sock.bind(MDNS_PORT, () => {
    try {
      sock.addMembership(MDNS_ADDR);
    } catch {
      /* 没有多播权限也能靠单播查询工作 */
    }
  });
  return sock;
}

module.exports = { start, localIPv4 };
