const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const key = 'amigo-secreto-code';
let code = sessionStorage.getItem(key) ?? '';
let busy = false;
let selectedMember = null;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value !== false) node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children);
  return node;
}
const p = (text, className = 'muted') => el('p', { class: className }, text);
const field = (label, input) => el('label', {}, label, input);
const input = (name, options = {}) => el('input', { name, ...options });
const button = (text, action, className = 'quiet') => el('button', { type: 'button', class: className, onclick: action }, text);
const submit = text => el('button', { type: 'submit' }, text);
const card = (title, ...children) => el('section', { class: 'card' }, el('h2', {}, title), ...children);

function tell(message = '', error = false) {
  notice.className = error ? 'error' : '';
  notice.textContent = message;
  if (error) notice.focus();
}

async function api(path, { body, method = body === undefined ? 'GET' : 'POST', access = code } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { ...(access && { Authorization: `Bearer ${access}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function remember(value) {
  code = value;
  if (value) sessionStorage.setItem(key, value);
  else {
    selectedMember = null;
    sessionStorage.removeItem(key);
  }
}

async function perform(control, action) {
  if (busy) return;
  busy = true;
  control.disabled = true;
  tell();
  try { await action(); }
  catch (error) { tell(error.status || error.name === 'InputError' ? error.message : 'No se pudo conectar. Intentá de nuevo.', true); }
  finally { control.disabled = false; busy = false; }
}

async function confirmAction(control, { title, message, confirmLabel }, action) {
  if (busy || document.querySelector('.confirmation[open]')) return;

  const cancel = button('Cancelar', () => dialog.close());
  cancel.autofocus = true;
  const dialog = el('dialog', {
    class: 'confirmation', 'aria-labelledby': 'confirmation-title', 'aria-describedby': 'confirmation-message'
  }, el('h2', { id: 'confirmation-title' }, title),
  el('p', { id: 'confirmation-message', class: 'muted' }, message),
  el('div', { class: 'confirmation-actions' }, cancel,
    button(confirmLabel, () => dialog.close('confirmed'), 'primary')));

  const confirmed = await new Promise(resolve => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      control.focus({ preventScroll: true });
      resolve(dialog.returnValue === 'confirmed');
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
  if (confirmed) await perform(control, action);
}

const form = (action, ...children) => el('form', { onsubmit: event => {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  perform(event.submitter ?? event.currentTarget.querySelector('[type=submit]'), () => action(formData));
} }, ...children);

async function update(message) {
  render(await api('/me'));
  tell(message);
}

function showWelcome() {
  app.replaceChildren(
    el('section', { class: 'hero' },
      el('div', {}, el('div', { class: 'eyebrow' }, 'EL INTERCAMBIO DE NAVIDAD'),
        el('h1', {}, 'El regalo es', el('br'), el('em', {}, 'una sorpresa.')),
        p('Armá el intercambio, prepará tu lista y dejá que el sorteo decida a quién sorprender.')),
      el('div', { class: 'stamp', 'aria-hidden': 'true' }, '✷')),
    el('div', { class: 'grid' },
      card('Acceder a un intercambio existente',
        p('Los organizadores usan su código de coordinador. Los participantes usan el código que recibieron.'),
        form(async data => {
          const access = data.get('code').trim().toUpperCase().replace(/[\s-]/g, '');
          const state = await api('/me', { access });
          remember(access);
          render(state);
        }, field('Código de acceso', input('code', { required: true, maxlength: 48, autocomplete: 'off', spellcheck: 'false' })), submit('Acceder al intercambio'))),
      card('Quiero organizar', p('Creá un intercambio y compartí un código distinto con cada participante.'),
        form(async data => {
          const created = await api('/groups', { access: '', body: { title: data.get('title') } });
          remember(created.code);
          await update('Intercambio creado. Guardá tu código de coordinador para volver a entrar.');
          const codePanel = document.querySelector('#coordinator-code');
          codePanel.open = true;
          codePanel.querySelector('summary').focus();
        }, field('Nombre del intercambio', input('title', { required: true, maxlength: 80, placeholder: 'Navidad en familia' })), submit('Crear intercambio')))));
}

function accessCode(value) {
  const text = el('code', { class: 'code', tabindex: '0' }, value);
  return el('div', { class: 'code-row' }, text, button('Copiar', async event => {
    const trigger = event.currentTarget;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        tell('Código copiado.');
        return;
      } catch { /* Try the selection-based fallback. */ }
    }

    const selection = window.getSelection();
    if (!selection) {
      tell('No se pudo copiar automáticamente. Seleccioná el código y copialo.');
      return;
    }
    text.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(text);
    selection.removeAllRanges();
    selection.addRange(range);

    // The Clipboard API is unavailable on plain HTTP, but a user-triggered copy may still work.
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { /* Leave the text selected. */ }
    if (copied) {
      selection.removeAllRanges();
      trigger.focus({ preventScroll: true });
      tell('Código copiado.');
    } else {
      tell('Código seleccionado. Copialo de forma manual.');
    }
  }));
}

function memberDetails(member) {
  const path = `/members/${member.id}`;
  const preview = p('Cargando lista de regalos…');
  const section = card(`Ficha de ${member.name}`,
    accessCode(member.code),
    p('Al cambiar el código, el anterior deja de funcionar. El sorteo y los regalos se conservan.'),
    form(async data => {
      await api(`${path}/code`, { method: 'PATCH', body: { code: data.get('code') } });
      await update('Código actualizado. Compartí el nuevo código en privado.');
    }, field('Nuevo código de 8 caracteres', input('code', { required: true, minlength: 8, maxlength: 8,
      pattern: '[A-Za-z0-9]{8}', autocomplete: 'off', spellcheck: 'false', placeholder: 'Ej.: REGALO24' })), submit('Guardar código')),
    el('p', {}, button('Generar código de 8 caracteres', event => {
      void confirmAction(event.currentTarget, {
        title: '¿Reemplazar el código actual?',
        message: 'El código anterior deja de funcionar. Compartí el nuevo código con el participante.',
        confirmLabel: 'Generar nuevo código'
      }, async () => {
        await api(`${path}/code`, { method: 'PATCH', body: { regenerate: true } });
        await update('Código nuevo generado. Compartilo en privado.');
      });
    })), el('h3', {}, 'Lista de regalos'), preview);
  section.id = 'member-details';
  section.tabIndex = -1;
  api(path).then(({ gifts }) => {
    preview.replaceWith(p(gifts.length ? `Regalos agregados: ${gifts.length}` : 'Todavía no cargó regalos.'),
      ...(gifts.length ? [giftList(gifts, false)] : []));
  }).catch(() => { preview.textContent = 'No se pudo cargar la lista. Usá Actualizar para reintentar.'; });
  return section;
}

function coordinator(state) {
  const { drawn, members, exclusions } = state;
  const selected = members.find(member => member.id === selectedMember);
  const roster = members.length ? el('ul', { class: 'entries' }, ...members.map(member => {
    const open = button(`Ver ficha de ${member.name}`, () => {
      if (busy) return;
      selectedMember = member.id;
      render(state);
      document.querySelector('#member-details').focus();
    });
    if (member.id === selectedMember) open.setAttribute('aria-current', 'true');
    return el('li', {}, el('strong', {}, member.name), accessCode(member.code), el('div', { class: 'member-action' }, open));
  })) : p('Todavía no agregaste a nadie.');
  const names = new Map(members.map(m => [m.id, m.name]));
  const select = name => el('select', { name, required: true },
    el('option', { value: '' }, 'Elegí un nombre'), ...members.map(m => el('option', { value: m.id }, m.name)));
  const visibleExclusions = selected ? exclusions.filter(({ giver }) => giver === selected.id) : exclusions;
  const exclusionsList = visibleExclusions.length ? el('ul', { class: 'entries' }, ...visibleExclusions.map(({ giver, recipient }) =>
    el('li', { class: 'split' }, el('span', {}, `${names.get(giver)} no puede sacar a ${names.get(recipient)}`),
      button('Quitar', event => perform(event.currentTarget, async () => {
        await api('/exclusions', { method: 'DELETE', body: { giver, recipient } });
        await update('Exclusión quitada.');
      }))))) : p('No hay exclusiones para mostrar. Nadie puede sacarse a sí mismo.');
  return [
    el('details', { class: 'card access', id: 'coordinator-code' },
      el('summary', {}, 'Mi código de coordinador'),
      p('Este es tu código para volver a entrar a este intercambio. Guardalo en un lugar seguro y no lo compartas con los participantes.'),
      accessCode(code)),
    el('div', { class: 'grid' },
      card('Participantes', p('Compartí cada código en privado. Podés volver a consultarlo acá.'), roster,
        ...(drawn ? [] : [form(async data => {
          await api('/members', { body: { name: data.get('name') } });
          await update('Participante agregado.');
        }, field('Nombre del participante', input('name', { required: true, maxlength: 60 })), submit('Agregar participante'))])),
      el('div', {},
        ...(selected ? [memberDetails(selected)] : []),
        card(selected ? `Exclusiones de ${selected.name}` : 'Exclusiones',
          ...(selected ? [button('Ver todas las exclusiones', () => {
            if (!busy) { selectedMember = null; render(state); }
          })] : []),
          ...(drawn ? [p('Podés editar las exclusiones, pero el sorteo vigente no cambia.')] : []), exclusionsList,
          ...(members.length < 2 ? [] : [form(async data => {
            const giver = selected?.id ?? Number(data.get('giver'));
            const result = await api('/exclusions', { body: { giver, recipient: Number(data.get('recipient')), reciprocal: data.has('both') } });
            await update(result.conflictsWithDraw ? 'Exclusión guardada. Contradice el sorteo vigente, que no se modificó.' : 'Exclusión guardada.');
          }, ...(selected ? [] : [field('Quién regala', select('giver'))]), field('A quién no puede sacar', select('recipient')),
          el('label', { class: 'check' }, input('both', { type: 'checkbox', checked: true }), 'Aplicar en ambos sentidos'), submit('Agregar exclusión'))])))),
    card('El sorteo', drawn ? p('El sorteo está listo. Cada participante puede ver a quién le tocó.') : p('Revisá la lista y las exclusiones antes de sortear. No se puede volver a sortear.'),
      ...(drawn ? [] : [button('Realizar sorteo', event => {
        void confirmAction(event.currentTarget, {
          title: '¿Confirmás el sorteo?',
          message: 'Cada participante podrá ver a quién le tocó. El sorteo no se puede deshacer ni repetir.',
          confirmLabel: 'Confirmar sorteo'
        }, async () => {
          await api('/draw', { body: {} });
          await update('¡Sorteo realizado!');
        });
      }, 'primary')]))
  ];
}

const imageInputError = message => Object.assign(new Error(message), { name: 'InputError' });
const imageAsDataUrl = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(imageInputError('No se pudo leer la imagen.'));
  reader.readAsDataURL(file);
});

async function loadImage(file) {
  const uploadLimit = 5_000_000;
  const storedImageLimit = 400_000;
  if (!file?.size) return '';
  if (file.size > uploadLimit || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw imageInputError('Subí una imagen JPG, PNG o WebP de hasta 5 MB.');

  const original = await imageAsDataUrl(file);
  if (file.size <= storedImageLimit) return original;

  // Keep the API and wishlist payload limit: resize larger originals locally before uploading.
  const image = new Image();
  image.src = original;
  try { await image.decode(); }
  catch { throw imageInputError('No se pudo abrir la imagen. Probá con otra.'); }

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (context) {
    for (const size of [1280, 960, 640]) {
      const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const resized = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
      if (resized?.size && resized.size <= storedImageLimit) return imageAsDataUrl(resized);
    }
  }
  throw imageInputError('No se pudo reducir la imagen. Probá con otra.');
}

function giftPhoto(gift) {
  const trigger = el('button', {
    type: 'button', class: 'quiet gift-photo-trigger', 'aria-label': `Ampliar foto: ${gift.name}`,
    onclick: () => {
      const close = button('Cerrar', () => dialog.close());
      close.autofocus = true;
      const dialog = el('dialog', { class: 'card gift-photo-dialog', 'aria-labelledby': 'gift-photo-title' },
        el('div', { class: 'gift-photo-heading' }, el('h2', { id: 'gift-photo-title' }, gift.name), close),
        el('img', { src: gift.image, alt: `Foto de ${gift.name}` }));
      dialog.addEventListener('close', () => {
        dialog.remove();
        trigger.focus({ preventScroll: true });
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    }
  }, el('img', { src: gift.image, alt: '', loading: 'lazy' }), el('span', {}, 'Ampliar foto'));
  return trigger;
}

function giftList(gifts, own) {
  if (!gifts.length) return p(own ? 'Tu lista todavía está vacía.' : 'Todavía no agregó regalos a su lista.');
  return el('ul', { class: 'entries gifts' }, ...gifts.map(gift => el('li', {},
    ...(gift.image ? [giftPhoto(gift)] : []),
    el('div', {}, el('strong', {}, gift.name),
      ...(gift.link ? [el('a', { href: gift.link, target: '_blank', rel: 'noopener noreferrer',
        'aria-label': `Ver enlace de ${gift.name} (nueva pestaña)` }, 'Ver enlace (nueva pestaña) ↗')] : []),
      ...(own ? [button('Quitar regalo', event => perform(event.currentTarget, async () => {
        await api(`/gifts/${gift.id}`, { method: 'DELETE' });
        await update('Regalo quitado.');
      }))] : [])))));
}

function participant(state) {
  const ownOpen = app.querySelector('.participant-own')?.open ?? false;
  const giftForm = el('section', { class: 'card participant-form', 'aria-label': 'Agregar un regalo' },
    p('Con el nombre alcanza. La foto y el enlace son opcionales.'),
    form(async data => {
      const image = await loadImage(data.get('image'));
      await api('/gifts', { body: { name: data.get('name'), link: data.get('link').trim(), image } });
      await update('Regalo agregado.');
    }, field('Nombre del regalo', input('name', { required: true, maxlength: 120, placeholder: 'Ej.: Una taza grande' })),
    el('details', {}, el('summary', {}, 'Agregar foto o enlace'),
      field('Foto (opcional, hasta 5 MB)', input('image', { type: 'file', accept: 'image/jpeg,image/png,image/webp' })),
      field('Enlace (opcional)', input('link', { type: 'url', maxlength: 2048, placeholder: 'https://' }))),
    submit('Guardar regalo')));
  const ownList = card('Mi lista de regalos', state.gifts.length ? giftList(state.gifts, true) : p('Todavía no agregaste regalos.'));
  const greeting = el('p', { class: 'participant-intro' }, el('strong', {}, `Hola, ${state.name}`), ` · ${state.title}`);
  if (state.recipient) {
    const { name, gifts } = state.recipient;
    return el('div', { class: 'participant-panel' }, greeting,
      el('section', { class: 'card participant-result', 'aria-labelledby': 'recipient-title' },
        p('¡El sorteo ya se hizo!'), el('h1', { id: 'recipient-title' }, `Te tocó regalarle a ${name}`),
        p(gifts.length ? 'Ya podés mirar los regalos que anotó.' : 'Todavía no anotó regalos en su lista.')),
      card(`Regalos que quiere ${name}`, giftList(gifts, false)),
      el('details', { class: 'card participant-own', open: ownOpen },
        el('summary', {}, 'Ver y editar mi lista de regalos'), ownList, giftForm));
  }
  return el('div', { class: 'participant-panel' }, greeting,
    el('h1', {}, 'Agregá un regalo a tu lista'), giftForm, ownList,
    el('section', { class: 'card participant-status', 'aria-labelledby': 'participant-status-title' },
      el('h2', { id: 'participant-status-title' }, 'El sorteo todavía no se hizo'),
      p('Cuando el organizador lo haga, acá vas a ver a quién le regalás.'),
      button('Actualizar', event => perform(event.currentTarget, () => update('Información actualizada.')))));
}

function render(state) {
  if (state.role !== 'coordinator') {
    const mast = document.querySelector('.mast .wrap');
    if (!mast.querySelector('.participant-exit')) {
      mast.append(button('Salir', event => {
        if (busy) return;
        event.currentTarget.remove();
        remember('');
        tell();
        showWelcome();
      }, 'participant-exit'));
    }
    app.replaceChildren(participant(state));
    return;
  }
  app.replaceChildren(el('section', { class: 'hero dashboard' },
    el('div', {}, el('div', { class: 'eyebrow' }, 'PANEL DEL COORDINADOR'),
      el('h1', {}, state.title), p(state.drawn ? 'Sorteo realizado' : 'Sorteo pendiente')),
    el('div', { class: 'actions' }, button('Actualizar', event => perform(event.currentTarget, () => update('Información actualizada.'))),
      button('Salir', () => { if (!busy) { remember(''); tell(); showWelcome(); } }))), ...coordinator(state));
}

if (code) api('/me').then(render).catch(error => {
  if (error.status === 401) remember('');
  showWelcome();
  tell(error.status ? error.message : 'No se pudo conectar. Recargá la página para reintentar.', true);
});
else showWelcome();
