const HUB_ADDRESS = /^\/devtools\/browser\//;

export function isHubUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === '127.0.0.1'
      && url.port !== '' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

const hubDocument = `Boolean(
  document.body && document.body.classList.contains('theme-standalone') &&
  document.getElementById('root') &&
  Array.from(document.scripts).some(script => script.src === location.origin + '/main.js') &&
  Array.from(document.styleSheets).some(sheet => sheet.href === location.origin + '/jetbox.css')
)`;

/** 一个 hub 页面（窗口）的会话 */
export class Page {
  constructor(hub, targetId, sessionId) {
    this.hub = hub;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.prepared = false;
    this.version = undefined;
    this.sheetA = undefined;      // 调色板层
    this.sheetB = undefined;      // 结构层
    this.sheetC = undefined;      // 主题值
    this.structure = undefined;
    this.themeKey = undefined;
    this.appliedAt = 0;
  }

  get conn() {
    return this.hub.conn;
  }

  async prepare() {
    if (this.prepared) return;
    for (const method of ['Page.enable', 'DOM.enable', 'CSS.enable', 'Runtime.enable']) {
      await this.conn.send(method, undefined, this.sessionId).catch(() => undefined);
    }
    this.prepared = true;
  }

  async windowSize() {
    const size = await this.evaluate('JSON.stringify({ width: innerWidth, height: innerHeight })');
    return JSON.parse(size);
  }

  async frameId() {
    const { frameTree } = await this.conn.send('Page.getFrameTree', undefined, this.sessionId);
    return frameTree.frame.id;
  }

  async evaluate(expression, contextId) {
    const result = await this.conn.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, contextId,
    }, this.sessionId);
    if (result.exceptionDetails) throw new Error('页面求值失败');
    return result.result.value;
  }

  async isHub() {
    return (await this.evaluate(hubDocument)) === true;
  }

  async createSheet(frameId) {
    const { styleSheetId } = await this.conn.send('CSS.createStyleSheet', {
      frameId, force: true,
    }, this.sessionId);
    return styleSheetId;
  }

  async setSheet(styleSheetId, text) {
    await this.conn.send('CSS.setStyleSheetText', { styleSheetId, text }, this.sessionId);
  }

  async removeSheet(styleSheetId) {
    await this.conn.send('CSS.removeStyleSheet', { styleSheetId }, this.sessionId).catch(() => undefined);
  }

  /** 页面导航后所有样式表与执行上下文都会失效 */
  navigated() {
    this.sheetA = undefined;
    this.sheetB = undefined;
    this.sheetC = undefined;
    this.structure = undefined;
    this.themeKey = undefined;
    this.version = undefined;
  }
}

export class Hub {
  pages = new Map();

  constructor(conn, handlers = {}) {
    this.conn = conn;
    this.handlers = handlers;
    this.conn.onEvent = (message) => this.#handle(message);
  }

  async start() {
    await this.conn.send('Target.setDiscoverTargets', { discover: true });
    const { targetInfos } = await this.conn.send('Target.getTargets');
    await Promise.all(targetInfos.map((info) => this.#consider(info)));
  }

  async #consider(info) {
    if (!info || info.type !== 'page') return;
    if (!isHubUrl(info.url)) return;
    if (this.pages.has(info.targetId)) return;
    await this.attach(info.targetId).catch(() => undefined);
  }

  async attach(targetId) {
    const { sessionId } = await this.conn.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, targetId, sessionId);
    this.pages.set(targetId, page);
    this.handlers.onPage?.(page);
    await page.prepare().catch(() => undefined);
    this.handlers.onChanged?.(page, 'attached');
    return page;
  }

  async detach(targetId) {
    const page = this.pages.get(targetId);
    if (!page) return;
    this.pages.delete(targetId);
    await this.conn.send('Target.detachFromTarget', { sessionId: page.sessionId }).catch(() => undefined);
    this.handlers.onPageGone?.(page);
  }

  async #handle(message) {
    const { method, params, sessionId } = message;
    if (method === 'Target.targetCreated') {
      await this.#consider(params.targetInfo);
      return;
    }
    if (method === 'Target.targetDestroyed') {
      await this.detach(params.targetId);
      return;
    }
    if (method === 'Target.targetInfoChanged') {
      const info = params.targetInfo;
      if (!isHubUrl(info.url)) await this.detach(info.targetId);
      else await this.#consider(info);
      return;
    }
    if (method === 'Target.detachedFromTarget') {
      for (const [targetId, page] of this.pages) {
        if (page.sessionId === params.sessionId) await this.detach(targetId);
      }
      return;
    }
    const page = [...this.pages.values()].find((candidate) => candidate.sessionId === sessionId);
    if (!page) return;
    if (method === 'Page.frameNavigated') {
      if (params.frame?.parentId) return;
      page.navigated();
      this.handlers.onChanged?.(page, 'navigated');
      return;
    }
    if (method === 'Runtime.executionContextsCleared') {
      this.handlers.onChanged?.(page, 'contexts-cleared');
      return;
    }
    if (method === 'CSS.styleSheetRemoved') {
      for (const key of ['sheetA', 'sheetB', 'sheetC']) {
        if (page[key] !== params.styleSheetId) continue;
        page[key] = undefined;
        this.handlers.onChanged?.(page, 'sheet-removed');
      }
    }
  }

  close() {
    this.pages.clear();
    this.conn.onEvent = undefined;
  }
}
