import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useI18n } from '../shared/i18n/I18nProvider';
import { Modal } from './Modal';
import { filterCommands, type Command } from './commands';

export interface CommandPaletteProps {
  commands: Command[];
  onClose: () => void;
  /** The owner closes the palette and then runs the command, so the modal unmounts first. */
  onRun: (command: Command) => void;
}

export function CommandPalette({ commands, onClose, onRun }: CommandPaletteProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => filterCommands(commands, query), [commands, query]);

  // The Modal focuses its own panel on mount, and its passive effect runs before this component's
  // (Modal is our child), so `autoFocus` alone loses the race. Claim the input here, after.
  useEffect(() => inputRef.current?.focus(), []);

  // Narrowing the list can leave the highlight past its end, and Enter would then run a row
  // that is no longer rendered.
  useEffect(() => setActive(0), [query]);

  const move = (delta: number) => {
    if (results.length === 0) return;
    setActive((index) => (index + delta + results.length) % results.length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = results[active];
      if (chosen) onRun(chosen);
    }
  };

  return (
    <Modal title={t('palette.title')} onClose={onClose}>
      <input
        ref={inputRef}
        className="palette-input"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={results.length > 0 ? `${listId}-${active}` : undefined}
        placeholder={t('palette.placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {results.length === 0 ? (
        <p className="palette-empty">{t('palette.empty')}</p>
      ) : (
        <ul className="palette-list" role="listbox" id={listId}>
          {results.map((command, index) => (
            <li
              key={command.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? 'palette-item is-active' : 'palette-item'}
              // mousedown + preventDefault, not click: the input must not blur before the
              // command runs, or the row never receives the focus it just moved.
              onMouseDown={(e) => {
                e.preventDefault();
                onRun(command);
              }}
            >
              <span className="palette-label">{command.label}</span>
              {command.hint ? <span className="palette-hint">{command.hint}</span> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="palette-foot">{t('palette.hint')}</p>
    </Modal>
  );
}
