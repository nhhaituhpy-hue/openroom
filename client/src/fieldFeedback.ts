import { t } from './i18n';

export function fieldFeedback(id: string, validate: (value: string) => string) {
  const input = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
  const description = input.getAttribute('aria-describedby') ?? '';
  const error = document.createElement('span');
  error.id = `${id}-error`;
  error.className = 'field-error';
  error.setAttribute('aria-live', 'polite');
  document.getElementById(`${id}-example`)!.after(error);
  function show(key: string) {
    input.setAttribute('aria-invalid', String(!!key));
    input.setAttribute('aria-describedby', key ? `${description} ${error.id}` : description);
    if (key) error.dataset.i18n = key;
    else delete error.dataset.i18n;
    error.textContent = key ? t(key) : '';
  }
  function check() {
    const message = validate(input.value.trim());
    show(message);
    return !message;
  }
  show('');
  // Blur fires before click; inserting text then can move the submit button out from under the pointer.
  input.addEventListener('input', () => { if (error.textContent) check(); });
  return { input, check, show };
}
