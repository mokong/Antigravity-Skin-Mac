import { watch } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CdpConnection } from './cdp.mjs';
import { Hub } from './hub.mjs';
import {
  DATA_DIR, appBinary, portBelongsTo, profileDir, readPort, runningPids, spawnApp, waitForPort,
} from './launch.mjs';
import { MediaServer } from './media.mjs';
import { defaultState, loadState, saveState } from './state.mjs';
import { ThemeLibrary, themeSheet } from './themes.mjs';

const HEARTBEAT_MS = 15_000;
const DEBOUNCE_MS = 80;

export class Engine {
  stats = { attaches: 0, reconciles: 0, failures: 0, heartbeats: 0, events: 0 };

  constructor(root) {
    this.assetsDir = join(root, 'assets');
    this.dataDir = process.env.ANTIGRAVITY_SKIN_DATA || DATA_DIR;
    this.socketPath = join(this.dataDir, 'engine.sock');
    this.media = new MediaServer(this.assetsDir);
    this.themes = new ThemeLibrary(this.assetsDir);
    this.state = structuredClone(defaultState);
    this.conn = null;
    this.hub = null;
    this.pageState = new WeakMap();
    this.clients = new Set();
    this.themeKey = undefined;
    this.restarted = false;
    this.degraded = false;
    this.lastError = undefined;
    this.appVersion = undefined;
  }

  async start() {
    await mkdir(this.dataDir, { recursive: true });
    this.state = await loadState(this.dataDir);
    await this.themes.load();
    await this.media.start();
    await this.#listen();
    if (this.state.selectedThemeId && this.themes.get(this.state.selectedThemeId)) this.themeKey = this.#keyOf(this.state.selectedThemeId);
    await this.attach(false).catch(() => undefined);
    this.#watchPortFile();
    this.#timer(HEARTBEAT_MS, () => this.#heartbeat());
    if (!this.conn) this.#timer(5000, () => this.attach(false).catch(() => undefined));
  }

  #timer(interval, action) {
    const timer = setInterval(() => {
      Promise.resolve(action()).catch(() => undefined);
    }, interval);
    timer.unref?.();
    return timer;
  }

  #watchPortFile() {
    const directory = profileDir();
    try {
      watch(directory, { persistent: false }, (eventType, filename) => {
        if (filename === 'DevToolsActivePort' && !this.conn) this.attach(false).catch(() => undefined);
      }).on('error', () => undefined);
    } catch {}

  }

  #keyOf(id) {
    return id ?? '';
  }

  async attach(launch) {
    if (this.conn && !this.conn.closed) return { ok: true, attached: true };
    if (!this.state.enabled) return { ok: false, reason: '已停用' };

    let binary;
    try {
      binary = await appBinary();
    } catch (error) {
      this.lastError = error.message;
      return { ok: false, reason: error.message };
    }

    if (launch) {
      this.restarted = false;
      const pids = await runningPids(binary).catch(() => []);
      const current = await readPort().catch(() => undefined);
      const owned = current ? await portBelongsTo(current.port, binary) : { ok: false };
      // 已经开着但没带调试端口：重启一次。这就是「带皮肤启动」的全部意义
      if (pids.length && !owned.ok) {
        for (const pid of pids) process.kill(pid, 'SIGTERM');
        let alive = await this.#waitGone(binary, 6000);
        if (alive.length) {
          // 有的进程会忽略 SIGTERM（或被信号代理吞掉），再补一刀
          for (const pid of alive) {
            try { process.kill(pid, 'SIGKILL'); } catch {}
          }
          alive = await this.#waitGone(binary, 3000);
        }
        this.restarted = true;
      }
      if (!(await runningPids(binary).catch(() => [])).length) await spawnApp(binary);
      await waitForPort(15000);
    }

    const port = await readPort();
    if (!port) return { ok: false, reason: 'Antigravity 未开启调试端口（需要从皮肤入口启动）' };

    const owner = await portBelongsTo(port.port, binary);
    if (!owner.ok) {
      this.lastError = owner.reason;
      return { ok: false, reason: owner.reason };
    }

    let conn;
    try {
      conn = await CdpConnection.fromWebSocket(`ws://127.0.0.1:${port.port}${port.address}`);
      await conn.send('Browser.getVersion');
    } catch (error) {
      conn?.close();
      this.lastError = error.message;
      return { ok: false, reason: error.message };
    }

    this.conn = conn;
    this.port = port.port;
    this.pid = owner.pid;
    this.stats.attaches += 1;
    conn.onClose = () => this.#onConnectionClosed();
    this.hub = new Hub(conn, {
      onPage: (page) => this.#schedule(page),
      onPageGone: (page) => { this.pageState.delete(page); },
      onChanged: (page) => { this.stats.events += 1; this.#schedule(page); },
    });
    await this.hub.start();
    this.#broadcast();
    return { ok: true, attached: true, port: port.port, restarted: this.restarted === true };
  }

  async #waitGone(binary, timeout) {
    const deadline = Date.now() + timeout;
    let pids = await runningPids(binary).catch(() => []);
    while (pids.length && Date.now() < deadline) {
      await delay(150);
      pids = await runningPids(binary).catch(() => []);
    }
    return pids;
  }

  #onConnectionClosed() {
    this.hub?.close();
    this.hub = null;
    this.conn = null;
    this.port = undefined;
    this.#broadcast();
  }

  #schedule(page) {
    const state = this.pageState.get(page) ?? { timer: undefined, queue: Promise.resolve() };
    this.pageState.set(page, state);
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      state.queue = state.queue
        .then(() => this.reconcile(page))
        .catch((error) => { this.stats.failures += 1; this.lastError = error.message; });
    }, DEBOUNCE_MS);
    state.timer.unref?.();
  }

  async #pages() {
    return this.hub ? [...this.hub.pages.values()] : [];
  }

  async reconcile(page) {
    if (!this.conn || this.conn.closed) return;
    await page.prepare();
    if (!(await page.isHub())) return;

    if (!page.version) {
      page.version = String(await page.evaluate("window.__APP_CONFIG__?.appVersion ?? ''"));
      this.appVersion = page.version || this.appVersion;
    }
    const structure = this.themes.structureFor(page.version);
    this.degraded = structure.drift;
    const frameId = await page.frameId();

    // 复位：把三张表全部摘掉，页面回到原生外观，不留任何残余样式
    if (!this.themeKey) {
      for (const key of ['sheetA', 'sheetB', 'sheetC']) {
        if (!page[key]) continue;
        await page.removeSheet(page[key]);
        page[key] = undefined;
      }
      page.structure = undefined;
      page.themeKey = '';
      await page.evaluate(
        `document.documentElement.dataset.askin = ${JSON.stringify(`${page.version}:`)}`,
      );
      page.appliedAt = Date.now();
      this.stats.reconciles += 1;
      return;
    }

    if (!page.sheetA) {
      page.sheetA = await page.createSheet(frameId);
      await page.setSheet(page.sheetA, await this.themes.paletteCss());
    }
    if (!page.sheetB || page.structure !== structure.name) {
      if (page.sheetB) await page.removeSheet(page.sheetB);
      page.sheetB = await page.createSheet(frameId);
      await page.setSheet(page.sheetB, await this.themes.structureCss(structure));
      page.structure = structure.name;
    }
    if (!page.sheetC) page.sheetC = await page.createSheet(frameId);

    const key = this.themeKey ?? '';
    let sentinel = `${page.version}:${key}`;
    if (page.themeKey !== key || page.appliedAt === 0) {
      const css = key ? await this.#sheetFor(key) : '';
      await page.setSheet(page.sheetC, css);
      page.themeKey = key;
    }
    await page.evaluate(`document.documentElement.dataset.askin = ${JSON.stringify(sentinel)}`);
    page.appliedAt = Date.now();
    this.stats.reconciles += 1;
  }

  async #sheetFor(key) {
    const theme = this.themes.get(key);
    if (!theme) return '';
    const url = await this.media.themeUrl(theme.id, theme.wallpaper.file);
    return themeSheet(theme, { wallpaperUrl: url });
  }


  async applyTheme(id) {
    if (id && !this.themes.get(id)) throw new Error(`未知主题：${id}`);
    const previous = this.themeKey;
    this.themeKey = id ?? undefined;
    this.state.selectedThemeId = id;
    const pages = await this.#pages();
    let applied = 0;
    const errors = [];
    for (const page of pages) {
      try {
        await this.reconcile(page);
        applied += 1;
      } catch (error) {
        errors.push(error.message);
      }
    }
    if (pages.length && applied === 0) {
      this.themeKey = previous;
      throw new Error(errors[0] ?? '注入失败');
    }
    this.state.selectedThemeId = id;
    await saveState(this.dataDir, this.state);
    return { ok: true, appliedPages: applied, degraded: this.degraded, theme: id ?? 'default' };
  }

  async #heartbeat() {
    if (!this.conn || !this.hub) return;
    this.stats.heartbeats += 1;
    for (const page of await this.#pages()) {
      try {
        const sentinel = await page.evaluate("document.documentElement.dataset.askin ?? ''");
        const expected = `${page.version}:${this.themeKey ?? ''}`;
        if (sentinel !== expected || page.appliedAt === 0) this.#schedule(page);
      } catch {
        this.stats.failures += 1;
      }
    }
  }

  async status() {
    let running = 0;
    let needsRestart = false;
    try {
      const binary = await appBinary();
      const pids = await runningPids(binary);
      running = pids.length;
      const port = await readPort();
      const owner = port ? await portBelongsTo(port.port, binary) : { ok: false };
      needsRestart = pids.length > 0 && !owner.ok;
    } catch (error) {
      this.lastError = error.message;
    }
    const pages = await this.#pages();
    return {
      enabled: this.state.enabled,
      antigravity: {
        running, pid: this.pid, port: this.port, attached: Boolean(this.conn && !this.conn.closed),
        appVersion: this.appVersion, needsRestart,
      },
      theme: { id: this.state.selectedThemeId ?? null, appliedPages: pages.filter((p) => p.appliedAt > 0).length, totalPages: pages.length },
      drift: this.degraded,
      stats: { ...this.stats, cdp: this.conn ? { ...this.conn.stats } : { sent: 0, received: 0, events: 0 } },
      error: this.lastError ?? null,
    };
  }

  async screenshot(path) {
    const page = (await this.#pages())[0];
    if (!page) throw new Error('没有可截图的 hub 页面');
    const size = await page.windowSize().catch(() => ({ width: 1440, height: 900 }));
    // 整窗抓取时必须显式给 clip 并关掉 captureBeyondViewport，
    // 否则 Chromium 会按“整张画布”合成，backdrop-filter 的玻璃层会被拍扁成一片糊
    const { data } = await page.conn.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 },
      captureBeyondViewport: false,
    }, page.sessionId);
    await writeFile(path, Buffer.from(data, 'base64'));
    return { ok: true, path };
  }

  async shutdown() {
    this.conn?.close();
    this.media.close();
    this.server?.close();
    await delay(200);
  }

  async #listen() {
    const socketPath = this.socketPath;
    const server = createServer((socket) => {
      socket.setEncoding('utf8');
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim()) this.#dispatch(socket, line).catch(() => undefined);
        }
      });
      socket.on('error', () => undefined);
    });

    await new Promise((resolve, reject) => {
      server.once('error', (error) => reject(error));
      server.listen(socketPath, () => resolve());
    }).catch(async (error) => {
      if (error.code !== 'EADDRINUSE') throw error;
      const alive = await this.#pingExisting(socketPath).catch(() => false);
      if (alive) {
        console.log('engine 已在运行，退出本次启动');
        process.exit(0);
      }
      await mkdir(dirname(socketPath), { recursive: true }).catch(() => undefined);
      const { unlink } = await import('node:fs/promises');
      await unlink(socketPath).catch(() => undefined);
      server.listen(socketPath, () => resolve());
    });
    const { chmod } = await import('node:fs/promises');
    await chmod(socketPath, 0o600).catch(() => undefined);
    this.server = server;
  }

  #pingExisting(socketPath) {
    return new Promise((resolve, reject) => {
      const socket = connect(socketPath);
      socket.setTimeout(400);
      socket.once('connect', () => {
        socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'engine.ping' })}\n`);
      });
      socket.once('data', () => { socket.destroy(); resolve(true); });
      socket.once('timeout', () => { socket.destroy(); reject(new Error('timeout')); });
      socket.once('error', reject);
    });
  }

  #broadcast() {
    const payload = `${JSON.stringify({ jsonrpc: '2.0', method: 'engine.state', params: { attached: Boolean(this.conn), themeId: this.state.selectedThemeId ?? null } })}\n`;
    for (const socket of this.clients) socket.write(payload);
  }

  async #dispatch(socket, line) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '解析失败' } })}\n`);
      return;
    }
    if (request.method === 'events.subscribe') {
      this.clients.add(socket);
      socket.once('close', () => this.clients.delete(socket));
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { ok: true } })}\n`);
      return;
    }
    try {
      const result = await this.#call(request.method, request.params ?? {});
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result })}\n`);
    } catch (error) {
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32000, message: error.message } })}\n`);
    }
  }

  async #call(method, params) {
    switch (method) {
      case 'engine.ping':
        return { ok: true, pid: process.pid };
      case 'engine.status':
        return this.status();
      case 'engine.launch': {
        const result = await this.attach(true);
        if (!result.ok) throw new Error(result.reason ?? '启动失败');
        return result;
      }
      case 'engine.quitAntigravity': {
        const binary = await appBinary();
        for (const pid of await runningPids(binary)) process.kill(pid, 'SIGTERM');
        return { ok: true };
      }
      case 'engine.shutdown':
        setTimeout(() => { this.shutdown().then(() => process.exit(0)); }, 50);
        return { ok: true };
      case 'themes.list':
        return this.themes.list().map((theme) => ({ ...theme, previewUrl: this.media.previewUrl(theme.id) }));
      case 'themes.apply':
        return this.applyTheme(params.id);
      case 'themes.reset':
        return this.applyTheme(null);
      case 'debug.screenshot':
        return this.screenshot(params.path);
      case 'debug.reload': {
        const page = (await this.#pages())[0];
        if (!page) throw new Error('没有可重载的 hub 页面');
        await page.conn.send('Page.reload', {}, page.sessionId);
        return { ok: true };
      }
      case 'settings.set':
        Object.assign(this.state.settings, params);
        if (typeof params.enabled === 'boolean') this.state.enabled = params.enabled;
        await saveState(this.dataDir, this.state);
        return { ok: true, settings: this.state.settings, enabled: this.state.enabled };
      default:
        throw new Error(`未知方法：${method}`);
    }
  }
}
