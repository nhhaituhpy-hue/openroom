function ts(): string {
  return new Date().toISOString();
}

export const logger = {
  info: (...a: unknown[]) => console.log(`[${ts()}] [INFO ]`, ...a),
  warn: (...a: unknown[]) => console.warn(`[${ts()}] [WARN ]`, ...a),
  error: (...a: unknown[]) => console.error(`[${ts()}] [ERROR]`, ...a),
  debug: (...a: unknown[]) => {
    if (process.env.DEBUG) console.log(`[${ts()}] [DEBUG]`, ...a);
  },
};