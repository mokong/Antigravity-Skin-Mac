import { spawn } from 'node:child_process';
import { readFile, realpath, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { run } from './lib/proc.mjs';

// 用绝对路径调用：PATH 里若有同名 shim 会导致命令静默失败
const LSOF = '/usr/sbin/lsof';
const PGREP = '/usr/bin/pgrep';

export const DATA_DIR = join(homedir(), 'Library', 'Application Support', 'AntigravitySkin');

export function appBundle() {
  return process.env.ANTIGRAVITY_APP || '/Applications/Antigravity.app';
}

export function profileDir() {
  return process.env.ANTIGRAVITY_PROFILE || join(homedir(), 'Library', 'Application Support', 'Antigravity');
}

export function portFile() {
  return join(profileDir(), 'DevToolsActivePort');
}

/** Antigravity 主程序（Electron 二进制）绝对路径 */
export async function appBinary() {
  const candidate = join(appBundle(), 'Contents', 'MacOS', 'Antigravity');
  const real = await realpath(candidate).catch(() => undefined);
  if (!real) throw new Error(`找不到 Antigravity：${candidate}（可用 ANTIGRAVITY_APP 指定 .app 路径）`);
  return real;
}

/** 解析 DevToolsActivePort：第一行端口，第二行 /devtools/browser/<uuid> */
export async function readPort() {
  const text = await readFile(portFile(), 'utf8').catch(() => '');
  const [portText = '', address = ''] = text.trim().split(/\r?\n/);
  const port = Number(portText);
  if (!/^\d{1,5}$/.test(portText) || port < 1 || port > 65535) return undefined;
  if (!/^\/devtools\/browser\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(address)) return undefined;
  return { port, address };
}

/**
 * 判断进程路径是否就是我们那个 Antigravity。
 * 注意：在沙盒内执行的子进程，lsof 可能返回带 .sandbox_exec 前缀的路径，
 * 因此除了精确比对，还接受“结尾是 App 内的可执行文件”。
 */
function sameApp(ownerPath, expected) {
  const normalized = ownerPath.replace(/^.*?\.sandbox_exec\//, '/');
  if (resolve(normalized) === expected) return true;
  return normalized.endsWith('/Antigravity.app/Contents/MacOS/Antigravity');
}

export async function listenerPids(port) {
  const { ok, stdout } = await run(LSOF, ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']);
  if (!ok) return [];
  return stdout.split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0);
}

/** 取进程可执行文件路径（lsof -d txt），用于校验端口归属 */
async function focusPath(pid) {
  const { ok, stdout } = await run(LSOF, ['-a', '-p', String(pid), '-d', 'txt', '-Fn']);
  if (!ok) return undefined;
  // lsof 会把注入的沙盒库排在前面，优先挑 app 包内的可执行文件
  const paths = stdout.split('\n').filter((item) => item.startsWith('n')).map((item) => item.slice(1));
  return paths.find((item) => item.includes('.app/Contents/MacOS/')) ?? paths[0];
}

/**
 * 端口必须由我们自己那个 Antigravity 二进制监听，否则拒绝注入。
 * 这是整个方案里唯一的安全门槛，调试端口对本机所有进程可见。
 */
export async function portBelongsTo(port, binary) {
  const pids = await listenerPids(port);
  if (!pids.length) return { ok: false, reason: `127.0.0.1:${port} 没有监听者` };
  // lsof 报的是真实路径，/tmp 这类软链目录要先 realpath 再比
  const expected = await realpath(binary).catch(() => resolve(binary));
  for (const pid of pids) {
    const path = await focusPath(pid);
    if (!path) continue;
    const real = await realpath(path).catch(() => path);
    if (!sameApp(real, expected)) {
      return { ok: false, reason: `端口被其他进程占用：${real}` };
    }
    return { ok: true, pid };
  }
  return { ok: false, reason: '无法确认端口归属' };
}

/** 找出所有以该二进制运行的 Antigravity 主进程（过滤掉 Helper 子进程） */
export async function runningPids(binary) {
  const { ok, stdout } = await run(PGREP, ['-f', 'Contents/MacOS/Antigravity']);
  if (!ok) return [];
  const expected = await realpath(binary).catch(() => resolve(binary));
  const result = [];
  for (const pid of stdout.split(/\s+/).filter(Boolean).map(Number)) {
    const path = await focusPath(pid);
    if (path && sameApp(path, expected)) result.push(pid);
  }
  return result;
}

/** 带调试端口启动；不写 user-data-dir，沿用用户的正式配置 */
export async function spawnApp(binary) {
  await unlink(portFile()).catch(() => undefined);
  const child = spawn(binary, [
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
  ], {
    cwd: dirname(binary),
    detached: true,
    stdio: 'ignore',
  });
  await new Promise((resolvePromise, rejectPromise) => {
    child.once('error', rejectPromise);
    child.once('spawn', resolvePromise);
  });
  child.unref();
  return child.pid;
}

export async function waitForPort(timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const port = await readPort();
    if (port) return port;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
  }
  return undefined;
}
