import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Layer, useBackButton, useMainButton } from '../telegram/buttons';
import { hapticSelection } from '../telegram/webapp';

export interface TourStep {
  /** CSS-селектор настоящего элемента на экране */
  selector: string;
  title: string;
  text: string;
}

/**
 * Экскурсия по экрану: затемняет всё, кроме нужного элемента, и подписывает
 * его со стрелкой. Шаги, чьих элементов сейчас нет на экране, пропускаются.
 */
export function Coachmarks({ steps, onDone }: { steps: TourStep[] | null; onDone: () => void }) {
  return <AnimatePresence>{steps && <Tour steps={steps} onDone={onDone} />}</AnimatePresence>;
}

const PAD = 8;

function Tour({ steps: all, onDone }: { steps: TourStep[]; onDone: () => void }) {
  const [steps] = useState(() => all.filter((s) => document.querySelector(s.selector)));
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = steps[index];

  // кнопки Telegram на время экскурсии прячем, «Назад» — закончить
  useMainButton(Layer.sheet, null);
  useBackButton(Layer.sheet, onDone);

  useEffect(() => {
    if (!steps.length) onDone();
  }, [steps.length, onDone]);

  useLayoutEffect(() => {
    if (!step) return;
    const el = document.querySelector(step.selector);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setRect(null);
    const measure = () => setRect(el.getBoundingClientRect());
    const timer = window.setTimeout(measure, 380);
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', measure);
    };
  }, [step]);

  if (!step) return null;
  const last = index === steps.length - 1;
  const next = () => {
    hapticSelection();
    if (last) onDone();
    else setIndex(index + 1);
  };

  const vh = window.innerHeight;
  const below = rect ? rect.bottom < vh * 0.55 : true;
  const hole = rect && {
    top: rect.top - PAD,
    left: Math.max(6, rect.left - PAD),
    width: Math.min(window.innerWidth - 12, rect.width + PAD * 2),
    height: rect.height + PAD * 2,
  };
  const targetX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70]"
      onClick={next}
      data-coachmarks
    >
      {hole ? (
        <motion.div
          className="pointer-events-none absolute rounded-[20px] ring-2 ring-white/90"
          initial={false}
          animate={hole}
          transition={{ type: 'spring', stiffness: 300, damping: 32 }}
          style={{ boxShadow: '0 0 0 9999px rgba(10, 12, 30, 0.66)' }}
        />
      ) : (
        <div className="absolute inset-0 bg-[rgba(10,12,30,0.66)]" />
      )}

      {hole && (
        <motion.div
          key={index}
          initial={{ opacity: 0, y: below ? 10 : -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="absolute right-4 left-4 mx-auto max-w-sm"
          style={below ? { top: hole.top + hole.height + 10 } : { bottom: vh - hole.top + 10 }}
        >
          {/* стрелка от подсказки к элементу */}
          <svg
            width="46"
            height="40"
            viewBox="0 0 48 40"
            fill="none"
            stroke="#ffd166"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="absolute"
            style={{
              left: Math.min(Math.max(targetX - 16 - 23, 8), window.innerWidth - 80),
              ...(below ? { top: -4 } : { bottom: -4 }),
              transform: below ? 'scale(1, -1)' : undefined,
            }}
            aria-hidden
          >
            <path d="M44 4 C 30 5, 14 13, 9 33" />
            <path d="M9 33 L 4 23 M9 33 L 18 29" />
          </svg>
          <div
            className="rounded-[18px] bg-card p-4 shadow-[0_18px_40px_-12px_rgba(0,0,0,0.5)]"
            style={below ? { marginTop: 40 } : { marginBottom: 40 }}
            onClick={(e) => e.stopPropagation()}
            data-coachmark={index}
          >
            <div className="font-note text-[24px] leading-none font-bold text-note">{step.title}</div>
            <p className="mt-1.5 text-[15px] leading-snug">{step.text}</p>
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[13px] text-hint">
                {index + 1} из {steps.length}
              </span>
              <div className="flex items-center gap-4">
                {!last && (
                  <button onClick={onDone} className="text-[14px] text-hint">
                    Пропустить
                  </button>
                )}
                <button
                  onClick={next}
                  data-coachmark-next
                  className="rounded-full bg-accent px-4 py-1.5 text-[15px] font-semibold text-accent-text"
                >
                  {last ? 'Готово' : 'Дальше'}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}
