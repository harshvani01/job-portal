import { spawn } from 'node:child_process';

/** Opens a web address in the person's normal browser. No shell is involved, so nothing in the address can run as a command. */
export function openInBrowser(address) {
  const url = new URL(address);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only web links can be opened');
  const [command, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url.href]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url.href]];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
