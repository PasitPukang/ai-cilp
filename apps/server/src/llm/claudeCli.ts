import { spawn } from 'node:child_process';
import path from 'node:path';
import { LlmQuotaError, LlmUnavailableError, type LlmClient } from './types';

const TIMEOUT_MS = 300_000;

export function buildClaudeCommand(
  args: string[],
  platform: string,
): { command: string; args: string[]; shell: boolean } {
  if (platform === 'win32') {
    return {
      command: 'claude',
      args: args.map((a) => `"${a.replace(/"/g, '\\"').replace(/\\+$/, (m) => m + m)}"`),
      shell: true,
    };
  }
  return { command: 'claude', args, shell: false };
}

function classify(text: string): Error {
  if (/usage limit|rate limit|quota/i.test(text)) {
    return new LlmQuotaError('โควตา Claude ของแพ็กเกจเต็มชั่วคราว');
  }
  if (/log ?in|sign(ed)? ?in|authenticat|unauthori[sz]ed|\b401\b/i.test(text)) {
    return new LlmUnavailableError('Claude Code ยังไม่ได้ล็อกอิน กรุณาเปิดเทอร์มินัลแล้วพิมพ์ claude เพื่อล็อกอินก่อน');
  }
  return new LlmUnavailableError(`Claude ตอบกลับผิดพลาด: ${text.trim().slice(0, 300)}`);
}

export function createClaudeCli(opts: { spawnImpl?: typeof spawn; cwd?: string } = {}): LlmClient {
  const doSpawn = opts.spawnImpl ?? spawn;
  return {
    name: 'claude-cli',
    complete(req) {
      const images = (req.imagePaths ?? []).map((p) => path.resolve(p));
      let prompt = req.prompt;
      const args = ['-p', '--output-format', 'json', '--permission-mode', 'dontAsk'];
      if (images.length) {
        const dirs = [...new Set(images.map((p) => path.dirname(p)))];
        args.push('--tools', 'Read', '--allowedTools', 'Read', '--add-dir', ...dirs);
        prompt += `\n\nอ่านรูปภาพต่อไปนี้ด้วยเครื่องมือ Read ก่อนตอบ:\n${images.join('\n')}`;
      } else {
        args.push('--tools', '');
      }
      const cmd = buildClaudeCommand(args, process.platform);

      return new Promise<string>((resolve, reject) => {
        let settled = false;
        let stdout = '';
        let stderr = '';
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn();
        };
        const child = doSpawn(cmd.command, cmd.args, {
          shell: cmd.shell,
          cwd: opts.cwd,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });
        const timer = setTimeout(() => {
          child.kill();
          finish(() => reject(new LlmUnavailableError('Claude ใช้เวลานานเกินไป')));
        }, TIMEOUT_MS);

        child.stdout?.on('data', (d) => (stdout += d.toString()));
        child.stderr?.on('data', (d) => (stderr += d.toString()));
        child.on('error', (err: NodeJS.ErrnoException) => {
          finish(() =>
            reject(
              err.code === 'ENOENT'
                ? new LlmUnavailableError('ไม่พบคำสั่ง claude กรุณาติดตั้ง Claude Code และล็อกอินก่อน')
                : new LlmUnavailableError(`เรียก claude ไม่สำเร็จ: ${err.message}`),
            ),
          );
        });
        child.on('close', (code) => {
          finish(() => {
            let parsed: { is_error?: boolean; result?: unknown } | undefined;
            try {
              const j = JSON.parse(stdout);
              if (j && typeof j === 'object') parsed = j;
            } catch {
              /* not JSON */
            }
            if (!parsed) {
              const text = `${stdout}\n${stderr}`;
              if (code === 0 && stdout.trim()) return resolve(stdout);
              if (/usage limit|rate limit|quota/i.test(text)) return reject(classify(text));
              return reject(
                new LlmUnavailableError(`Claude ตอบกลับผิดพลาด (exit ${code}): ${stderr.trim() || stdout.trim()}`.slice(0, 400)),
              );
            }
            const result = typeof parsed.result === 'string' ? parsed.result : '';
            if (parsed.is_error) return reject(classify(result || stderr));
            resolve(result);
          });
        });
        child.stdin?.on('error', () => {});
        child.stdin?.end(prompt);
      });
    },
  };
}
