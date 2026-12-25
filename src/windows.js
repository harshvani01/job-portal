import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ON_WINDOWS = process.platform === 'win32';
const PROJECT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Runs one of the fixed scripts below. Values go in through standard input, never as part of the script. */
function powershell(script, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; $in = [Convert]::FromBase64String([Console]::In.ReadToEnd())\n${script}`],
      { windowsHide: true, maxBuffer: 100_000_000, timeout: 60_000 }, (e, out) => (e ? reject(Object.assign(new Error(e.killed ? 'Windows took too long to answer. Try again in a minute.' : 'Windows refused the request'), { busy: !!e.killed })) : resolve(out.trim())));
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(input).toString('base64'));
  });
}
const SETTINGS = "$d = [Text.Encoding]::UTF8.GetString($in) | ConvertFrom-Json\n";

const crypt = (verb) => `Add-Type -AssemblyName System.Security\n[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}($in, $null, 'CurrentUser'))`;
/** Encrypts text so that only this Windows user, on this computer, can read it back. */
export const protect = (text) => powershell(crypt('Protect'), text);
export const unprotect = async (locked) => Buffer.from(await powershell(crypt('Unprotect'), Buffer.from(locked, 'base64')), 'base64').toString('utf8');

const xml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Shows a Windows notification that opens a page when clicked. */
export const notify = ({ title, lines, url }) => powershell(`${SETTINGS}
$key = 'HKCU:\\Software\\Classes\\AppUserModelId\\JobFetcher'
if (-not (Test-Path $key)) { New-Item $key -Force | Out-Null }
Set-ItemProperty $key DisplayName 'Job fetcher'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime]
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml($d.xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('JobFetcher').Show((New-Object Windows.UI.Notifications.ToastNotification $x))`,
JSON.stringify({ xml: `<toast activationType="protocol" launch="${xml(url)}"><visual><binding template="ToastGeneric"><text>${xml(title)}</text>${lines.map((l) => `<text>${xml(l)}</text>`).join('')}</binding></visual></toast>` }));

const SHORTCUT = ON_WINDOWS && process.env.APPDATA ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Job fetcher.lnk') : null;
export const startsWithWindows = () => !!SHORTCUT && existsSync(SHORTCUT);
/** Adds or removes a shortcut in the Startup folder, which starts the app in a minimised window at sign-in. */
export const setStartsWithWindows = (on) => powershell(`${SETTINGS}
if ($d.on) {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($d.file)
  $s.TargetPath = $d.node; $s.Arguments = 'src\\server.js --no-open'; $s.WorkingDirectory = $d.folder; $s.WindowStyle = 7
  $s.Description = 'Checks for new jobs every morning'; $s.Save()
} elseif (Test-Path -LiteralPath $d.file) { Remove-Item -LiteralPath $d.file }`, JSON.stringify({ on, file: SHORTCUT, node: process.execPath, folder: PROJECT }));
