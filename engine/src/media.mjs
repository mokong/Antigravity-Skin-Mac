import { existsSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.html': 'text/html',
  '.jpeg': 'image/jpeg', '.avif': 'image/avif',
};

/**
 * 本机媒体服务：主题壁纸、预览图，后续接导入壁纸与视频 Range。
 * 只有带本次启动随机 token 的地址可访问，避免同机其他进程顺手扫走素材。
 */
export class MediaServer {
  token = randomBytes(24).toString('hex');
  port = 0;
  #hashes = new Map();

  constructor(assetsDir) {
    this.assetsDir = assetsDir;
  }

  async start() {
    this.server = createServer((request, response) => {
      this.#handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500).end();
        else response.end();
      });
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', resolve);
    });
    this.port = this.server.address().port;
    return this.port;
  }

  close() {
    this.server?.close();
  }

  base() {
    return `http://127.0.0.1:${this.port}/${this.token}`;
  }

  async hashOf(path) {
    if (this.#hashes.has(path)) return this.#hashes.get(path);
    const digest = createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 8);
    this.#hashes.set(path, digest);
    return digest;
  }

  async themeUrl(themeId, file) {
    const path = join(this.assetsDir, 'themes', themeId, file);
    const hash = await this.hashOf(path);
    return `${this.base()}/theme/${encodeURIComponent(themeId)}/${file.split('/').map(encodeURIComponent).join('/')}?v=${hash}`;
  }

  previewUrl(themeId) {
    // 没有专门的预览图就退回壁纸本身，面板不会空着
    const dir = join(this.assetsDir, 'themes', themeId);
    const file = ['preview.jpg', 'preview.png', 'preview.webp']
      .find((name) => existsSync(join(dir, name))) ?? '';
    return `${this.base()}/preview/${encodeURIComponent(themeId)}${file ? `/${file}` : ''}`;
  }

  async #handle(request, response) {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[0] !== this.token) return response.writeHead(404).end();
    const [, kind, id, ...rest] = parts;
    let file;
    if (kind === 'theme') {
      file = join(this.assetsDir, 'themes', id, ...rest);
    } else if (kind === 'preview') {
      const wanted = rest.join('/') || 'preview.jpg';
      file = join(this.assetsDir, 'themes', id, wanted);
    } else {
      return response.writeHead(404).end();
    }
    const root = normalize(join(this.assetsDir, 'themes'));
    if (!normalize(file).startsWith(root + sep)) return response.writeHead(403).end();

    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) return response.writeHead(404).end();

    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const etag = `"${await this.hashOf(file)}"`;
    const headers = {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: etag,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    };

    if (request.headers['if-none-match'] === etag) {
      return response.writeHead(304, headers).end();
    }

    const range = request.headers.range;
    let start = 0;
    let end = info.size - 1;
    let status = 200;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
        end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
        if (start <= end) {
          status = 206;
          headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
        }
      }
    }
    headers['Content-Length'] = String(end - start + 1);
    response.writeHead(status, headers);
    if (request.method === 'HEAD') return response.end();
    createReadStream(file, { start, end }).pipe(response);
  }
}
