# AI Auto-Split Group — Design Spec

**Ngày:** 2026-09-23
**Tác giả:** agent (design chốt cùng user qua brainstorming)

## Bối cảnh

Feature bị defer ở v1 ("AI group suggestion — clustering đang YAGNI"). User test thực tế
thấy group dần phình to, muốn bấm 1 nút tách group thành 2 nhóm theo chủ đề tự động.

## Quyết định (đã approve)

| Quyết định | Chọn | Lý do |
|---|---|---|
| Thuật toán | Embedding clustering (k-means trên vector 384-dim lưu sẵn trong pgvector) | Đúng nghĩa "AI", dùng lại embedding đã có |
| Kết quả | Tự thực thi luôn (tạo group + move tab + trả session, UI refresh) | Một chạm xong |
| Số cụm | K=2 cố định | Đơn giản, dễ hiểu; user bấm lại nếu muốn tách tiếp |
| Tên group mới | Selective keyword từ title (token đặc trưng của cụm), fallback domain → "Tách N" | Rẻ, giải thích được, test được |

## Luồng

1. UI: GroupRow action "Tự tách" → `GROUP_SPLIT {sessionId, groupId}`
2. Backend `POST /groups/:id/split`:
   - Verify ownership (group.session.userId === user.id), 404/403.
   - Đọc các tab của group **có embedding IS NOT NULL** (raw SQL — Prisma không đọc được field Unsupported).
   - Nếu số tab có vector < 2 → `ConflictException` 409 "chưa đủ tab để tách".
   - Gọi ai-service `POST /cluster {vectors, titles}` (HttpService, `AI_SERVICE_URL`).
   - Nhận `{labels, names}`. Tạo 1 group mới trong cùng session, tên `names[1]` (hoặc fallback "Tách N").
   - Move các tab có label = 1 sang group mới (raw SQL update `groupId`), giữ label 0 ở group cũ.
   - Trả về session (để UI refresh).
3. ai-service `POST /cluster`:
   - k-means tự viết bằng **numpy** (K mặc định 2), không thêm sklearn.
   - Sinh tên từng cụm bằng selective keyword.

## Contract

### ai-service `POST /cluster`
Request:
```json
{ "vectors": [[0.1, 0.2, ...], ...], "titles": ["Prisma schema", "NestJS guard", ...], "k": 2 }
```
- `vectors`: mảng vector 384-dim, length ≥ 2.
- `titles`: cùng thứ tự, dùng cho naming.
- `k`: optional, mặc định 2.
Response:
```json
{ "labels": [0, 1, ...], "names": ["schema", "api"] }
```
- `labels[i]` = cụm của vector i (int).
- `names[c]` = tên đề xuất cụm c, có thể rỗng nếu không extract được.
- Validation: vectors < 2 → 400; vector dimension không đồng nhất → 400; titles length ≠ vectors length → 400.

### Backend `POST /groups/:id/split`
- 403 không phải owner, 404 group không tồn tại, 409 < 2 tab có embedding.
- 201 → trả `BackendSession` đầy đủ sau split.

### Extension `GROUP_SPLIT`
`{ type: 'GROUP_SPLIT'; sessionId: string; groupId: string }` → `{ ok: true, data: BackendSession }`.

## Naming — selective keyword

Cho mỗi cụm:
1. Tách token từ title (lowercase, bỏ stopword/punctuation, len ≥ 3).
2. Đếm tần suất token trong **cụm này (freq_in)** và **cụm kia (freq_out)**.
3. Score = `freq_in / (1 + freq_out)` — token đặc trưng cho cụm.
4. Chọn token score cao nhất có độ dài hợp lý; giữ nguyên dạng xuất hiện (capitalize).
5. Fallback: domain phổ biến nhất trong cụm (lấy từ hostname từ title? — titles không có URL → backend gửi kèm titles, fallback "Tách N").

> Lưu ý: fallback domain cần URL. Quyết định: backend gửi thêm `urls` nếu cần. Ponytail — titles thường đủ; fallback chỉ "Tách N". Không thêm urls vào contract trừ khi cần.

## Testing (TDD mỗi task)

- ai-service: pytest — k-means tách 2 cụm nhân tạo rõ; < 2 vectors → 400; dim không đều → 400; naming chọn đúng token đặc trưng; names rỗng khi title toàn số.
- backend: unit test `split` (mock HttpService trả labels, assert group mới + tab move + trả session); 409 khi < 2 tab vector; 403/404. E2E: 1 case group 1 tab → 409.
- extension: handlers.test (mock splitGroup → ok/data session); GroupRow RTL (click "Tự tách" → confirm → GROUP_SPLIT gửi 2-arg; confirm false → không gửi).

## Defer (YAGNI)

- Preview trước khi split, chọn K, tách theo instance tùy chọn, undo split.

---

## File map

### ai-service
- Create `services/clustering.py` — `kmeans(vectors, k) -> labels`, `suggest_names(labels, titles, k) -> list[str]`.
- Create `routers/cluster.py` — `POST /cluster`, DI `get_clustering_service`.
- Modify `main.py` — include cluster router.
- Create `tests/test_clustering.py` — unit thuần (không cần DI).
- Create `tests/test_cluster_api.py` — TestClient, override DI.

### backend
- Modify `src/groups/groups.service.ts` — thêm `split(groupId, userId)`.
- Modify `src/groups/groups.controller.ts` — thêm `POST groups/:id/split`.
- Modify `src/groups/groups.module.ts` — import `HttpModule` (gọi ai-service), ConfigModule đã global.
- Create `src/groups/groups.service.spec.ts` — unit test split (mock PrismaService + HttpService).
- Modify `test/groups.e2e-spec.ts` (nếu có) hoặc tạo `test/split.e2e-spec.ts`.
- Create DTO `src/groups/dto/split.dto.ts` nếu cần (không — không có body).

### extension
- Modify `src/shared/protocol.ts` — thêm variant `GROUP_SPLIT`.
- Modify `src/shared/apiClient.ts` — `splitGroup(token, sessionId, groupId)`.
- Modify `src/background/handlers.ts` — case `GROUP_SPLIT`.
- Modify `src/background/handlers.test.ts` — test case + mock splitGroup.
- Modify `src/manager/GroupRow.tsx` — action "Tự tách" (icon sparkle), confirm, send, refresh.
- Modify `src/manager/GroupRow.test.tsx` — 2 test mới.