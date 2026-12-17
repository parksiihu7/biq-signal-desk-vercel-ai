/**
 * Console output. Colour is opt-out (`NO_COLOR`) and auto-disabled when stdout
 * is not a TTY, so piped output stays clean.
 */

type Level = 'info' | 'ok' | 'warn' | 'error' | 'step' | 'spend';

const useColor = process.env.NO_COLOR === undefined && process.stdout.isTTY === true;

const paint = (code: string, text: string): string => (useColor ? `\u001b[${code}m${text}\u001b[0m` : text);

export const color = {
  dim: (t: string) => paint('2', t),
  bold: (t: string) => paint('1', t),
  green: (t: string) => paint('32', t),
  yellow: (t: string) => paint('33', t),
  red: (t: string) => paint('31', t),
  cyan: (t: string) => paint('36', t),
  magenta: (t: string) => paint('35', t),
};

const prefixes: Record<Level, string> = {
  info: color.dim('·'),
  ok: color.green('✓'),
  warn: color.yellow('!'),
  error: color.red('✗'),
  step: color.cyan('→'),
  spend: color.magenta('$'),
};

export function log(level: Level, message: string): void {
  process.stderr.write(`${prefixes[level]} ${message}\n`);
}

export const logger = {
  info: (m: string) => log('info', m),
  ok: (m: string) => log('ok', m),
  warn: (m: string) => log('warn', m),
  error: (m: string) => log('error', m),
  step: (m: string) => log('step', m),
  spend: (m: string) => log('spend', m),
  /** Plain stdout, used for the deliverable itself. */
  out: (m = ''): void => {
    process.stdout.write(`${m}\n`);
  },
};
