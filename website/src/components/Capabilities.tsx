import type { MessageKey } from '../i18n/messages';
import { Reveal } from './Reveal';

const ITEMS: { index: string; title: MessageKey; body: MessageKey }[] = [
  { index: '01', title: 'cap.01.title', body: 'cap.01.body' },
  { index: '02', title: 'cap.02.title', body: 'cap.02.body' },
  { index: '03', title: 'cap.03.title', body: 'cap.03.body' },
  { index: '04', title: 'cap.04.title', body: 'cap.04.body' },
  { index: '05', title: 'cap.05.title', body: 'cap.05.body' },
  { index: '06', title: 'cap.06.title', body: 'cap.06.body' },
];

export function Capabilities({ t }: { t: (key: MessageKey) => string }) {
  return (
    <section className="section">
      <div className="section-label">
        <span>{t('cap.sectionLabel')}</span>
        <span className="mono-hint">01 — 06</span>
      </div>
      <div className="section-inner" style={{ paddingBottom: 20 }}>
        <Reveal>
          <h2 className="section-heading">{t('cap.heading')}</h2>
        </Reveal>
      </div>
      <div className="cap-grid">
        {ITEMS.map((item, idx) => (
          <Reveal key={item.index} as="article" className="cap-cell" delayMs={idx * 65}>
            <span className="cap-index">[{item.index}]</span>
            <h3 className="cap-title">{t(item.title)}</h3>
            <p className="cap-body">{t(item.body)}</p>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
