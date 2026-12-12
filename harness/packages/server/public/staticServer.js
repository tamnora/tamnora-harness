// Formulario de `/static-server`: runtime, carpeta del proyecto y puerto.
// El arranque real lo hace `POST /api/static-server` (procs + allowlist).

import { api, el, state } from './core.js';

const RUNTIMES = [
  { id: 'node', label: 'NodeJS · incluido (sin dependencias)' },
  { id: 'python', label: 'Python · python -m http.server' },
  { id: 'python3', label: 'Python 3 · python3 -m http.server' },
  { id: 'php', label: 'PHP · php -S' },
];

function field(label, control) {
  const wrap = el('label', 'field');
  wrap.append(el('span', '', label), control);
  return wrap;
}

/**
 * Abre el formulario y resuelve con `{ url, port, runtime, folder, openPreview }`
 * al arrancar, o `null` si se cancela.
 */
export function openStaticServerDialog() {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };

    const dialog = el('dialog', 'modal static-server-modal');
    dialog.id = 'static-server-modal';
    dialog.setAttribute('aria-label', 'servidor estático');
    const form = document.createElement('form');
    form.className = 'modal-card';
    form.noValidate = true;

    const runtime = document.createElement('select');
    runtime.id = 'static-server-runtime';
    for (const item of RUNTIMES) {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      runtime.appendChild(option);
    }

    const folder = document.createElement('input');
    folder.type = 'text';
    folder.id = 'static-server-folder';
    folder.placeholder = 'vacío = raíz del proyecto · ej. website';
    folder.autocomplete = 'off';
    folder.spellcheck = false;
    folder.setAttribute('aria-label', 'carpeta del proyecto a servir');
    const folders = document.createElement('datalist');
    folders.id = 'static-server-folders';
    folder.setAttribute('list', folders.id);

    const port = document.createElement('input');
    port.type = 'number';
    port.id = 'static-server-port';
    port.min = '1';
    port.max = '65535';
    port.value = '8000';
    port.setAttribute('inputmode', 'numeric');
    port.setAttribute('aria-label', 'puerto del servidor estático');
    let portTouched = false;
    port.addEventListener('input', () => {
      portTouched = true;
    });

    const openPreview = document.createElement('input');
    openPreview.type = 'checkbox';
    openPreview.id = 'static-server-preview';
    openPreview.checked = true;
    const previewRow = el('label', 'check');
    previewRow.append(openPreview, el('span', '', 'abrir en la vista previa'));

    const status = el('span', 'summary');
    status.id = 'static-server-status';
    status.setAttribute('role', 'status');
    const setStatus = (text, isError = false) => {
      status.className = isError ? 'summary err' : 'summary';
      status.textContent = text;
    };

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn';
    cancel.textContent = 'cancelar';
    cancel.addEventListener('click', () => finish(null));
    const start = document.createElement('button');
    start.type = 'submit';
    start.className = 'btn primary';
    start.id = 'static-server-start';
    start.textContent = 'arrancar';
    const actions = el('div', 'row');
    actions.append(cancel, start);

    const project = el('p', 'muted verify-line');
    project.append(el('span', '', 'proyecto: '), el('code', '', state.cwd || '—'));

    form.append(
      el('h3', '', 'servidor estático'),
      el('p', 'muted verify-line', 'Sirve una carpeta del proyecto por HTTP. El proceso queda en procs para detenerlo.'),
      project,
      field('runtime', runtime),
      field('carpeta', folder),
      field('puerto', port),
      previewRow,
      status,
      actions
    );
    form.appendChild(folders);
    dialog.appendChild(form);
    document.body.append(dialog);

    dialog.addEventListener('close', () => {
      if (finished) return;
      finished = true;
      dialog.remove();
      resolve(null);
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (start.disabled) return;
      const portValue = Number(port.value);
      if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
        setStatus('el puerto tiene que ser un número entre 1 y 65535.', true);
        port.focus();
        return;
      }
      start.disabled = true;
      setStatus('arrancando…');
      const data = await api('/api/static-server', {
        method: 'POST',
        body: { root: state.cwd, path: folder.value.trim(), runtime: runtime.value, port: portValue },
      }).catch((error) => ({ error: error.message }));
      start.disabled = false;
      if (data?.error) {
        setStatus(data.error, true);
        return;
      }
      finish({
        ...data,
        runtime: runtime.value,
        openPreview: openPreview.checked,
      });
    });

    dialog.showModal();
    runtime.focus();

    // Carpetas del proyecto para el datalist (el campo vacío = raíz).
    api(`/api/files/dirs?root=${encodeURIComponent(state.cwd)}`)
      .then((data) => {
        for (const dir of data?.dirs ?? []) {
          const option = document.createElement('option');
          option.value = dir.path;
          folders.appendChild(option);
        }
      })
      .catch(() => null);

    // Puerto: 8000 y, si está ocupado, 8080. Si el usuario ya escribió, no se pisa.
    (async () => {
      const free = async (candidate) => {
        const out = await api(`/api/ports/${candidate}`).catch(() => null);
        if (!out || out.error) return null;
        return !out.listening;
      };
      const first = await free(8000);
      if (first === null) return setStatus('no pude verificar el puerto: probá igual.');
      if (first) return setStatus('puerto 8000 libre.');
      const second = await free(8080);
      if (second === null) return setStatus('8000 ocupado y no pude verificar 8080.');
      if (second) {
        if (!portTouched && port.value === '8000') port.value = '8080';
        setStatus('8000 ocupado: usé 8080 (podés cambiarlo).');
        return;
      }
      setStatus('8000 y 8080 ocupados: elegí otro puerto.', true);
    })();
  });
}
