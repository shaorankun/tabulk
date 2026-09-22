import { useState } from 'react';
import type { BackendTab } from '../shared/types';
import { send } from './service';

export function TabRow({ tab, open }: { tab: BackendTab; open: boolean }) {
  const [failed, setFailed] = useState(false);

  return (
    <li className="tab-row">
      {tab.favIconUrl && !failed ? (
        <img
          className="favicon"
          src={tab.favIconUrl}
          alt="favicon"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="favicon fallback" aria-hidden="true">
          {tab.title.charAt(0)}
        </span>
      )}
      <span className="tab-title" title={tab.url}>
        {tab.title}
      </span>
      <span
        className={`status-glyph ${open ? 'open' : 'closed'}`}
        aria-label={open ? 'đang mở' : 'đã đóng, đã lưu'}
      >
        {open ? '●' : '○'}
      </span>
      <button type="button" aria-label="Xóa tab" onClick={() => void send({ type: 'TAB_DELETE', id: tab.id })}>
        Xóa
      </button>
    </li>
  );
}