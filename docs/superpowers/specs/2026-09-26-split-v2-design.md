# AI Auto-Split v2 — Design Spec

**Ngày:** 2026-09-26
**Base:** 2026-09-23-split-design.md (Task F đã ship) — plan này **nâng cấp model clustering**

## Bối cảnh

Task F (2026-09-23) đã ship split cơ bản: `POST /groups/:id/split` → backend gọi
ai-service `POST /cluster {vectors, titles, k=2}` → `{labels, names}` → tạo **1** group
mới từ label 1, phần còn lại label 0. Sau khi có embedding real của hơn 74k tab, đánh giá
lại thấy model yếu ở 3 chỗ (user chốt đây là mục tiêu):

1. **K cố định = 2** — group phình to (có session 72k tab) có thể chứa 3-5 chủ đề tách bạch,
   nhưng chỉ tách được 2.
2. **k-means pure Python** (`max_iter=10`, init farthest-first) — chậm/không đảm bảo converge
   với hàng trăm vector 384-dim; không có cơ chế "không tách được".
3. **Naming chỉ bắt token Latin** — regex `[a-z]+` + STOPWORDS English → title tiếng Việt có
   dấu / số ra chuỗi rỗng → tên cụm mặc định "Tách N" vô nghĩa.

## Quyết định (đã approve với user)

| Quyết định | Chọn | Lý do |
|---|---|---|
| Thuật toán | **scikit-learn** `KMeans` (k-means++, n_init=10, random_state=0) | Chuẩn ngành, nhanh, converge đảm bảo; sklearn đã có sẵn trong image (transitive qua sentence-transformers) |
| Số cụm | **K tự động** scan `2..8` qua `silhouette_score`, chọn k có silh cao nhất **và ≥ 0.2** | Group lớn tách triệt để theo chủ đề thật; silh < 0.2 (weak structure) → **không tách** |
| Hành vi split | **Tách K-1 group mới** — label 0 ở lại group cũ, mỗi label 1..K-1 thành 1 group riêng | Đúng nghĩa "tự phân loại theo chủ đề" |
| Ngưỡng chất lượng | `silhouette_score` cố định **0.2** (standard "weak structure") | Biết giá trị, test được, fail-safe rõ |
| Naming | **Unicode regex** `[\w\u00E0-\u1EF9]+` giữ token có dấu tiếng Việt + bổ sung STOPWORDS tiếng Việt | Title tiếng Việt không còn ra chuỗi rỗng |
| k param | **Không gửi k** — ai-service tự chọn 2..8 (k giữ optional trong schema, bỏ default) | Đúng nghĩa auto |
| Backend gửi gì | Không gửi `k` trong body /cluster | Đơn giản, đúng auto |
| Response | ai-service giữ `{labels, names}`; backend response thêm **`groupsCreated: number`** | Extension toast "Đã tách → N nhóm (AI)" chính xác |
| Extension toast | Confirm text "thành nhiều nhóm theo chủ đề"; toast `Đã tách → N nhóm (mode)` | User thấy ngay kết quả thật |

## Luồng mới

1. UI GroupRow "Tự tách" → `GROUP_SPLIT {sessionId, groupId}` (giữ nguyên protocol).
2. Backend `POST /groups/:id/split`:
   - Verify ownership 404/403 (giữ nguyên).
   - Đọc tab có `embedding IS NOT NULL` (raw SQL) — nếu < 2 → `ConflictException` 409 (giữ nguyên).
   - Gọi ai-service `POST /cluster {vectors, titles}` — **không gửi k**.
   - Nhận `{labels, names}`:
     - kiểm tra `labels` là array cùng độ dài; `names` array độ dài bằng số label phân biệt.
     - label `0` → ở lại group cũ.
     - với mỗi label `j>0`: tạo 1 group mới tên `names[j] || 'Tách N'` trong cùng session;
       move mọi tab có label === j vào.
   - **Không label >0 nào** (no-split / lỗi ai) → fallback keyword cục bộ (giữ nguyên), mode=`keyword`.
   - Có ≥1 group mới → mode=`ai`, `groupsCreated` = số group mới tạo.
   - Trả `{ session, mode, groupsCreated }`.
3. ai-service `POST /cluster`:
   - `_validate` giữ nguyên (≥2 vector/title, dim đều).
   - `allocate_k(vectors, k_max=8)`: scan `k=2..min(k_max, n//2)`. Với `n` phần tử, sklearn
     silhouette chỉ hợp lệ khi mỗi cụm ≥ 2 phần tử, nên giới hạn cứng `k ≤ n//2`
     (vd n=4 → tối đa k=2, mỗi cụm 2 phần tử), đồng thời `k_max = min(8, n//2)`.
     Nếu `k_max < 2` → no-split. Mỗi k: fit KMeans, tính `silhouette_score`. Chọn k có silh
     cao nhất. Nếu `max_silh < 0.2` hoặc silhouette NaN → **no-split**: labels toàn 0, names `[""]`.
   - `suggest_names` Unicode token.
   - Response `{labels, names}` — no-split chỉ có label 0.

### Edge cases

- **n = 2 hoặc 3 tab**: `min(8, n//2) < 2` → không scan → no-split → backend fallback keyword. (Guard này cũng chặn silhouette không xác định với cụm 1 phần tử.)
- **K selected = n** (mỗi tab 1 cụm)? scan giới hạn `k ≤ n//2` ngăn trường hợp này.
- **naming không token đặc trưng** → `names[j]=""` → backend `Tách N` (giữ nguyên).
- **409**: nhóm < 2 tab có embedding — giữ nguyên.

## Contract — final

### ai-service `POST /cluster`
Request (k **không gửi**):
```json
{ "vectors": [[0.1,0.2,...], ...], "titles": ["Prisma schema", "...", ...] }
```
Response:
```json
{ "labels": [0, 0, 1, 2, ...], "names": ["schema", "react", "pho bien"] }
```
- no-split: `{"labels": [0, 0, ...], "names": [""]}`.
- `names[i]` = tên cụm label i (i = 0..K-1) — label 0 tên không quan trọng (group cũ giữ tên).

### backend `POST /groups/:id/split`
Response:
```json
{ "session": { ... }, "mode": "ai" | "keyword", "groupsCreated": 2 }
```

### extension
`SplitResult` thêm `groupsCreated: number`; toast `Đã tách → {groupsCreated} nhóm (AI|keyword)`.

## Testing (TDD mỗi task)

### ai-service pytest
- `allocate_k`: scan k đúng; chọn k silh cao nhất; < 2 max k → no-split; max_silh < 0.2 → no-split.
- `kmeans` gọi sklearn KMeans (fake KMeans để assert gọi đúng k/n_iter... cấu hình).
- `suggest_names` Unicode: title "Hướng dẫn NestJS guard" → token "hướng"/"dẫn"/"nestjs".
- STOPWORDS tiếng Việt + token dấu.
- `cluster_api`: request không k → auto; no-split trả labels toàn 0 + names `[""]`.

### backend unit + e2e
- unit `groups.service.spec.ts`:
  - mock /cluster trả `{labels:[0,0,1,1,2,2], names:['','react','vue']}` → tạo **2** group mới,
    move tab đúng, `groupsCreated:2`, mode ai.
  - /cluster trả no-split `{labels:[0,0],names:['']}` → fallback keyword, mode keyword.
  - /cluster lỗi network → fallback keyword (giữ nguyên).
  - 409 khi < 2 tab vector (giữ nguyên).
- e2e `split.e2e-spec.ts`: hermetic (seed qua prisma, mock HttpService) — 1 case: labels 3 cụm
  → 2 group mới + session trả về tổng group đúng; assert `groupsCreated`.

### extension
- `handlers.test.ts`: GROUP_SPLIT trả `{session, mode, groupsCreated}` — pass-through.
- `GroupRow.test.tsx`: confirm text mới; toast hiện `N nhóm`.

## Không làm (YAGNI — giữ nguyên từ Task F)

- Preview trước khi split, chọn K thủ công, undo split.
- Tăng Kmax > 8, chọn K qua elbow/inertia thay silhouette.
- Cải tiến model embedding (all-MiniLM-L6-v2 giữ nguyên).
- IPv6/nhiều instance tách song song.

## File map

### ai-service
- `services/clustering.py` — sklearn KMeans + `allocate_k` scan 2..8 silh + MinSilhouette 0.2 + Unicode `suggest_names` + STOPWORDS Việt.
- `routers/cluster.py` — bỏ `k` mặc định (giữ optional schema), dụng `allocate_k`.
- `requirements.txt` — thêm `scikit-learn>=1.5` (import: dùng chung image hiện có, khai tường minh ràng buộc).
- `tests/test_clustering.py` — allocate_k, sklearn call, Unicode, Việt stopwords.
- `tests/test_cluster_api.py` — request không k, no-split.
- `tests/__init__.py` cần nếu chưa (xem hiện trạng).

### backend
- `src/groups/groups.service.ts` — bỏ k, duyệt label>0 tạo group, `groupsCreated`.
- `src/groups/groups.service.spec.ts` — case K=3 + no-split.
- `test/split.e2e-spec.ts` — hermetic, assert groupsCreated.

### extension
- `src/shared/apiClient.ts` — `SplitResult` + `groupsCreated`.
- `src/manager/GroupRow.tsx` — confirm text + toast count.
- `src/background/handlers.test.ts` — pass-through groupsCreated.
- `src/manager/GroupRow.test.tsx` — toast count + text mới.

## Ghi chú khác

- Quy trình: writing-plans → executing (inline, commit thẳng main — convention repo).
- Update `docs/architecture.md` nếu mô tả contract split hiện tại (kiểm tra).
- Ledger: `.superpowers/sdd/2026-09-26-split-v2/progress.md`.