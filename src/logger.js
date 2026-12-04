// Minimal structured logger. Callers pass explicit fields; never pass request
// bodies, query strings, credentials, configuration objects or record content.
export function createLogger({ silent = false, stdout = process.stdout, stderr = process.stderr } = {}) {
  function write(level, message, fields = {}) {
    if (silent) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...fields });
    (level === "error" ? stderr : stdout).write(`${line}\n`);
  }
  return {
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields),
  };
}
