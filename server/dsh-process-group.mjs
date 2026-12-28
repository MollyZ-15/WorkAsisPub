import { execFile } from "node:child_process";
/**
 * 先 SIGTERM 让进程组自行退出并释放端口;超时则升级 SIGKILL。
 * dsh-web 崩溃时对 SIGTERM 无响应,只发 SIGTERM 会让旧进程一直占着
 * 3080/3084,supervisor 重试的新进程立刻 EADDRINUSE,形成崩溃-重启循环。
 * SIGKILL 后仍存活(uninspectable)才抛错,交容器层重启兜底。
 * @param {number} pid
 * @param {{kill?: (pid: number, signal: string | number) => boolean, waitMs?:number, pollMs?:number, killAfterMs?:number}} [options]
 */
export async function stopProcessGroup(pid, { kill, waitMs = 10_000, pollMs = 50, killAfterMs = waitMs } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 1) throw new Error("Invalid process group");
  if (process.platform === "win32" && kill === undefined) {
    // taskkill is Windows' standard process-tree primitive. Only the known
    // child PID supplied by the runtime owner is eligible.
    try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") return; throw error; }
    let stopError;
    try { await new Promise((resolve, reject) => execFile("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, error => error ? reject(error) : resolve())); }
    catch (error) { stopError = error; }
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") return; throw error; }
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
    throw stopError ?? new Error("Windows process tree stop not confirmed");
  }
  kill ??= process.kill.bind(process);
  const termSent = await trySignal(kill, pid, "SIGTERM");
  if (!termSent) return;
  if (await waitGone(kill, pid, waitMs, pollMs)) return;
  const killSent = await trySignal(kill, pid, "SIGKILL");
  if (!killSent) return;
  if (await waitGone(kill, pid, killAfterMs, pollMs)) return;
  throw new Error("Process group stop not confirmed");
}

async function trySignal(kill, pid, signal) {
  try { kill(-pid, signal); return true; }
  catch (error) { if (error.code === "ESRCH") return false; throw error; }
}

async function waitGone(kill, pid, waitMs, pollMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try { kill(-pid, 0); }
    catch (error) { if (error.code === "ESRCH") return true; throw error; }
    if (Date.now() >= deadline) return false;
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}
