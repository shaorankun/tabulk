import type { BackendSession } from '../shared/types';
import { GroupRow } from './GroupRow';
import { SearchBar } from './SearchBar';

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
      <SearchBar sessionId={session.id} />
      {session.groups.map((g) => (
        <GroupRow key={g.id} group={g} sessionId={session.id} openUrls={openUrls} />
      ))}
    </section>
  );
}