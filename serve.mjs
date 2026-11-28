import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const page = new URL('./tr.html', import.meta.url);
const port = Number(process.env.QRIN_PORT ?? 18788);
const paths = new Set(['/', '/qrin', '/qrin/']);

createServer(async (request, response) => {
  const path = request.url?.split('?')[0];
  if (!paths.has(path)) {
    response.writeHead(404).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const html = await readFile(page);
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': html.length,
      'Cache-Control': 'no-cache',
      'Permissions-Policy': 'camera=(self), microphone=()',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    response.end(request.method === 'HEAD' ? undefined : html);
  } catch (error) {
    console.error(error.message);
    response.writeHead(503).end('Halaman penerima belum tersedia.');
  }
}).listen(port, '127.0.0.1');
