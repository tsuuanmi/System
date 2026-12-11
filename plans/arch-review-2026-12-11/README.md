# Kế hoạch xử lý 3 vấn đề từ review kiến trúc (11/12/2026)

Review gốc: https://claude.ai/artifact/RjDokRWEa6zuPUcA58wbcW
Khảo sát trên `origin/dev` tại `596a23b5`.

## Điều chỉnh so với review

- **Vấn đề 3 (STATUS.md):** code có ghi chú N-1 (`gate.ts`, `bootstrap.ts`). Vấn đề thật là đã quá hạn:
  itemf-10 vào ngày 9/12 và từ đó đã có 11 release. Việc xoá lớn hơn tôi ước tính, vì có khoảng 37 file
  test dùng fixture STATUS.md. Vì vậy phần này cần một Work `plan` để chia nhỏ, không viết tay thành một Item.
- **Vấn đề 1 (hub `@system/work`):** không thể chuyển ngay lõi Host sang `@system/host`, vì
  `@system/host-protocol` (tầng 2) import type `Host`. Cách ít rủi ro hơn là chuyển các module chỉ có
  một nơi dùng về đúng nơi đó, không cần tạo package mới.
- **Row `credentials`:** comment "only real Workers read it" về cơ bản là đúng (profile chỉ dùng fake thì
  tắt được). Effects cũng cần nó, nhưng đây chỉ là sửa một dòng comment, không cần một Item riêng.

## Các đợt (wave) và worktree

Mỗi Item là một System Work, và mỗi Work chạy trong worktree riêng do Host tạo (per-attempt worktree).
Các Item trong cùng một đợt không đụng cùng một module. Chỗ chung duy nhất là vài dòng export khác nhau
trong `packages/work/src/contract.ts`; merge queue kiểm tra lại với tip của `dev` (ADR-0027).

| Đợt | Việc | File | Cách gửi |
|---|---|---|---|
| 1 (song song) | Đọc trailer `Released-By` và merge commit thay cho regex | [1-releases-structured.yaml](1-releases-structured.yaml) | `item.new` rồi `work_submit` (develop) |
| 1 (song song) | Chuyển trace, hand-merges, late-checks sang host-protocol | [2-move-report-helpers-to-host-protocol.yaml](2-move-report-helpers-to-host-protocol.yaml) | `item.new` rồi `work_submit` (develop) |
| 1 (song song) | Chuyển gates → effects, hold → cli, profile-migration → doctor | [3-move-single-consumer-helpers.yaml](3-move-single-consumer-helpers.yaml) | `item.new` rồi `work_submit` (develop) |
| 1 (song song, chỉ đọc) | Chia nhỏ việc xoá STATUS.md | [4-intent-remove-status-md.md](4-intent-remove-status-md.md) | `intent.new` rồi Work `plan` |
| 2 | Các Item do `plan` đề xuất cho STATUS.md (sửa fixture song song theo package, sau đó xoá) | (do `plan` sinh ra) | operator duyệt rồi `item.new` |
| 3 | Thu gọn hub đợt 2: releases, items-query, project-status | [5-intent-slim-work-package.md](5-intent-slim-work-package.md) | `intent.new` rồi Work `plan`, sau đợt 1 và 2 |

Các file YAML không có `id`: Host tự cấp `i-<n>` khi gọi `item.new` (ADR-0041). Tôi đã kiểm tra cả ba file
với `itemSchema` và quy tắc Anchor (ADR-0029) trên `596a23b5`: schema hợp lệ, không có lỗi Anchor.

## Việc operator cần làm trước

1. Xác nhận DNA đã có `.system/items/`. Nếu chưa, chạy `system items migrate` ở DNA trước Intent 4.
2. Gửi các file trên qua System MCP, từ một session có `system mcp`.
