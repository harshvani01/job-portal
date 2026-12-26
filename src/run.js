// Starts checks in the background. How they're going is in `task`.
import { checkAll, checkNew, task } from './engine.js';
import { mailToCheck } from './mail.js';
import { updateToday } from './today.js';

let newWaiting = false;
export function start(work) {
  if (task.running) throw new Error('A check is already running');
  work().then(() => updateToday()).catch((e) => { task.error = e.message; }).finally(startWaiting);
}
export const startWaiting = () => { if (newWaiting && !task.running) { newWaiting = false; start(checkNew); } };
/** Checks companies that were just added, now or as soon as the running check is over. */
export const startNew = () => { if (task.running) newWaiting = true; else start(checkNew); };
/** Checks everything. The mailbox is asked for first, so that the check is already running when this returns. */
export async function startCheck() {
  const also = await mailToCheck();
  start(() => checkAll({ also }));
  return task;
}
