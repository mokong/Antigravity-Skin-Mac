export class CdpConnection {
  #nextId = 0;
  #commands = new Map();
  #closed = false;

  /** 诊断用计数，验收里要证明空闲期几乎不产生往返 */
  stats = { sent: 0, received: 0, events: 0 };

  onEvent;
  onClose;

  constructor(write, disconnect) {
    this.#write = write;
    this.#disconnect = disconnect;
  }

  #write;
  #disconnect;

  static async fromWebSocket(url, timeout = 2500) {
    const socket = new WebSocket(url);
    const connection = new CdpConnection((text) => socket.send(text), () => socket.close());
    socket.addEventListener('message', (event) => {
      if (typeof event.data === 'string') connection.#receive(event.data);
    });
    socket.addEventListener('close', () => connection.close());
    socket.addEventListener('error', () => connection.close());
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        connection.close();
        reject(new Error('连接 Antigravity 调试端口超时'));
      }, timeout);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('无法连接 Antigravity 调试端口'));
      }, { once: true });
    });
    return connection;
  }

  get closed() {
    return this.#closed;
  }

  send(method, params, sessionId, options = {}) {
    const { timeout = 7000 } = options;
    return new Promise((resolve, reject) => {
      if (this.#closed) {
        reject(new Error('CDP 连接已关闭'));
        return;
      }
      const id = ++this.#nextId;
      const timer = setTimeout(() => {
        this.#commands.delete(id);
        reject(new Error(`Antigravity 未响应 ${method}`));
      }, timeout);
      this.#commands.set(id, { method, resolve, reject, timer });
      this.stats.sent += 1;
      try {
        this.#write(JSON.stringify({ id, method, params, sessionId }));
      } catch {
        this.close();
      }
    });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const command of this.#commands.values()) {
      clearTimeout(command.timer);
      command.reject(new Error('CDP 连接已关闭'));
    }
    this.#commands.clear();
    this.#disconnect();
    this.onClose?.();
  }

  #receive(text) {
    if (!text || this.#closed) return;
    this.stats.received += 1;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      this.close();
      return;
    }
    if (message.id === undefined) {
      this.stats.events += 1;
      this.onEvent?.(message);
      return;
    }
    const command = this.#commands.get(message.id);
    if (!command) return;
    this.#commands.delete(message.id);
    clearTimeout(command.timer);
    if (message.error) command.reject(new Error(`${command.method} 被拒绝：${message.error.message}`));
    else command.resolve(message.result);
  }
}
