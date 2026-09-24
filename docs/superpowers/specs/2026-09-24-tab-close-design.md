# Giai đoạn 2 — Phân biệt 2 luồng remove tab (close-clean vs close-restorable) — Design Spec

**Ngày:** 2026-09-24
**Tác giả:** agent (design chốt cùng user qua brainstorming)

## Bối cảnh

Hiện tại khi tab đóng trên trình duyệt, merge chỉ upsert khong bao giờ xóa tab cũ → tab
đó "sống mãi" trong session như ghost row. User chốt nguyên tắc: **mặc định close-clean**
(tab tự bị xóa khỏi session khi đóng trên browser); **giữ-restorable là chủ động, từ
manager** (tab đóng để tiết kiệm RAM nhưng còn lưu trong session để restore sau).

Đã điều tra: restore `mode:'missing'` đã mở lại đúng tab đã đóng; UI đã có dot "đã đóng"
+ nút Restore per-tab/per-group. Thiếu đúng 1 mắt xích: hành động chủ động "đóng nhưng giữ"
+ cơ chế tự dọn ghost.

## Quyết định (đã approve)

| Quyết định | Chọn | Lý do |
|---|---|---|
| Lưu trạng thái restorable | **Chỉ client-side**, không đụng backend/schema | Restore vốn đã URL-based; no migration, thay đổi tối thiểu |
| Cơ chế close-clean | **Tự dọn khi capture/refresh** — tab trong session không mở lại VÀ không keep → tự TAB_DELETE | Đúng "mặc định xóa", không cần nút remove thủ công |
| Grace chống churn | **Cố định 120s** — chỉ xóa tab đã đóng liên tục ≥ 120s | Reload / mở lại nhanh không mất group placement |
| Thao tác restorable | **Keep toggle** + nút **"Đóng & giữ"** per tab | Chủ động rõ ràng từ manager |
| Keep persist | **Persist tới khi user tự tắt toggle** | Sau "Đóng & giữ" → restore → close vẫn restorable; UI hiện toggle nên không bất ngờ |
| Nút Remove tab cũ | **Giữ nguyên** làm escape hatch | Close-clean không cần nút remove mới — không có nghĩa bỏ nút cũ |
| Kiểm tra "đang mở" | **openUrls toàn bộ windows** | Tránh xóa nhầm tab đang mở ở cửa sổ khác khi capture window hiện tại |

## Luồng

### Luồng A — close-clean (mặc định)
1. User tắt tab trên trình duyệt.
2. Lần sync/capture sau, background tính: tab trong session có URL **không** trong `openUrls`
   toàn cửa sổ, **không** trong keep set, và đã đóng liên tục ≥ 120s (tính từ `closedSince`).
3. → `client.deleteTab` cho từng tab đó → `sessionTouchedAt` → manager refetch, row biến mất.

### Luồng B — close-restorable (chủ động từ manager)
1. User mở manager, bấm **Keep toggle** (giữ luôn) HOẶC **"Đóng & giữ"** (đóng browser tab +
   đánh dấu keep) trên 1 tab.
2. Bấm "Đóng & giữ": `chrome.tabs.remove` các tab đang mở đúng URL đó + keep=true →
   `sessionTouchedAt` → UI refresh, tab hiện dot "đã đóng" (open=false).
3. Tab giờ thuộc keep set → cleanup luôn bỏ qua.
4. Restore (có sẵn): nút Restore tab / Restore group `mode:'missing'` → mở lại tab → dot live.
5. Keep vẫn bật từ thời điểm đó (UI hiển thị) — user muốn về close-clean mặc định thì tắt toggle.

## Component

### 1. `extension/src/shared/protocol.ts` — 2 msg mới

```ts
| { type: 'TAB_KEEP'; url: string; keep: boolean }   // bật/tắt keep set
| { type: 'TAB_CLOSE_KEEP'; url: string }            // chrome.tabs.remove(url) + keep=true
```

`StatePayload` thêm `keepUrls: string[]` (sắp xếp ổn định để UI render toggle).

### 2. `extension/src/shared/storage.ts` — 2 key + helpers + default

```ts
// storage.local.get('keepTabUrls')  → string[]
// storage.local.get('closedSince')  → Record<string, number>  (url → first-closed-ts)
```

Key `keepTabUrls`/`closedSince` luôn được normalize khi đọc (coi null → default, filter dup/sort).

### 3. `extension/src/shared/engine/cleanup.ts` (mới) — pure function

```ts
export interface CleanupInput {
  existing: Pick<BackendTab, 'id' | 'url'>[];
  openUrls: string[];
  keepUrls: string[];
  closedSince: Record<string, number>;
  now: number;
  graceMs?: number; // default 120_000
}
export interface CleanupResult {
  toDelete: string[];                 // các tab id cần TAB_DELETE
  closedSinceNext: Record<string, number>;  // state mới lưu lại
}
export const GRACE_MS = 120_000;
export function planCleanup(input: CleanupInput): CleanupResult;
```

Quy tắc (cho từng tab đã lưu trong session):
- URL **đang mở** → `toDelete: no`, `closedSinceNext[url]` **không có** (reset).
- URL **closed + keep** → giữ, không ghi `closedSince` (không cần track).
- URL **closed + không keep**, chưa có `closedSince[url]` → ghi `closedSinceNext[url] = now`, chưa xóa.
- URL **closed + không keep**, đã có `closedSince[url]` và `now - closedSince[url] >= graceMs` → `toDelete` push id, `closedSinceNext` không còn entry.
- URL **closed + không keep**, đã có `closedSince[url]` nhưng `now - closedSince[url] < graceMs` → giữ, giữ nguyên timestamp cũ.

Note: `closedSince` key theo URL (không theo tab id) vì merge/restore vốn URL-based; tab id
thay đổi giữa các lần merge không ảnh hưởng.

### 4. `extension/src/background/handlers.ts`

- **case TAB_KEEP**: đọc list → thêm/bớt `url` → `setKeepTabUrls` → trả `{ok:true}`.
  (Không set `sessionTouchedAt` — keepUrls đổi chỉ cần GET_STATE refresh, storage.onChanged lo.)
- **case TAB_CLOSE_KEEP**:
  1. `const keep = await getKeepTabUrls(); if (!keep.includes(url)) push; await setKeepTabUrls(keep)`
  2. `chrome.tabs.query({})` → lọc tab `t.url === url && t.id != null` → `chrome.tabs.remove(ids)`
  3. `chrome.storage.local.set({ sessionTouchedAt: Date.now() })`
  4. trả `{ ok: true, data: { closed: ids.length } }`
- **case CAPTURE_NOW**: sau khi `syncMerge` thành công (sau `setBindings` dirty=false, cùng `try`),
  gọi cleanup:
  ```ts
  const open = await chrome.tabs.query({});
  const openUrls = [...new Set(open.map(t => t.url ?? '').filter(u => /^https?:\/\//.test(u)))];
  const keepUrls = await getKeepTabUrls();
  const closedSince = await getClosedSince();
  const { toDelete, closedSinceNext } = planCleanup({
    existing: session.groups.flatMap(g => g.tabs.map(t => ({ id: t.id, url: t.url }))),
    openUrls, keepUrls, closedSince, now: Date.now(),
  });
  await setClosedSince(closedSinceNext);
  if (toDelete.length) { for (const id of toDelete) await client.deleteTab(token, id);
    await chrome.storage.local.set({ sessionTouchedAt: Date.now() }); }
  ```
  (Dùng session vừa GET ở đầu case — không cần GET lại. Lỗi từng `deleteTab` catch không làm fail sync.)
- **case GET_SESSION**: sau khi `client.getSession`, chạy cùng cleanup block trên → tab đã quá
  grace bị xóa ngay khi user mở/refresh manager. (Vòng loop: xóa → sessionTouchedAt → refetch →
  cleanup không còn gì xóa → dừng.)
- **SYNC_FLUSH**: xác minh khi viết plan; nếu cùng path upsert session thì thêm cleanup tương tự
  (hoặc bỏ qua nếu test chứng minh không thiếu — ghi rõ quyết định trong plan).
- **GET_STATE**: thêm `keepUrls: await getKeepTabUrls()` vào `StatePayload`.

### 5. `extension/src/manager/TabRow.tsx`

- Props thêm: **chỉ `keep: boolean`** (trạng thái hiển thị, thread từ `keepUrls`). TabRow **tự
  `send(TAB_KEEP)`** khi bấm toggle — giống `send(TAB_DELETE)` ở nút Remove hiện có, không thêm
  callback prop.
- Nút **Keep toggle** (icon 📌 / pin): `aria-pressed={keep}`; click → `send({type:'TAB_KEEP', url: tab.url, keep: !keep})`.
- Nút **"Đóng & giữ"** (chỉ khi `open === true`): click → `send({type:'TAB_CLOSE_KEEP', url: tab.url})`.
- Giữ nút Restore (khi `!open`, có sẵn) và nút Remove tab (có sẵn).
- Class: `keep` → `.tab-row.keep` cho style active.

### 6. Threading keepUrls (UI)

`App` (GET_STATE có keepUrls) → `SessionDetail` → `GroupRow` → `TabRow`, theo đúng cách `openUrls`
đang thread. Search bar hiển thị tab theo `session` — không cần keepUrls.

### 7. `extension/src/styles.css`

- `.tab-row.keep` — làm nổi toggle đang bật (màu accent).
- Nút "Đóng & giữ" icon-style dùng chung `.icon-btn`.

## Contract

### Extension protocol (không đổi backend)
| Msg | Payload | Response | Tác dụng |
|---|---|---|---|
| `TAB_KEEP` | `{url, keep}` | `{ok:true}` | Bật/tắt keep set trong storage.local |
| `TAB_CLOSE_KEEP` | `{url}` | `{ok:true, data:{closed:number}}` | Keep URL + đóng mọi tab browser trùng URL |

`StatePayload.keepUrls: string[]` — bổ sung field, các field khác bất biến.

### Backend / ai-service
**Không có thay đổi contract.**

## Testing

### Unit — `extension/src/shared/engine/cleanup.test.ts`
- Tab đang mở → không xóa, reset `closedSince`.
- Tab đóng + keep → giữ, không ghi `closedSince`.
- Tab đóng + không keep + mới đóng (< 120s) → giữ, ghi `closedSince[url]=now`.
- Tab đóng + không keep + đã quá 120s → `toDelete` có id, xóa khỏi `closedSinceNext`.
- Tab đóng + không keep + cũ nhưng chưa quá grace lần này → giữ, giữ nguyên timestamp.
- Grace tùy chỉnh (test với `graceMs: 0` → xóa ngay) — kiểm tra tham số.
- `closedSince` theo URL: cùng URL nhiều tab → chỉ 1 entry.

### Handlers — `extension/src/background/handlers.test.ts`
- TAB_KEEP: thêm/bớt url trong storage (set/get gọi đúng).
- TAB_CLOSE_KEEP: thêm keep + gọi `chrome.tabs.remove` đúng ids + `sessionTouchedAt` set.
  (mock `chrome.tabs.query` trả tab http + trùng url.)
- CAPTURE_NOW: sau syncMerge gọi `client.deleteTab` cho tab quá grace, set `sessionTouchedAt`.
- GET_SESSION: tab quá grace bị xóa + `sessionTouchedAt`.
- GET_STATE: `keepUrls` nằm trong payload.

### Component — `extension/src/manager/TabRow.test.tsx`
- Toggle render theo prop `keep`; bấm gửi `TAB_KEEP {keep: !keep}`.
- Nút "Đóng & giữ" chỉ hiện khi `open`; bấm gửi `TAB_CLOSE_KEEP {url}`.
- open=false → có Restore; open=true → có "Đóng & giữ" + không Restore (giữ hành vi cũ).

### E2E — `playwright` (chống backend local)
- Sync window có tab → tắt tab → capture lại → tab biến mất khỏi session UI (grace: dùng
  thời gian thật ≥120s không tiện trong test → test qua 2 lần capture với grace nhỏ; nếu khó,
  ghi chú trong plan để bỏ bước này nếu E2E env không cho, vẫn đạt test unit + integration).
- (Quyết định cuối khi viết plan — không làm kẹt vì grace 120s.)

### Báo xong khi
`npx jest` (toàn bộ extension) + `npx playwright test` + `npm run build` + tsc — đủ 4 lệnh, đọc output.

## Docs

- `docs/decisions.md`: thêm mục Giai đoạn 2 (2 luồng remove, grace 120s, client-side, keep persist).
- `AGENTS.md` root: dọn mục "Đang nợ" — đánh dấu Giai đoạn 2 xong, chỉ còn "đề lại AI split model";
  thêm 1 dòng H1 token task.