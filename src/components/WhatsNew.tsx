import { AnimatePresence, motion } from 'framer-motion';
import { Check, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Layer, useBackButton, useMainButton } from '../telegram/buttons';
import { hapticSelection } from '../telegram/webapp';

/**
 * «Что нового»: каждый слайд — макет кусочка интерфейса с подписями от руки и
 * стрелками к кнопкам. Когда показывать — utils/release.ts.
 */

// --- подписи от руки ---------------------------------------------------------

type ArrowDir = 'down-left' | 'down-right' | 'up-left' | 'up-right';

/** Изогнутая стрелка: по умолчанию сверху справа вниз влево */
function Arrow({ dir = 'down-left', size = 44 }: { dir?: ArrowDir; size?: number }) {
  const sx = dir.endsWith('right') ? -1 : 1;
  const sy = dir.startsWith('up') ? -1 : 1;
  return (
    <svg
      width={size}
      height={size * 0.85}
      viewBox="0 0 48 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ transform: `scale(${sx}, ${sy})` }}
      aria-hidden
    >
      <path d="M44 4 C 30 5, 14 13, 9 33" />
      <path d="M9 33 L 4 23 M9 33 L 18 29" />
    </svg>
  );
}

/** Подпись маркером со стрелкой; позиция — через className (absolute …) */
function Note({
  children,
  dir = 'down-left',
  className = '',
  arrowFirst = false,
}: {
  children: ReactNode;
  dir?: ArrowDir;
  className?: string;
  arrowFirst?: boolean;
}) {
  const arrow = <Arrow dir={dir} />;
  return (
    <div className={`pointer-events-none absolute flex items-center gap-0.5 text-note ${className}`}>
      {arrowFirst && arrow}
      <span className="font-note text-[21px] leading-[1.05] font-bold whitespace-pre-line">{children}</span>
      {!arrowFirst && arrow}
    </div>
  );
}

/** Нижняя кнопка Telegram на макете */
function MockButton({ children, faded = false }: { children: ReactNode; faded?: boolean }) {
  return (
    <div
      className={`flex h-12 items-center justify-center rounded-[12px] bg-accent text-[16px] font-semibold text-accent-text shadow-[0_8px_20px_-8px_rgba(36,129,204,0.7)] ${
        faded ? 'opacity-40' : ''
      }`}
    >
      {children}
    </div>
  );
}

function MockAvatar({ letters, color }: { letters: string; color: string }) {
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white"
      style={{ background: color }}
    >
      {letters}
    </span>
  );
}

// --- слайды ------------------------------------------------------------------

function StagesArt() {
  const steps = ['Сбор', 'Выбор', 'Покупка', 'Подарено'];
  return (
    <div className="relative pt-14">
      <Note className="top-0 left-[27%]" dir="down-left">
        вы здесь
      </Note>
      <div className="rounded-[18px] bg-card p-4 shadow-sm">
        <div className="relative grid grid-cols-4">
          <span className="absolute top-[13px] right-[12.5%] left-[12.5%] h-[3px] rounded-full bg-fill" />
          <span className="absolute top-[13px] left-[12.5%] h-[3px] w-[25%] rounded-full bg-success" />
          {steps.map((title, i) => (
            <div key={title} className="relative flex flex-col items-center gap-1">
              <span
                className={`flex h-[29px] w-[29px] items-center justify-center rounded-full text-[13px] font-bold ${
                  i === 0 ? 'bg-success text-white' : i === 1 ? 'bg-accent text-accent-text ring-4 ring-accent/20' : 'bg-fill text-hint'
                }`}
              >
                {i === 0 ? <Check size={15} strokeWidth={3} /> : i + 1}
              </span>
              <span className={`text-[11px] ${i === 1 ? 'font-semibold' : 'text-hint'}`}>{title}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 text-[16px] font-semibold">Выберите подарки</div>
        <div className="text-[13px] text-hint">Проголосовали 2 из 3 · до 23 декабря</div>
      </div>
    </div>
  );
}

function MainButtonArt() {
  return (
    <div className="relative pt-2">
      <div className="space-y-2 rounded-[18px] bg-card p-4 pb-3 shadow-sm">
        <div className="h-3 w-2/3 rounded-full bg-fill" />
        <div className="h-3 w-1/2 rounded-full bg-fill" />
        <div className="h-3 w-3/4 rounded-full bg-fill" />
        <div className="pt-12">
          <MockButton>🛍 Я куплю</MockButton>
        </div>
      </div>
      <Note className="top-[58px] right-3" dir="down-left">
        {'следующий шаг —\nвсегда здесь'}
      </Note>
      <div className="mt-3 flex flex-wrap justify-center gap-1.5 text-[12px]">
        {['Выбрать подарки', '💸 Я перевёл(а)', '✅ Куплено'].map((t) => (
          <span key={t} className="rounded-full bg-accent/12 px-2.5 py-1 font-semibold text-accent">
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

function TodoArt() {
  const rows = [
    ['💸', 'Перевести 523 530 ₫', 'Алиса · покупает Катя', 'АС', '#f06a6a'],
    ['🗳', 'Проголосуйте за подарки', 'Миша · до 23 декабря', 'МК', '#f5a442'],
    ['⭐', 'Решите, кто покупает', 'Оля · вы отвечаете за сбор', 'ОБ', '#7b7cf0'],
  ];
  return (
    <div className="relative pb-14">
      <div className="mb-1.5 px-1 text-[12px] font-semibold tracking-wide text-section uppercase">Что от вас нужно</div>
      <div className="overflow-hidden rounded-[16px] bg-card shadow-sm">
        {rows.map(([icon, title, sub, letters, color], i) => (
          <div key={title} className={`flex items-center gap-3 px-3 py-2 ${i ? 'border-t border-separator' : ''}`}>
            <span className="relative">
              <MockAvatar letters={letters} color={color} />
              <span className="absolute -right-1.5 -bottom-1 text-[15px]">{icon}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">{title}</span>
              <span className="block truncate text-[12px] text-hint">{sub}</span>
            </span>
            <span className="text-hint">›</span>
          </div>
        ))}
      </div>
      <Note className="bottom-0 left-8" dir="up-right" arrowFirst={false}>
        {'нажмите — откроется\nнужный сбор'}
      </Note>
    </div>
  );
}

function DeadlinesArt() {
  const dates = [
    ['⏳', 'Сбор', 'до 20 дек'],
    ['🗳', 'Голоса', 'до 23 дек'],
    ['🛍', 'Купить', 'до 28 дек'],
  ];
  return (
    <div className="relative pb-16">
      <div className="flex items-center justify-between gap-1">
        {dates.map(([icon, title, date], i) => (
          <div key={title} className="flex flex-1 items-center gap-1">
            <div className="flex-1 rounded-[14px] bg-card px-2 py-2 text-center shadow-sm">
              <div className="text-[18px]">{icon}</div>
              <div className="text-[13px] font-semibold">{title}</div>
              <div className="text-[11px] text-hint">{date}</div>
            </div>
            {i < 2 && <span className="text-[18px] text-hint">→</span>}
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3 rounded-[16px] bg-card px-3 py-2.5 shadow-sm">
        <MockAvatar letters="МК" color="#f5a442" />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium">Миша Котов</span>
          <span className="block text-[12px] font-semibold text-gold">⭐ отвечает за сбор</span>
        </span>
      </div>
      <Note className="right-1 bottom-0" dir="up-left" arrowFirst>
        {'бот подскажет ему,\nкогда решать, кто купит'}
      </Note>
    </div>
  );
}

function BotButtonArt() {
  return (
    <div className="relative pb-12">
      <div className="rounded-[18px] bg-[#d7e7c4] p-3 dark:bg-[#1f2a1c]">
        <div className="flex items-end gap-2">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-8 w-8 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="rounded-[14px] rounded-bl-[4px] bg-white px-3 py-2 text-[13px] leading-snug text-[#1c1c1e] shadow-sm">
              🗳 Завтра закрывается голосование (кому: Алиса, «Друзья») — выберите подарки
            </div>
            <div className="mt-1 rounded-[10px] bg-white/70 py-2 text-center text-[13px] font-semibold text-[#2481cc] shadow-sm">
              Открыть
            </div>
          </div>
        </div>
      </div>
      <Note className="right-6 bottom-0" dir="up-left" arrowFirst>
        {'сразу на нужный экран'}
      </Note>
    </div>
  );
}

function MoneyArt() {
  return (
    <div className="relative pt-10">
      <div className="rounded-[18px] bg-card p-3.5 shadow-sm">
        <div className="flex items-baseline justify-between">
          <span className="text-[14px]">Ваша часть</span>
          <b className="tabular text-[19px]">523 530 ₫</b>
        </div>
        <div className="mt-2">
          <MockButton>💸 Я перевёл(а) свою часть</MockButton>
        </div>
      </div>
      <Note className="top-0 right-2" dir="down-left">
        видите только вы
      </Note>
      <div className="mt-3 grid grid-cols-3 gap-1.5 text-center text-[11px] leading-tight">
        {[
          ['💌', 'Подарить деньгами'],
          ['🎁', 'Попросить подарки подешевле'],
          ['💌', 'Сказать спасибо'],
        ].map(([icon, title]) => (
          <div key={title} className="rounded-[12px] bg-card px-1.5 py-2 shadow-sm">
            <div className="text-[18px]">{icon}</div>
            <div className="mt-0.5 font-medium">{title}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

const SLIDES: { key: string; title: string; text: string; art: () => ReactNode }[] = [
  {
    key: 'stages',
    title: 'Этапы сбора',
    text: 'Наверху экрана друга видно, где сейчас сбор: сбор → выбор → покупка → подарено. У каждого шага свой срок.',
    art: StagesArt,
  },
  {
    key: 'button',
    title: 'Одна главная кнопка',
    text: 'Кнопка внизу всегда ведёт к следующему шагу: выбрать подарки, взять покупку, отметить перевод или «Куплено».',
    art: MainButtonArt,
  },
  {
    key: 'todo',
    title: 'Что от вас нужно',
    text: 'На вкладке «Участники» — все ваши дела по сборам сразу. Не нужно заходить к каждому другу.',
    art: TodoArt,
  },
  {
    key: 'deadlines',
    title: 'Сроки и ответственный',
    text: 'Голосование закрывается само. Если голосов нет — покупаем то, на что хватает. За сбор отвечает тот, кто скинулся первым, — роль можно передать.',
    art: DeadlinesArt,
  },
  {
    key: 'bot',
    title: 'Кнопка «Открыть» у бота',
    text: 'Бот пишет в нужный момент, и под каждым сообщением — кнопка прямо к сбору. Включите напоминания на главном экране.',
    art: BotButtonArt,
  },
  {
    key: 'money',
    title: 'Деньги — по-честному',
    text: 'Взнос — это обещание: переводите свою часть, когда решили, что покупать. Не набрали — подарите деньгами или попросите подарки подешевле. А после праздника скажите спасибо.',
    art: MoneyArt,
  },
];

// --- экран -------------------------------------------------------------------

export function WhatsNew({ open, onClose, onTour }: { open: boolean; onClose: () => void; onTour: () => void }) {
  return <AnimatePresence>{open && <WhatsNewScreen onClose={onClose} onTour={onTour} />}</AnimatePresence>;
}

function WhatsNewScreen({ onClose, onTour }: { onClose: () => void; onTour: () => void }) {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const last = index === SLIDES.length - 1;
  const slide = SLIDES[index];

  const go = (next: number) => {
    if (next < 0 || next >= SLIDES.length) return;
    hapticSelection();
    setDirection(next > index ? 1 : -1);
    setIndex(next);
  };

  useMainButton(Layer.sheet, {
    text: last ? 'Показать на экране' : 'Дальше',
    onClick: () => (last ? onTour() : go(index + 1)),
    shine: last,
  });
  useBackButton(Layer.sheet, index > 0 ? () => go(index - 1) : onClose);

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}
      className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-bg pt-[var(--inset-top)] pb-[calc(var(--inset-bottom)+16px)]"
      data-whats-new
    >
      <div className="mx-auto w-full max-w-xl px-4 pt-3">
        <div className="hero relative overflow-hidden rounded-[22px] px-5 py-4 text-white">
          <button
            onClick={onClose}
            aria-label="Закрыть"
            data-whats-new-close
            className="absolute top-3 right-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/15"
          >
            <X size={18} />
          </button>
          <div className="flex items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-14 w-14 rounded-[16px] shadow-lg" />
            <div>
              <div className="text-[12px] font-semibold tracking-[0.12em] text-white/70 uppercase">Обновление</div>
              <div className="text-[24px] leading-tight font-bold">Что нового</div>
              <div className="text-[13px] text-white/80">Теперь понятно, что делать, чтобы подарок купили</div>
            </div>
          </div>
          <div className="mt-3 flex gap-1.5">
            {SLIDES.map((s, i) => (
              <button
                key={s.key}
                onClick={() => go(i)}
                aria-label={s.title}
                className={`h-1.5 flex-1 rounded-full transition ${i <= index ? 'bg-white' : 'bg-white/30'}`}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="relative mx-auto w-full max-w-xl shrink-0 grow overflow-x-clip px-4">
        <AnimatePresence mode="wait" custom={direction} initial={false}>
          <motion.div
            key={slide.key}
            custom={direction}
            initial={{ opacity: 0, x: direction * 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: direction * -40 }}
            transition={{ duration: 0.22 }}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.25}
            onDragEnd={(_, info) => {
              if (info.offset.x < -60) go(index + 1);
              else if (info.offset.x > 60) go(index - 1);
            }}
            className="pt-5"
            data-slide={slide.key}
          >
            <div className="mx-auto w-full max-w-[360px]">{slide.art()}</div>
            <h2 className="mt-6 text-center text-[22px] leading-tight font-bold">{slide.title}</h2>
            <p className="mx-auto mt-2 max-w-[360px] text-center text-[15px] leading-snug text-hint">{slide.text}</p>
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="mx-auto mt-4 flex w-full max-w-xl justify-center gap-6 px-4 text-[15px]">
        {index > 0 && (
          <button onClick={() => go(index - 1)} className="text-hint">
            Назад
          </button>
        )}
        {last ? (
          <button onClick={onClose} className="font-semibold text-link" data-whats-new-done>
            Понятно
          </button>
        ) : (
          <button onClick={onClose} className="text-hint" data-whats-new-skip>
            Пропустить
          </button>
        )}
      </div>
    </motion.div>
  );
}
