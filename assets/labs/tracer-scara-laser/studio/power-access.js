// Authorization belongs to this page instance, including after a browser session restore.
const studentLimit = 15;
let unlocked = false;
let promptOpen = false;
export const powerLimit = () => unlocked ? 100 : studentLimit;

export function effectivePower(percent) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw Error('Enter a power between 0% and 100%.');
  }
  return Math.min(percent, powerLimit());
}

export function lockPower() {
  unlocked = false;
  const dialog = document.getElementById('powerDialog');
  if (dialog?.open) dialog.close('cancel');
}

async function matchesCode(code) {
  const bytes = hex => Uint8Array.from(hex.match(/../g), byte => parseInt(byte, 16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: bytes('6a60b12da444f0457b21644fdc4214fe'), iterations: 310000
  }, key, 256);
  const expected = bytes('85bb0c23c62aa8a4101222dd76ac70d22b38acd294b43d4d5b5541a8e1c4615a');
  return new Uint8Array(bits).every((byte, i) => byte === expected[i]);
}

export async function unlockPower() {
  if (unlocked) return true;
  if (promptOpen) return false;
  const dialog = document.getElementById('powerDialog');
  const form = dialog.querySelector('form');
  const field = form.elements.code;
  const submit = form.querySelector('[type=submit]');
  const status = form.querySelector('[role=status]');
  field.value = '';
  status.textContent = '';
  submit.disabled = false;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  promptOpen = true;
  const attempt = new AbortController();
  const {signal} = attempt;
  let resolveResult;
  const result = new Promise(resolve => { resolveResult = resolve; });
  function finish() {
    if (dialog.open || signal.aborted) return;
    attempt.abort();
    field.value = '';
    promptOpen = false;
    resolveResult(unlocked && dialog.returnValue === 'unlock');
  }
  function close(choice) {
    dialog.close(choice);
    finish();
  }
  dialog.addEventListener('close', finish, {signal});
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close('cancel');
  }, {signal});
  form.querySelector('[type=button]').addEventListener('click', () => close('cancel'), {signal});
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    const code = field.value;
    field.value = '';
    try {
      const matches = await matchesCode(code);
      if (signal.aborted || !dialog.open) return;
      if (matches) {
        unlocked = true;
        close('unlock');
        return;
      }
      status.textContent = 'Incorrect code. The 15% limit is still on.';
    } catch {
      if (!signal.aborted) status.textContent = 'Code verification is unavailable. The 15% limit is still on.';
    } finally {
      if (!signal.aborted && dialog.open) {
        submit.disabled = false;
        field.focus();
      }
    }
  }, {signal});
  return result;
}
