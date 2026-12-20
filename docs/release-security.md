# Release checks / Kiểm tra bản phát hành

## English

**Review summary — [#16](https://github.com/nhhaituhpy-hue/openroom/issues/16) remains open.** Local checks cover workflow syntax, action pins, tag and digest validation, and offline SPDX generation from the three npm lockfiles. They do not establish that hosted CodeQL, registry publication, image inventories or keyless signing have succeeded. No existing beta is retroactively signed. There is no change to Compose, user data or meeting access.

**Independent assessment pending.** No penetration test was performed and there are no assessment results to report. This requires separate written authorization, an agreed scope and independent review. Handle reports through [private disclosure](../SECURITY.md). Publish a separate, approved, sanitized summary with dates, version, scope, limitations, remediation and remaining work before closing the issue. A signature establishes origin, not application safety.

### Maintainer gates

- [CodeQL](../.github/workflows/codeql.yml) uses GitHub advanced setup for JavaScript/TypeScript and Actions on pushes and PRs to `main` and weekly. Check repository support and resolve any conflict with default setup first. No package install or build is requested. Only the analysis job gets `security-events: write` alongside `contents: read`. Confirm both analyses appear for the reviewed commit; a skipped check is not a pass.
- [Signed images](../.github/workflows/release-images.yml) is off by default. No PR, push or tag creation publishes anything. Before enabling, restrict creation, update and deletion of release tags with rulesets. Pre-create the `image-release` environment, allow only release tags, require independent reviewers, prevent self-review and disallow bypass. **YAML alone does not enforce reviewer settings.** If unavailable, leave publishing disabled. Set `OPENROOM_IMAGE_ENV_READY=true` **only in this environment**, never at repository or organization level. Confirm GHCR package access and visibility. Only then set repository variable `OPENROOM_PUBLISH_IMAGES=true`.
- Only an authorized manual dispatch in `nhhaituhpy-hue/openroom` with `publish` checked against a protected tag on `main` is intended. Use `vX.Y.Z`, optionally `-beta.N` or `-rc.N` (positive N, no leading zeroes, maximum 80 characters). Compare the exact commit, workflow, Dockerfiles, green Checks and CodeQL results before approval. Never move an existing tag. The read-only job creates source inventories before approval; only the environment jobs can write packages and request OIDC identities. Signing uses GitHub OIDC and public Sigstore services; signing metadata, including the image digest and workflow identity, can be public permanently. No long-lived signing key is needed.
- Expect `linux/amd64` client **and** server indexes with unique `VERSION-RUN_ID-ATTEMPT` tags, BuildKit provenance and SPDX attestations. Image SBOMs cover the final stage, not necessarily bundled JS or downloaded binaries. Separate unsigned source artifacts include dev dependencies and `loadtest`; they are not evidence of shipped contents. Artifact retention is requested for 30 days. Base tags and upstream downloads can change; builds are not guaranteed reproducible.
- Push precedes verification. Reject partial, unsigned or failed runs; do not deploy either component until both digests from the same approved run are verified. Record the tag, commit, run and both index digests independently. Disable the repository variable to stop future runs, cancel any pending runs separately and retain the previous verified digest pair for rollback. There is no deployment or GitHub Release step.

## Tiếng Việt

**Tóm tắt rà soát — [#16](https://github.com/nhhaituhpy-hue/openroom/issues/16) vẫn mở.** Kiểm tra cục bộ gồm cú pháp workflow, mã commit của action, định dạng thẻ và digest, cùng việc tạo SPDX ngoại tuyến từ ba tệp khóa npm. Chưa xác nhận CodeQL trên GitHub, việc đẩy ảnh, SBOM của ảnh hay ký không cần khóa dài hạn. Không ký lại bản beta cũ. Không thay đổi Compose, dữ liệu hay quyền vào phòng.

**Chờ đánh giá độc lập.** Chưa kiểm thử xâm nhập và chưa có kết quả đánh giá. Việc này cần được phê duyệt riêng bằng văn bản, thống nhất phạm vi và có người đánh giá độc lập. [Báo cáo riêng tư](../SECURITY.md). Trước khi đóng vấn đề, cần công bố bản tóm tắt riêng đã được duyệt và loại bỏ thông tin nhạy cảm, nêu thời gian, phiên bản, phạm vi, giới hạn, việc đã khắc phục và phần còn lại. Chữ ký xác nhận nguồn gốc, không bảo đảm ứng dụng an toàn.

### Điều kiện phát hành

- [CodeQL](../.github/workflows/codeql.yml) dùng cấu hình nâng cao cho JavaScript/TypeScript và Actions khi đẩy mã hoặc mở PR vào `main` và hằng tuần, không yêu cầu cài gói hay biên dịch. Kiểm tra khả năng hỗ trợ và tránh xung đột với cấu hình mặc định. Chỉ tác vụ phân tích có `security-events: write` cùng `contents: read`. Xác nhận cả hai kết quả cho đúng commit; bỏ qua không có nghĩa là đạt.
- [Ký ảnh](../.github/workflows/release-images.yml) mặc định tắt. PR, push và việc tạo thẻ không tự phát hành. Dùng ruleset hạn chế tạo, sửa và xóa thẻ phát hành. Tạo trước môi trường `image-release`, chỉ cho phép thẻ phát hành, yêu cầu người duyệt độc lập, cấm tự duyệt và bỏ qua quy tắc. **Chỉ khai báo YAML không đủ để bắt buộc phê duyệt.** Nếu không hỗ trợ, giữ trạng thái tắt. Đặt `OPENROOM_IMAGE_ENV_READY=true` **chỉ trong môi trường này**, không đặt ở kho hay tổ chức. Kiểm tra quyền truy cập và mức độ công khai trên GHCR rồi mới đặt biến kho `OPENROOM_PUBLISH_IMAGES=true`.
- Chỉ chạy thủ công khi được phép tại `nhhaituhpy-hue/openroom`, chọn `publish` và thẻ được bảo vệ trỏ đến commit thuộc `main`. Dùng `vX.Y.Z`, có thể thêm `-beta.N` hoặc `-rc.N` (N dương, không thêm số 0 ở đầu, tối đa 80 ký tự). Trước khi duyệt, đối chiếu commit, workflow, Dockerfile, kết quả Checks và CodeQL. Không di chuyển thẻ cũ. Tác vụ chỉ đọc tạo danh mục nguồn trước khi duyệt; chỉ tác vụ trong môi trường mới có quyền ghi gói và yêu cầu OIDC. Dịch vụ Sigstore công khai có thể lưu vĩnh viễn digest và danh tính workflow. Không cần khóa ký dài hạn.
- Cần cả hai ảnh client và server `linux/amd64`, thẻ riêng `VERSION-RUN_ID-ATTEMPT`, thông tin nguồn gốc BuildKit và SPDX. SBOM của ảnh kiểm kê giai đoạn cuối, có thể không phản ánh đầy đủ JavaScript đã đóng gói hoặc tệp nhị phân tải về. Danh mục nguồn riêng chưa ký gồm cả gói phát triển và `loadtest`, không thể thay thế SBOM của ảnh. Thời hạn lưu artifact yêu cầu là 30 ngày. Thẻ ảnh nền và nguồn tải có thể thay đổi, nên không bảo đảm dựng lại giống hệt.
- Ảnh được đẩy trước khi xác minh. Không triển khai nếu thiếu chữ ký, lỗi hoặc chỉ thành công một phần. Xác minh cả hai digest từ cùng lần chạy được duyệt; lưu riêng thẻ, commit, mã lần chạy và hai digest. Tắt biến kho để ngừng các lần chạy mới, hủy riêng các lần còn chờ và giữ cặp digest đã xác minh trước đó để quay lại. Workflow không triển khai hay tạo GitHub Release.

## Verification / Xác minh

From the repository root with Node 22, npm 10 and actionlint / Từ thư mục gốc với Node 22, npm 10 và actionlint:

```sh
node --test .github/scripts/release.test.mjs
actionlint .github/workflows/*.yml
```

For **each** published index use Cosign 3 and Docker Buildx. Set `COMPONENT` (`client` or `server`), `TAG`, `COMMIT` and `DIGEST` (`sha256:…`) from a trusted approval record, not a mutable registry tag. Stop on any error. The SPDX check validates basic structure, not completeness.

Với **từng** chỉ mục ảnh đã phát hành, dùng Cosign 3 và Docker Buildx. Đặt `COMPONENT` (`client` hoặc `server`), `TAG`, `COMMIT` và `DIGEST` (`sha256:…`) từ hồ sơ phê duyệt đáng tin cậy, không lấy từ thẻ kho ảnh có thể thay đổi. Dừng khi có lỗi. Kiểm tra SPDX chỉ xác nhận cấu trúc cơ bản, không chứng minh danh mục đầy đủ.

```bash
set -euo pipefail
case "${COMPONENT:?}" in client|server) ;; *) exit 1 ;; esac
printf %s "refs/tags/${TAG:?}" | node .github/scripts/validate-release.mjs tag
printf %s "${DIGEST:?}" | node .github/scripts/validate-release.mjs digest
target="ghcr.io/nhhaituhpy-hue/openroom-$COMPONENT@$DIGEST"
identity="https://github.com/nhhaituhpy-hue/openroom/.github/workflows/release-images.yml@refs/tags/$TAG"
cosign verify --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity "$identity" --certificate-github-workflow-sha "${COMMIT:?}" "$target"
docker buildx imagetools inspect "$target" --format '{{ json .SBOM.SPDX }}' > "$COMPONENT.spdx.json"
node .github/scripts/validate-release.mjs spdx < "$COMPONENT.spdx.json"
```
