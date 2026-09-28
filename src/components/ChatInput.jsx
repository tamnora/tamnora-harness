import { useState, useRef, useCallback, useEffect } from 'react';
import { Send, Loader2, Mic, MicOff, ImagePlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
async function uploadToCloudinary(file) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', 'imatamnora');
  const res = await fetch('https://api.cloudinary.com/v1_1/tamnora/image/upload', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) throw new Error('Error al subir imagen');
  const data = await res.json();
  return data.secure_url;
}

// ---------------------------------------------------------------------------
// Deduplicación del dictado
//
// La API de voz (sobre todo en Android Chrome) entrega los finales de formas
// incompatibles entre versiones: resultados ACUMULATIVOS ("Qué" → "Qué sabes"
// → "Qué sabes sobre"), re-entrega del mismo enunciado con resultIndex
// inconsistente, o re-escucha del final de la frase anterior al reiniciar.
// Concatenar a lo bruto produce el clásico "qué qué sabes qué sabes sobre…".
// smartMerge agrega cada fragmento exactamente una vez.
// ---------------------------------------------------------------------------

const normWords = (s) =>
  s
    .toLowerCase()
    .replace(/[.,;:!?¡¿"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function smartMerge(prev, next) {
  const pOrig = (prev ?? '').trim();
  const nOrig = (next ?? '').trim();
  if (!nOrig) return pOrig;
  if (!pOrig) return nOrig;

  const p = normWords(pOrig);
  const n = normWords(nOrig);
  if (!n) return pOrig;

  // next es una re-entrega idéntica (o un sufijo que ya estaba al final)
  if (p === n || p.endsWith(` ${n}`)) return pOrig;
  // next extiende lo ya dictado (final acumulativo): reemplazar
  if (n.startsWith(p)) return nOrig;
  // El fragmento ya aparece dentro del tramo reciente del dictado
  // (re-entrega de fragmentos ya confirmados): ignorar
  if (p.slice(-200).includes(n)) return pOrig;

  // Continuación con solapamiento: "...sobre la" + "la filosofía" → "…la filosofía"
  const pw = pOrig.split(/\s+/);
  const nw = nOrig.split(/\s+/);
  const maxK = Math.min(pw.length, nw.length);
  for (let k = maxK; k > 0; k--) {
    if (normWords(pw.slice(-k).join(' ')) === normWords(nw.slice(0, k).join(' '))) {
      // El solapamiento ya está en prev: agregar solo la parte nueva de next
      const added = nw.slice(k).join(' ').trim();
      return added ? `${pOrig} ${added}` : pOrig;
    }
  }

  // Contenido completamente nuevo: agregar
  return `${pOrig} ${nOrig}`;
}

export function ChatInput({ onSend, streaming, modelId, models = [] }) {
  const [text, setText] = useState('');
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [listening, setListening] = useState(false);
  const [uploading, setUploading] = useState(false);

  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const recognitionRef = useRef(null);
  const baseTextRef = useRef('');      // texto antes de iniciar el dictado
  const dictatedRef = useRef('');      // texto dictado acumulado, ya deduplicado
  const sessionFinalsRef = useRef([]); // finales de la sesión actual, por índice
  const shouldListenRef = useRef(false); // el usuario quiere seguir dictando

  const selectedModel = models.find((m) => m.id === modelId);
  const supportsVision = selectedModel?.vision ?? false;

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
  }, [text]);

  const handleFileChange = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
    e.target.value = '';
  }, []);

  const removeImage = useCallback(() => {
    setImageFile(null);
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImagePreview(null);
  }, [imagePreview]);

  const handleSend = useCallback(async () => {
    const message = text.trim();
    if (!message || streaming) return;

    setText('');

    let imageUrl = null;
    if (imageFile && supportsVision) {
      setUploading(true);
      try {
        imageUrl = await uploadToCloudinary(imageFile);
      } catch {
        imageUrl = null;
      } finally {
        setUploading(false);
        removeImage();
      }
    } else {
      removeImage();
    }

    onSend({ text: message, imageUrl, modelId });
  }, [text, imageFile, supportsVision, streaming, modelId, onSend, removeImage]);

  const handleKeyDown = useCallback(
    (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  const stopSpeech = useCallback(() => {    shouldListenRef.current = false;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
  }, []);

  // Liberar el micrófono al desmontar
  useEffect(
    () => () => {
      shouldListenRef.current = false;
      recognitionRef.current?.abort?.();
    },
    []
  );

  const toggleSpeech = useCallback(() => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert('Tu navegador no soporta dictado por voz. Probá con Chrome o Edge.');
      return;
    }

    if (listening) {
      stopSpeech();
      return;
    }

    // Guardar el texto actual como base para no pisarlo
    baseTextRef.current = text;
    dictatedRef.current = '';
    sessionFinalsRef.current = [];

    const createRecognition = () => {
      const recognition = new SpeechRecognition();
      recognition.lang = 'es-AR';
      recognition.continuous = true;
      recognition.interimResults = true; // ver transcripción en vivo
      recognition.maxAlternatives = 1;

      // Se escanea SIEMPRE todo `results`, pero cada final se procesa solo si
      // su texto cambió respecto al anterior, y pasa por smartMerge. Cubre los
      // tres defectos de la API de voz (Android): finales acumulativos
      // ("Qué" → "Qué sabes" → …), re-entregas con resultIndex inconsistente
      // y solapamiento de frases al reiniciar tras cada corte.
      recognition.onresult = (e) => {
        let interim = '';
        for (let i = 0; i < e.results.length; i++) {
          const transcript = e.results[i][0]?.transcript ?? '';
          if (e.results[i].isFinal) {
            if (sessionFinalsRef.current[i] !== transcript) {
              sessionFinalsRef.current[i] = transcript;
              dictatedRef.current = smartMerge(dictatedRef.current, transcript);
            }
          } else {
            interim += transcript;
          }
        }
        const combined = [
          baseTextRef.current,
          dictatedRef.current,
          interim,
        ]
          .filter(Boolean)
          .join(' ')
          .trim();
        setText(combined);
      };

      recognition.onerror = (e) => {
        // 'no-speech' y 'aborted' se recuperan solos en onend (auto-restart)
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        shouldListenRef.current = false;
        setListening(false);
      };

      recognition.onend = () => {
        if (!shouldListenRef.current) {
          setListening(false);
          return;
        }
        // Chrome corta la escucha tras unos segundos de silencio (Android lo
        // hace después de cada frase): usar siempre una instancia nueva, con
        // resultados limpios garantizados.
        sessionFinalsRef.current = [];
        try {
          recognitionRef.current = createRecognition();
          recognitionRef.current.start();
        } catch {
          setListening(false);
        }
      };

      return recognition;
    };

    shouldListenRef.current = true;
    try {
      const recognition = createRecognition();
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
    } catch {
      shouldListenRef.current = false;
      setListening(false);
    }
  }, [listening, text, stopSpeech]);

  const busy = streaming || uploading;

  return (
    <footer className="w-full bg-background/95 backdrop-blur border-t border-border shrink-0">
      {/* Image preview */}
      {imagePreview && (
        <div className="relative mx-3 mt-3 w-fit">
          <img src={imagePreview} alt="Vista previa" className="h-24 rounded-lg object-contain border border-border" />
          <button
            onClick={removeImage}
            className="absolute -top-2 -right-2 bg-destructive text-destructive-foreground rounded-full p-0.5"
          >
            <X className="size-3" />
          </button>
        </div>
      )}

      <div className="flex items-end gap-2 p-3">
        {/* Mic */}
        <Button
          variant="icon"
          size="icon"
          onClick={toggleSpeech}
          className="shrink-0 self-end mb-0.5"
          title={listening ? 'Detener grabación' : 'Dictado por voz'}
        >
          {listening ? <MicOff className="size-4 text-destructive" /> : <Mic className="size-4" />}
        </Button>

        {/* Image upload (only for vision models) */}
        {supportsVision && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFileChange}
            />
            <Button
              variant="icon"
              size="icon"
              onClick={() => fileInputRef.current?.click()}
              className="shrink-0 self-end mb-0.5"
              title="Adjuntar imagen"
            >
              <ImagePlus className="size-4" />
            </Button>
          </>
        )}

        <Textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Escribe un mensaje…"
          rows={1}
          className="flex-1 min-h-[42px] py-2.5 leading-relaxed"
          disabled={busy}
        />

        {/* Send */}
        <Button
          size="icon"
          onClick={handleSend}
          disabled={!text.trim() || busy}
          className="shrink-0 self-end mb-0.5"
          title="Enviar (Enter)"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Send className="size-4" />
          )}
        </Button>
      </div>
    </footer>
  );
}
