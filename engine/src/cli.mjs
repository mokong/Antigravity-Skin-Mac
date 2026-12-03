import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DATA_DIR = process.env.ANTIGRAVITY_SKIN_DATA
  || join(homedir(), 'Library', 'Application Support', 'AntigravitySkin');
const socketPath = join(DATA_DIR, 'engine.sock');

function call(method, params = {}, { subscribe = false } = {}) {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })}\n`);
      if (subscribe) socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'events.subscribe' })}\n`);
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        if (subscribe && message.id === undefined) {
          console.log(JSON.stringify(message.params ?? message, null, 2));
          continue;
        }
        if (message.id === 2) continue;
        socket.destroy();
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      }
    });
    socket.once('error', (error) => {
      reject(error.code === 'ENOENT'
        ? new Error('引擎未运行，请先执行 bin/agy-skin start')
        : error);
    });
  });
}

const [command = 'status', ...rest] = process.argv.slice(2);

try {
  switch (command) {
    case 'status':
      console.log(JSON.stringify(await call('engine.status'), null, 2));
      break;
    case 'list': {
      const themes = await call('themes.list');
      for (const theme of themes) console.log(`${theme.id}\t${theme.name}\t${theme.appearance}\t${theme.accent}`);
      break;
    }
    case 'apply':
      if (!rest[0]) throw new Error('用法：agy-skin apply <themeId>');
      console.log(JSON.stringify(await call('themes.apply', { id: rest[0] }), null, 2));
      break;
    case 'reset':
      console.log(JSON.stringify(await call('themes.reset'), null, 2));
      break;
    case 'launch':
      console.log(JSON.stringify(await call('engine.launch'), null, 2));
      break;
    case 'quit':
      console.log(JSON.stringify(await call('engine.quitAntigravity'), null, 2));
      break;
    case 'reload':
      console.log(JSON.stringify(await call('debug.reload'), null, 2));
      break;
    case 'shot':
      console.log(JSON.stringify(await call('debug.screenshot', { path: rest[0] ?? join(DATA_DIR, 'shot.png') }), null, 2));
      break;
    case 'watch':
      await call('events.subscribe', {}, { subscribe: true });
      console.log('（监听中，Ctrl+C 退出）');
      await new Promise(() => undefined);
      break;
    case 'stop':
      console.log(JSON.stringify(await call('engine.shutdown'), null, 2));
      break;
    case 'ping':
      console.log(JSON.stringify(await call('engine.ping'), null, 2));
      break;
    default:
      throw new Error(`未知命令：${command}`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
