(() => {
  const form = document.querySelector('#program-form');
  const send = form.querySelector('button');
  const status = document.querySelector('#status');
  const fields = [...form.querySelectorAll('input')];

  function validate(input) {
    const value = input.value.trim();
    input.setCustomValidity('');
    if (value && input.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      input.setCustomValidity('Escribe un correo completo, como tu@empresa.com.');
    } else if (input.type === 'text' && input.value && !/[\p{L}\p{N}]/u.test(value)) {
      input.setCustomValidity('Escribe un nombre válido.');
    }
  }
  fields.forEach(input => input.addEventListener('input', () => validate(input)));
  async function loadForm() {
    const state = document.querySelector('#form-state');
    try {
      const response = await fetch('/api/formulario-2027', { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      const settings = await response.json();
      if (settings.mode === 'forms') {
        const link = document.createElement('a');
        link.href = settings.url;
        link.className = 'cta';
        link.textContent = 'Abrir formulario de Microsoft Forms';
        document.querySelector('.event-info .cta').href = settings.url;
        state.replaceChildren(link);
      } else if (settings.mode === 'direct') {
        state.hidden = true;
        send.disabled = false;
        form.hidden = false;
      } else {
        throw new Error();
      }
    } catch {
      const link = document.createElement('a');
      link.href = 'mailto:info@cesinternacional.com?subject=Programa%20CORLAFC%202027';
      link.textContent = 'info@cesinternacional.com';
      state.replaceChildren('El formulario no está disponible en este momento. Para consultar el programa, escríbenos a ', link, '.');
    }
  }
  loadForm();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (send.disabled) return;
    fields.forEach(validate);
    if (!form.reportValidity()) return;

    const body = Object.fromEntries(fields.map(input => [input.name,input.value.trim()]));
    send.disabled = true;
    fields.forEach(input => input.readOnly = true);
    status.removeAttribute('data-error');
    status.textContent = 'Enviando tu solicitud…';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(form.action, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body), signal: controller.signal, redirect: 'error'
      });
      const data = await response.json();
      if (!response.ok || data.ok !== true) {
        if (response.status === 400) throw new Error('invalid');
        throw new Error('unavailable');
      }
      status.textContent = response.status === 202 || data.pending
        ? 'Tu solicitud quedó registrada. La confirmación está pendiente. No necesitas enviarla de nuevo.'
        : 'Tu solicitud quedó registrada. Revisa tu correo para ver la confirmación. Si ya habías solicitado el programa, conservamos tu registro original.';
      send.hidden = true;
      fields.forEach(input => input.closest('label').hidden = true);
      form.querySelector('.notice').hidden = true;
      form.reset();
    } catch (error) {
      fields.forEach(input => input.readOnly = false);
      send.disabled = false;
      status.setAttribute('data-error','');
      if (error.message === 'invalid') {
        status.textContent = 'Revisa tu nombre, correo y empresa e inténtalo de nuevo.';
      } else {
        const link = document.createElement('a');
        link.href = 'mailto:info@cesinternacional.com?subject=Programa%20CORLAFC%202027';
        link.textContent = 'info@cesinternacional.com';
        status.replaceChildren('No pudimos confirmar la solicitud. Inténtalo más tarde o escríbenos a ', link, '.');
      }
    } finally {
      clearTimeout(timer);
      status.focus();
    }
  });
})();

