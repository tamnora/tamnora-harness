// Buscar, ajustar el ancho y permalinks de linea en el visor de codigo.
//
// Los dos visores (el de artefactos `#viewer-modal` y el de archivos
// `#file-modal`) comparten el mismo `.code-view`, asi que esto se instala una vez
// por visor y hace lo mismo en los dos.
//
// La busqueda no toca el HTML resaltado: mapea el texto plano del codigo a rangos
// sobre los nodos de texto reales (`rangeFor`), asi una coincidencia que cruza dos
// tokens (`const` + `x`) se selecciona igual. El resaltado visible es la seleccion
// del navegador, que anda en todos lados sin depender de la Custom Highlight API.

/** Numero de linea en el hash (`#L42`), o null. */
export function lineFromHash(hash = globalThis.location?.hash ?? '') {
  const m = /^#L(\d+)$/.exec(String(hash ?? ''));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Pinta el gutter con un `<span>` por linea (para poder clickear y marcar una). */
export function renderGutter(gutter, lineCount) {
  if (!gutter) return;
  if (!lineCount) {
    gutter.replaceChildren();
    return;
  }
  const frag = document.createDocumentFragment();
  for (let n = 1; n <= lineCount; n += 1) {
    if (n > 1) frag.appendChild(document.createTextNode('\n'));
    const span = document.createElement('span');
    span.className = 'ln';
    span.dataset.line = String(n);
    span.textContent = String(n);
    frag.appendChild(span);
  }
  gutter.replaceChildren(frag);
}

/** Nodos de texto del `root`, en orden. */
function textNodesOf(root) {
  const out = [];
  if (!root) return out;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    out.push(node);
    node = walker.nextNode();
  }
  return out;
}

/**
 * Rango sobre `start..start+length` del texto del `root`, cruzando nodos.
 * Devuelve null si el rango se va del contenido.
 */
export function rangeFor(root, start, length = 1) {
  const nodes = textNodesOf(root);
  let offset = 0;
  let from = null;
  let to = null;
  for (const node of nodes) {
    const size = node.nodeValue?.length ?? 0;
    if (from === null && start < offset + size) from = { node, offset: start - offset };
    if (start + length <= offset + size) {
      to = { node, offset: start + length - offset };
      break;
    }
    offset += size;
  }
  if (!from || !to) return null;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

/**
 * Instala los controles sobre un visor.
 *
 * @param {object} opts
 * @param {HTMLElement} opts.modal - el `<dialog>` (para acotar el Ctrl+F y Esc)
 * @param {HTMLElement} opts.codeView - contenedor scrolleable (`.code-view`)
 * @param {HTMLElement} opts.gutter - `<pre>` de numeros de linea
 * @param {HTMLElement} opts.source - `<pre>` con el codigo
 * @param {HTMLElement} opts.searchBox - contenedor del buscador
 * @param {HTMLInputElement} opts.searchInput
 * @param {HTMLElement} opts.searchCount
 * @param {HTMLElement} opts.wrapButton
 * @param {(n:number)=>void} [opts.onLine] - al elegir una linea (default: scroll + hash)
 */
export function setupCodeView({
  modal,
  codeView,
  gutter,
  source,
  searchBox,
  searchInput,
  searchCount,
  wrapButton,
  onLine,
  permalink = true,
} = {}) {
  const state = { matches: [], index: -1, term: '' };

  const clearSelection = () => {
    const selection = window.getSelection?.();
    if (selection && selection.rangeCount) selection.removeAllRanges();
  };

  const paintCount = () => {
    if (!searchCount) return;
    if (!state.term) {
      searchCount.textContent = '';
      return;
    }
    searchCount.textContent = state.matches.length
      ? `${state.index + 1}/${state.matches.length}`
      : 'sin coincidencias';
  };

  /** Selecciona (y trae a la vista) la coincidencia actual. */
  const show = () => {
    paintCount();
    const range = state.matches[state.index];
    if (!range) return;
    const selection = window.getSelection?.();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const rect = range.getBoundingClientRect?.();
    const box = codeView?.getBoundingClientRect?.();
    // Solo scrollea si la coincidencia quedo fuera de la ventana del visor.
    if (rect && box && codeView && (rect.top < box.top || rect.bottom > box.bottom)) {
      codeView.scrollTop += rect.top - box.top - box.height / 3;
    }
  };

  const search = (term) => {
    const text = term ?? '';
    state.term = text;
    state.matches = [];
    state.index = -1;
    clearSelection();
    if (!text) return paintCount();
    const content = source?.textContent ?? '';
    const lower = content.toLowerCase();
    const needle = text.toLowerCase();
    let at = lower.indexOf(needle);
    while (at !== -1 && state.matches.length < 500) {
      const range = rangeFor(source, at, text.length);
      if (range) state.matches.push(range);
      at = lower.indexOf(needle, at + Math.max(1, needle.length));
    }
    if (state.matches.length) state.index = 0;
    show();
    return paintCount();
  };

  const step = (delta) => {
    if (!state.matches.length) return;
    const total = state.matches.length;
    state.index = (state.index + delta + total) % total;
    show();
  };

  const setWrap = (on) => {
    const wrapped = Boolean(on);
    codeView?.classList.toggle('wrap', wrapped);
    wrapButton?.setAttribute('aria-pressed', String(wrapped));
    return wrapped;
  };

  /** Marca la linea `n` en el gutter y la trae a la vista. */
  const markLine = (n) => {
    const lines = gutter ? [...gutter.querySelectorAll('.ln')] : [];
    for (const line of lines) line.classList.toggle('is-active', line.dataset.line === String(n));
    const target = lines.find((line) => line.dataset.line === String(n));
    target?.scrollIntoView?.({ block: 'center' });
  };

  const gotoLine = (n, { hash = false } = {}) => {
    if (!Number.isInteger(n) || n < 1) return;
    markLine(n);
    if (hash) {
      const url = new URL(globalThis.location.href);
      url.hash = `L${n}`;
      globalThis.history.replaceState(null, '', url);
    }
    onLine?.(n);
  };

  const openSearch = () => {
    if (!searchBox || !searchInput) return;
    searchBox.hidden = false;
    searchInput.focus();
    searchInput.select?.();
  };

  const closeSearch = () => {
    if (!searchBox) return;
    searchBox.hidden = true;
    state.term = '';
    state.matches = [];
    state.index = -1;
    clearSelection();
    paintCount();
  };

  searchInput?.addEventListener('input', () => search(searchInput.value));
  searchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
      return;
    }
    // Esc cierra solo el buscador; el modal sigue abierto.
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    }
  });

  wrapButton?.addEventListener('click', () =>
    setWrap(wrapButton.getAttribute('aria-pressed') !== 'true')
  );

  // Click en un numero de linea: deja el permalink `#L<n>`.
  gutter?.addEventListener('click', (event) => {
    const span = event.target.closest?.('.ln');
    const n = Number(span?.dataset.line);
    if (!Number.isInteger(n) || n < 1) return;
    closeSearch();
    gotoLine(n, { hash: permalink });
  });

  // Ctrl/Cmd+F busca dentro del visor (no en la consola entera).
  modal?.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
    event.preventDefault();
    openSearch();
  });

  return {
    openSearch,
    closeSearch,
    search,
    step,
    setWrap,
    gotoLine,
    markLine,
    get state() {
      return { ...state };
    },
  };
}
