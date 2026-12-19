(() => {
  const nav = document.querySelector('.masthead');
  const toggle = nav.querySelector('.toggle');
  const editions = nav.querySelector('.editions');
  const mobile = window.matchMedia('(max-width: 1000px)');

  function closeMenus() {
    toggle.setAttribute('aria-expanded', 'false');
    editions.open = false;
  }

  toggle.hidden = false;
  toggle.addEventListener('click', () => {
    if (toggle.getAttribute('aria-expanded') === 'true') closeMenus();
    else toggle.setAttribute('aria-expanded', 'true');
  });
  document.addEventListener('click', event => {
    if (!nav.contains(event.target) || event.target.closest('a')) closeMenus();
  });
  document.addEventListener('focusin', event => {
    if (!nav.contains(event.target)) closeMenus();
    else if (!editions.contains(event.target)) editions.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (editions.open) {
      editions.open = false;
      editions.querySelector('summary').focus();
    } else if (toggle.getAttribute('aria-expanded') === 'true') {
      closeMenus();
      toggle.focus();
    }
  });
  mobile.addEventListener('change', closeMenus);
  window.addEventListener('pageshow', closeMenus);

  const sections = Array.from(nav.querySelectorAll('#links > a, .masthead > .button'), link => ({
    link, target: document.querySelector(link.hash)
  })).sort((a, b) => a.target.offsetTop - b.target.offsetTop);
  function markSection() {
    const atBottom = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
    const current = atBottom ? '#contacto' : sections.filter(({target}) =>
      target.getBoundingClientRect().top <= nav.offsetHeight + 40
    ).at(-1)?.link.hash;
    for (const {link} of sections) {
      if (link.hash === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  window.addEventListener('scroll', markSection, { passive: true });
  markSection();

  // Medianoche del primer día en República Dominicana (UTC-4).
  const start = Date.parse('2027-06-17T00:00:00-04:00');
  const countdown = document.querySelector('.countdown');
  const digits = countdown.querySelectorAll('b');
  function updateTime() {
    const seconds = Math.ceil((start - Date.now()) / 1000);
    countdown.hidden = seconds <= 0;
    if (countdown.hidden) return;
    const values = [seconds / 86400, seconds / 3600 % 24, seconds / 60 % 60, seconds % 60];
    digits.forEach((digit, index) => {
      const value = String(Math.floor(values[index])).padStart(2, '0');
      if (digit.textContent !== value) digit.textContent = value;
    });
    setTimeout(updateTime, 1000);
  }
  updateTime();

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
      if (settings.mode === 'email') return;
      if (settings.mode === 'forms') {
        const link = document.createElement('a');
        link.href = settings.url;
        link.className = 'button navy';
        link.textContent = 'Abrir formulario de Microsoft Forms';
        state.replaceChildren(link);
      } else if (settings.mode === 'direct') {
        state.hidden = true;
        send.disabled = false;
        form.hidden = false;
      } else {
        throw new Error();
      }
    } catch {
      // La solicitud por correo del HTML también funciona sin JavaScript o sin Microsoft 365.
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

