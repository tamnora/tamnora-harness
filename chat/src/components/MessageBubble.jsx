import { useState, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/github-dark.css';
import { Copy, Check, Volume2, Square, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function CopyButton({ text, className }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);

  const handleCopy = useCallback(async () => {
    try {
      // Ensure text is a string and not empty
      const textToCopy = String(text || '').trim();
      if (!textToCopy) {
        console.warn('No text to copy');
        return;
      }

      // Try modern clipboard API first
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      } else {
        // Fallback for older browsers
        const textarea = document.createElement('textarea');
        textarea.value = textToCopy;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }

      setCopied(true);
      setError(false);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.error('Error copying to clipboard:', err);
      setError(true);
      setTimeout(() => setError(false), 1500);
    }
  }, [text]);

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={handleCopy}
      className={cn('h-7 px-2 text-xs gap-1', className)}
    >
      {error ? (
        <>
          <Copy className="size-3 text-red-500" />
          <span className="text-red-500">Error</span>
        </>
      ) : copied ? (
        <>
          <Check className="size-3 text-green-500" />
          <span>Copiado</span>
        </>
      ) : (
        <>
          <Copy className="size-3" />
          <span>Copiar</span>
        </>
      )}
    </Button>
  );
}

function PreviewButton({ code, className }) {
  const handlePreview = useCallback(() => {
    // Open a new window with the HTML content
    const previewWindow = window.open('', '_blank', 'width=800,height=600,menubar=no,toolbar=no,location=no,status=no');
    
    if (previewWindow) {
      previewWindow.document.open();
      previewWindow.document.write(code);
      previewWindow.document.close();
    } else {
      alert('No se pudo abrir la ventana de preview. Por favor, permite ventanas emergentes.');
    }
  }, [code]);

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={handlePreview}
      className={cn('h-7 px-2 text-xs gap-1', className)}
    >
      <ExternalLink className="size-3" />
      <span>Preview</span>
    </Button>
  );
}

// Priority order for Latin American Spanish voices
const LATAM_LOCALES = ['es-US', 'es-MX', 'es-AR', 'es-CO', 'es-CL', 'es-PE', 'es-419'];

function getBestSpanishVoice() {
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  // 1. Try to find a LATAM voice in priority order
  for (const locale of LATAM_LOCALES) {
    const match = voices.find((v) => v.lang === locale);
    if (match) return match;
  }
  // 2. Any Spanish voice that's not Spain
  const nonSpain = voices.find((v) => v.lang.startsWith('es') && v.lang !== 'es-ES');
  if (nonSpain) return nonSpain;
  // 3. Fall back to any Spanish voice
  return voices.find((v) => v.lang.startsWith('es')) ?? null;
}

function SpeakButton({ text }) {
  const [speaking, setSpeaking] = useState(false);

  const handleSpeak = useCallback(() => {
    if (speaking || window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.1;
    utterance.pitch = 1;

    // Voices may not be loaded yet on first call — retry once after they load
    const voice = getBestSpanishVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = 'es-AR';
      // Wait for voices to load, then retry
      window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.onvoiceschanged = null;
        const retryVoice = getBestSpanishVoice();
        if (retryVoice) {
          utterance.voice = retryVoice;
          utterance.lang = retryVoice.lang;
        }
      };
    }

    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
    setSpeaking(true);
  }, [text, speaking]);

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={handleSpeak}
      className="h-7 px-2 text-xs gap-1"
    >
      {speaking ? <Square className="size-3" /> : <Volume2 className="size-3" />}
      {speaking ? 'Detener' : 'Audio'}
    </Button>
  );
}

// Custom code block with copy button
function CodeBlock({ children, className }) {
  const lang = /language-(\w+)/.exec(className || '')?.[1] ?? '';
  
  // Extract text content recursively from React elements
  const extractText = (node) => {
    if (typeof node === 'string') return node;
    if (typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(extractText).join('');
    if (node?.props?.children) return extractText(node.props.children);
    return '';
  };
  
  const code = extractText(children).replace(/\n$/, '');
  const isSingleLine = !code.includes('\n');

  // Compact pill/chip style for single-line blocks without a language tag
  // (e.g. file names, command output items in lists)
  if (isSingleLine && !lang) {
    return (
      <span className="group inline-flex items-center gap-1.5 my-0.5 mx-1 font-mono text-sm bg-zinc-100 text-yellow-800 border border-yellow-300 dark:bg-zinc-900 dark:text-yellow-500 dark:border-zinc-700 rounded-md px-2 py-0.5">
        <span>{code}</span>
        {/* <span className="opacity-0 group-hover:opacity-100 transition-opacity">
          <CopyButton text={code} className="h-5 px-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100" />
        </span> */}
      </span>
    );
  }

  return (
    <div className="relative group my-2 rounded-lg overflow-hidden border border-border mt-5 mb-10">
      {lang && (
        <div className="flex items-center justify-between px-4 py-1 bg-zinc-800 text-zinc-400 text-xs">
          <span>{lang}</span>
          <div className="flex gap-1">
            {lang === 'html' && <PreviewButton code={code} className="text-zinc-400 hover:text-zinc-100" />}
            <CopyButton text={code} className="text-zinc-400 hover:text-zinc-100" />
          </div>
        </div>
      )}
      <pre className="overflow-x-auto p-3 bg-zinc-900 text-sm leading-relaxed ">
        <code className={className}>{children}</code>
      </pre>
      {!lang && (
        <div className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
          <CopyButton text={code} />
        </div>
      )}
    </div>
  );
}

export function MessageBubble({ message, isStreaming }) {
  const isUser = message.role === 'user';

  // Extract text content even for multipart messages (vision)
  const textContent =
    typeof message.content === 'string'
      ? message.content
      : message.content?.find?.((p) => p.type === 'text')?.text ?? '';

  const imageUrl =
    typeof message.content !== 'string'
      ? message.content?.find?.((p) => p.type === 'image_url')?.image_url?.url
      : null;

  // Colapsar rachas de saltos de línea que algunos modelos emiten en exceso
  const mdSource = textContent.replace(/\n{3,}/g, '\n\n');

  return (
    <div className={cn('mb-4', isUser ? 'flex justify-end' : 'flex justify-start')}>
      <div
        className={cn(
          'relative rounded-xl px-4 py-2 max-w-[90%] text-sm leading-relaxed break-words',
          isUser
            ? 'bg-primary/10 dark:bg-primary/20 text-foreground whitespace-pre-wrap'
            : 'bg-muted text-foreground w-full max-w-full',
          message.isError && 'border border-destructive/50'
        )}
      >
        {imageUrl && (
          <img
            src={imageUrl}
            alt="Imagen adjunta"
            className="mb-2 max-h-64 rounded-lg object-contain"
          />
        )}

        {isUser ? (
          <p>{textContent}</p>
        ) : (
          <>
            {isStreaming && !textContent ? (
              <span className="flex items-center gap-2 text-muted-foreground text-sm">
                Esperando respuesta
                <span className="flex gap-1">
                  <span className="dot-1 w-2 h-2 bg-primary rounded-full inline-block" />
                  <span className="dot-2 w-2 h-2 bg-primary rounded-full inline-block" />
                  <span className="dot-3 w-2 h-2 bg-primary rounded-full inline-block" />
                </span>
              </span>
            ) : (
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeHighlight]}
                components={{
                  code({ inline, className, children, ...props }) {
                    if (inline) {
                      return (
                        <code
                          className="bg-blue-200 dark:bg-zinc-700 px-1 py-0.5 rounded text-xs font-mono leading-tight mb-10"
                          {...props}
                        >
                          {children}
                        </code>
                      );
                    }
                    return (
                      <CodeBlock className={className} {...props}>
                        {children}
                      </CodeBlock>
                    );
                  },
                  // Style tables
                  table({ children }) {
                    return (
                      <div className="overflow-x-auto mt-2 mb-4">
                        <table className="min-w-full text-sm border border-border rounded-lg overflow-hidden">
                          {children}
                        </table>
                      </div>
                    );
                  },
                  th({ children }) {
                    return <th className="px-3 py-2 bg-muted font-semibold text-left border-b border-border">{children}</th>;
                  },
                  td({ children }) {
                    return <td className="px-3 py-2 border-b border-border">{children}</td>;
                  },
                  // Style links
                  a({ children, href }) {
                    return (
                      <a href={href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2 hover:text-primary/80">
                        {children}
                      </a>
                    );
                  },
                  // Headings
                  h1({ children }) { return <h1 className="text-xl font-bold leading-relaxed mt-3 mb-1">{children}</h1>; },
                  h2({ children }) { return <h2 className="text-lg font-semibold leading-relaxed mt-2.5 mb-1">{children}</h2>; },
                  h3({ children }) { return <h3 className="text-base font-semibold leading-relaxed mt-2 mb-0.5">{children}</h3>; },
                  h4({ children }) { return <h4 className="text-sm font-semibold leading-relaxed mt-2 mb-0.5">{children}</h4>; },
                  // Lists
                  ul({ children }) { return <ul className="list-disc list-outside pl-5 my-1">{children}</ul>; },
                  ol({ children }) { return <ol className="list-decimal list-outside pl-5 my-1">{children}</ol>; },
                  li({ children }) { return <li className="leading-relaxed my-0.5">{children}</li>; },
                  // Tighter paragraph spacing
                  p({ children }) { return <p className="leading-relaxed my-1 first:mt-0 last:mb-0">{children}</p>; },
                  // Blockquote
                  blockquote({ children }) {
                    return (
                      <blockquote className="border-l-4 border-primary/50 pl-4 my-1.5 text-muted-foreground italic">
                        {children}
                      </blockquote>
                    );
                  },
                  // Horizontal rule
                  hr() {
                    return <hr className="my-2 border-border" />;
                  },
                }}
              >
                {mdSource}
              </ReactMarkdown>
            )}

            {/* Action buttons (only when response is complete) */}
            {textContent && !isStreaming && (
              <div className="flex gap-1 mt-2 pt-2 border-t border-border/50">
                <CopyButton text={textContent} />
                <SpeakButton text={textContent} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
