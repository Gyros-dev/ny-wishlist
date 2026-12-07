import { useIsPresent } from 'framer-motion';
import { useState } from 'react';
import { Layer, useMainButton } from '../telegram/buttons';
import { Sheet } from './Sheet';

const DEFAULT_TEXT = 'Спасибо огромное! Очень приятно 🎉';

/** «Спасибо» всем, кто дарил: участникам сбора и тем, кто дарил сам. Кто они — именинник не узнаёт. */
export function ThanksSheet({
  open,
  onClose,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  onSend: (text: string) => Promise<void>;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Сказать спасибо">
      <ThanksForm onSend={onSend} />
    </Sheet>
  );
}

function ThanksForm({ onSend }: { onSend: (text: string) => Promise<void> }) {
  const isPresent = useIsPresent();
  const [text, setText] = useState(DEFAULT_TEXT);
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      await onSend(text);
    } finally {
      setSending(false);
    }
  };

  useMainButton(Layer.sheet, { text: '💌 Отправить', onClick: () => void send(), loading: sending }, isPresent);

  return (
    <div className="space-y-3 pb-2" data-thanks-form>
      <div className="flex flex-col items-center pt-1 text-center">
        <div className="bob text-[52px]">💌</div>
        <p className="mt-2 px-4 text-[14px] leading-snug text-hint">
          Бот перешлёт сообщение всем, кто скидывался вам на подарок или дарил сам. Кто именно — останется сюрпризом
        </p>
      </div>
      <textarea
        name="thanks"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={300}
        rows={4}
        className="block w-full resize-none rounded-[14px] bg-card px-4 py-3 text-[16px] leading-snug outline-none focus:ring-2 focus:ring-accent"
      />
      <div className="px-2 text-right text-[12px] text-hint">{text.length} / 300</div>
    </div>
  );
}
