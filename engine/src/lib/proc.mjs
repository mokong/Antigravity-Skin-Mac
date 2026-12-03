import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function run(file, args = [], options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: 5000, maxBuffer: 1024 * 1024, ...options,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    return {
      ok: false,
      stdout: String(error.stdout ?? '').trim(),
      stderr: String(error.stderr ?? '').trim(),
      message: error.message,
      code: error.code,
    };
  }
}
