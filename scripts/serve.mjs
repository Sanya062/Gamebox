#!/usr/bin/env node
/**
 * 零依赖静态开发服务器。
 *
 * 用法：
 *   npm start
 *   node scripts/serve.mjs --port=8080
 *   PORT=8080 node scripts/serve.mjs
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function readPort() {
  const argument = process.argv.find((item) => item.startsWith('--port='));
  const raw = argument ? argument.slice('--port='.length) : process.env.PORT || '4173';
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`端口无效：${raw}`);
    process.exit(1);
  }
  return port;
}

const HOST = process.env.HOST || '127.0.0.1';
const PORT = readPort();

function send(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

const server = createServer(async (request, response) => {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      send(response, 405, '方法不允许', { Allow: 'GET, HEAD' });
      return;
    }

    const requestUrl = new URL(request.url || '/', 'http://localhost');
    let pathname;
    try {
      pathname = decodeURIComponent(requestUrl.pathname);
    } catch {
      send(response, 400, '路径格式不正确');
      return;
    }

    if (pathname.endsWith('/')) pathname += 'index.html';

    const filePath = resolve(ROOT, `.${pathname}`);
    const relativePath = relative(ROOT, filePath);
    if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
      send(response, 403, '禁止访问');
      return;
    }

    let fileStat;
    try {
      fileStat = await stat(filePath);
    } catch {
      send(response, 404, '404 · 这里什么也没有');
      return;
    }

    if (fileStat.isDirectory()) {
      const indexPath = resolve(filePath, 'index.html');
      const indexStat = await stat(indexPath).catch(() => null);
      if (!indexStat) {
        send(response, 404, '404 · 这里什么也没有');
        return;
      }
      const html = await readFile(indexPath);
      response.writeHead(200, {
        'Content-Type': MIME_TYPES['.html'],
        'Content-Length': indexStat.size,
        'Cache-Control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : html);
      return;
    }

    const contentType = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
    const content = await readFile(filePath);
    response.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': fileStat.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    console.error(error);
    if (!response.headersSent) {
      send(response, 500, '服务器开小差了，请稍后再试');
    } else {
      response.end();
    }
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，可以换一个端口：node scripts/serve.mjs --port=4174`);
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  console.log(`命运转盘已启动：http://${HOST}:${PORT}`);
  console.log('按 Ctrl+C 停止服务。');
});
