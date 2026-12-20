import { api } from './api';
import { t } from './i18n';

// Home and admin share a browser session and the same sign-out choices.
export function bindLogout(trigger: HTMLElement, destination: string): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'confirm logout-dialog';
  dialog.setAttribute('aria-labelledby', 'logout-title');
  dialog.setAttribute('aria-describedby', 'logout-detail');
  dialog.innerHTML = `
    <h2 id="logout-title"></h2>
    <p id="logout-detail"></p>
    <p class="error hidden" role="alert"></p>
    <div class="dialog-actions">
      <button class="primary" id="logout-here"></button>
      <button class="ghost" id="logout-all"></button>
      <button class="ghost" id="logout-cancel" autofocus></button>
    </div>`;
  document.body.append(dialog);
  const [here, all, cancel] = dialog.querySelectorAll('button');
  const error = dialog.querySelector<HTMLElement>('[role=alert]')!;
  trigger.addEventListener('click', () => {
    dialog.querySelector('h2')!.textContent = t('home.logout');
    dialog.querySelector('p')!.textContent = t('session.detail');
    error.classList.add('hidden');
    here.textContent = t('session.here');
    all.textContent = t('session.all');
    cancel.textContent = t('home.cancel');
    dialog.showModal();
  });
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  here.onclick = () => void signOut(false);
  all.onclick = () => void signOut(true);

  async function signOut(everywhere: boolean): Promise<void> {
    here.disabled = all.disabled = cancel.disabled = true;
    error.classList.add('hidden');
    try {
      const result = await api(everywhere ? '/api/auth/logout-all' : '/api/auth/logout', { method: 'POST' });
      if (!result.ok) throw new Error('logout not confirmed');
      location.replace(destination);
    } catch {
      here.disabled = all.disabled = cancel.disabled = false;
      error.textContent = t('session.error');
      error.classList.remove('hidden');
      cancel.focus();
    }
  }
}
