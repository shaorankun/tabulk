import type { BackendSession } from '../shared/types';
import { GroupRow } from './GroupRow';

export function SessionDetail({
  session,
  openUrls,
}: {
  session: BackendSession;
  openUrls: string[];
}) {
  return (
    <section className="session-detail">
      <h1>{session.name}</h1>
      {session.groups.map((g) => (
        <GroupRow
          key={g.id}
          group={g}
          sessionId={session.id}
          groups={session.groups}
          openUrls={openUrls}
        />
      ))}
    </section>
  );
}