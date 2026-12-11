// 로컬 미리보기 서버 (Node 22+): wrangler 없이 화면과 API를 함께 띄웁니다.
//   node test/preview-server.ts            → 빈 가계부, 비밀번호 demo1234
//   node test/preview-server.ts --demo     → 6개월치 예시 데이터 포함
// 실제 배포 환경과 가장 비슷하게 돌려 보려면 `npx wrangler dev`를 쓰세요.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import worker from '../src/worker/index.ts';
import { createD1, migrate } from './d1-shim.ts';
import { seedDemo } from './seed-demo.ts';

const PORT = Number(process.env.PORT ?? 8788);
const PUBLIC = join(import.meta.dirname, '..', 'public');
const DB = createD1();
migrate(DB);
if (process.argv.includes('--demo')) await seedDemo(DB);
const env = { DB, APP_PASSWORD: process.env.APP_PASSWORD ?? 'demo1234' };

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/hook/')) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const request = new Request(url, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : Buffer.concat(chunks),
    });
    const response = await worker.fetch(request, env as never);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }
  let file = normalize(join(PUBLIC, url.pathname));
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403).end();
    return;
  }
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    file = join(PUBLIC, 'index.html');
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(PORT, () => console.log(`가계부 미리보기: http://localhost:${PORT}  (비밀번호 ${env.APP_PASSWORD})`));
