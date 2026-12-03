import { fileURLToPath } from 'node:url';
import { Engine } from './engine.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const engine = new Engine(root);

const log = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args);

engine
  .start()
  .then(() => {
    log('engine 就绪', engine.socketPath);
    if (engine.conn) log('已连接 Antigravity', `port=${engine.port}`, `pid=${engine.pid}`);
    else log('等待 Antigravity 调试端口（从皮肤入口启动后自动接入）');
  })
  .catch((error) => {
    console.error('engine 启动失败：', error.message);
    process.exitCode = 1;
  });

const stop = () => {
  engine.shutdown().finally(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('unhandledRejection', (error) => {
  console.error('未处理的拒绝：', error?.message ?? error);
});
