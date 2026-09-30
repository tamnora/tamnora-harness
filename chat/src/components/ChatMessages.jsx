import { useEffect, useRef, useCallback } from 'react';
import { MessageBubble } from './MessageBubble';
import { TamnoraWatermark } from './TamnoraWatermark';

export function ChatMessages({ messages, streaming }) {
  const containerRef = useRef(null);
  const bottomRef = useRef(null);
  const isAtBottomRef = useRef(true);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    isAtBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  // Auto-scroll: instant during streaming (avoids animation jitter), smooth otherwise
  useEffect(() => {
    if (!isAtBottomRef.current) return;
    const el = containerRef.current;
    if (!el) return;
    if (streaming) {
      el.scrollTop = el.scrollHeight;
    } else {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, streaming]);

  const visibleMessages = messages.filter((m) => m.role !== 'system');

  return (
    <main
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 min-h-0 overflow-y-auto py-4 px-3 max-w-4xl w-full mx-auto"
    >
      {visibleMessages.length === 0 && (
        <div className="flex items-center justify-center h-full min-h-[60vh]">
          <TamnoraWatermark />
        </div>
      )}

      {visibleMessages.map((msg, i) => (
        <MessageBubble
          key={i}
          message={msg}
          isStreaming={streaming && i === visibleMessages.length - 1 && msg.role === 'assistant'}
        />
      ))}

      <div ref={bottomRef} />
    </main>
  );
}
