// Visor de imagenes del chat: las que adjunta la persona (`msg-image`), las que
// el agente escribe en el markdown (`md-img`) y las de una tool (`tool-shot`,
// capturas y `generate_image`). Se abren en un modal con zoom y maximizar.
//
// El clic se atiende por delegacion en el documento: asi cualquier imagen que
// aparezca en la conversacion es ampliable sin tocar a quien la dibujo, y las
// que se agregan despues (streaming, historial de SQLite) funcionan igual.
// El modal es un <dialog>: Escape y el fondo cierran solos.

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const ZOOM_STEP = 1.25;

const state = { zoom: 1, x: 0, y: 0, dragging: false, startX: 0, startY: 0, originX: 0, originY: 0 };

function els() {
  return {
    modal: document.getElementById('image-modal'),
    title: document.getElementById('image-modal-title'),
    stage: document.getElementById('image-stage'),
    img: document.getElementById('image-full'),
    level: document.getElementById('image-zoom-level'),
    max: document.getElementById('image-max'),
  };
}

function apply() {
  const { stage, img, level } = els();
  if (!img || !stage) return;
  img.style.transform = `translate(${Math.round(state.x)}px, ${Math.round(state.y)}px) scale(${state.zoom})`;
  stage.classList.toggle('zoomed', state.zoom > MIN_ZOOM);
  if (level) level.textContent = `${Math.round(state.zoom * 100)}%`;
}

/** Zoom absoluto (se acota entre 1x y 6x). Volver a 1x recentra la imagen. */
export function setImageZoom(next) {
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(Number(next) * 100) / 100));
  if (!Number.isFinite(zoom) || zoom === state.zoom) return state.zoom;
  state.zoom = zoom;
  if (zoom === MIN_ZOOM) {
    state.x = 0;
    state.y = 0;
  }
  apply();
  return state.zoom;
}

export function zoomImageBy(factor) {
  return setImageZoom(state.zoom * factor);
}

export function resetImageZoom() {
  state.zoom = MIN_ZOOM;
  state.x = 0;
  state.y = 0;
  apply();
}

/** Maximizar = el modal ocupa la ventana (misma clase que usa el visor de archivos). */
export function toggleImageMax() {
  const { modal, max } = els();
  if (!modal) return false;
  const on = !modal.classList.contains('preview-maximized');
  modal.classList.toggle('preview-maximized', on);
  max?.setAttribute('aria-pressed', String(on));
  if (max) max.title = on ? 'restaurar' : 'maximizar';
  return on;
}

export function closeImage() {
  document.getElementById('image-modal')?.close();
}

/** Abre `src` en el visor, con el zoom en 1 y sin maximizar. */
export function openImage(src, alt = '') {
  const { modal, title, img } = els();
  if (!modal || !img || !src) return false;
  img.src = src;
  img.alt = alt || 'imagen';
  if (title) title.textContent = alt || 'imagen';
  state.zoom = MIN_ZOOM;
  state.x = 0;
  state.y = 0;
  modal.classList.remove('preview-maximized');
  els().max?.setAttribute('aria-pressed', 'false');
  apply();
  if (!modal.open) modal.showModal();
  return true;
}

/** Imagen del chat a la que corresponde un clic (o `null`). */
export function chatImageTarget(target) {
  const node = target instanceof Element ? target : null;
  return node ? node.closest('img.msg-image, img.md-img, img.tool-shot') : null;
}

function wire() {
  const { modal, stage, img, max } = els();
  if (!modal || !stage || !img) return;

  document.getElementById('image-zoom-in')?.addEventListener('click', () => zoomImageBy(ZOOM_STEP));
  document.getElementById('image-zoom-out')?.addEventListener('click', () => zoomImageBy(1 / ZOOM_STEP));
  document.getElementById('image-zoom-reset')?.addEventListener('click', resetImageZoom);
  document.getElementById('image-max')?.addEventListener('click', toggleImageMax);
  document.getElementById('image-close')?.addEventListener('click', closeImage);

  // Clic en el fondo (fuera de la tarjeta) cierra, como el resto de los modales.
  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.close();
  });

  // Rueda: acercar/alejar sin scrollear la pagina que quedo detras.
  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoomImageBy(event.deltaY < 0 ? 1.12 : 1 / 1.12);
    },
    { passive: false }
  );

  // Doble clic: 1x <-> 2.5x.
  stage.addEventListener('dblclick', () => setImageZoom(state.zoom > MIN_ZOOM ? MIN_ZOOM : 2.5));

  // Arrastrar para mover la imagen cuando esta ampliada (punteros, no mouse:
  // en la tablet se mueve con el dedo).
  stage.addEventListener('pointerdown', (event) => {
    if (state.zoom <= MIN_ZOOM) return;
    state.dragging = true;
    state.startX = event.clientX;
    state.startY = event.clientY;
    state.originX = state.x;
    state.originY = state.y;
    stage.classList.add('dragging');
    stage.setPointerCapture?.(event.pointerId);
  });
  stage.addEventListener('pointermove', (event) => {
    if (!state.dragging) return;
    state.x = state.originX + (event.clientX - state.startX);
    state.y = state.originY + (event.clientY - state.startY);
    apply();
  });
  const endDrag = () => {
    state.dragging = false;
    stage.classList.remove('dragging');
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  modal.addEventListener('keydown', (event) => {
    if (event.key === '+' || event.key === '=') zoomImageBy(ZOOM_STEP);
    else if (event.key === '-') zoomImageBy(1 / ZOOM_STEP);
    else if (event.key === '0') resetImageZoom();
    else return;
    event.preventDefault();
  });

  // Toda imagen de la conversacion abre el visor (en vez de navegar a la imagen).
  document.addEventListener('click', (event) => {
    const found = chatImageTarget(event.target);
    if (!found) return;
    event.preventDefault();
    openImage(found.currentSrc || found.src, found.alt);
  });

  if (max) max.title = 'maximizar';
}

wire();
