# Spec: google-report-capture

## Mục tiêu

Chụp Google Ads hàng loạt từ **file report** tải trên web Google Ads (Campaign / Ad group / Ad report).
Report cho tool tên + ID của từng Campaign / Ad group / Ad. Với mỗi mục, tool **lọc bảng Google Ads theo tên**,
bấm vào kết quả khớp chính xác, **kiểm tra ID trên URL khớp ID trong report**, mở Settings (dạng drawer ở thanh đầu mục) rồi chụp, hoặc mở thẳng trang chi tiết / lấy link Share preview cho ad RSA.
Giống cách tool đang làm bên Meta: tìm theo tên, xác minh bằng ID.
Người dùng tick **loại campaign** và **cấp** cần chụp, giống cách tick cấp khi chụp Meta. Không bao giờ sửa quảng cáo.

Giai đoạn 1 (spec này): import report, chọn loại + cấp, chụp **SEM (Search)** đầy đủ tới từng ad RSA và lấy link Share preview.
Các loại khác đã được đọc, phân loại và hiện trên giao diện, nhưng chế độ chụp riêng làm ở giai đoạn sau (xem cuối spec).

## Công nghệ và cấu trúc

Chrome extension Manifest V3, JavaScript thuần, không thêm thư viện, không thêm quyền.
- `xlsx-parser.js`: giữ nguyên; đã đọc được report Google (đã thử với file thật).
- `google-report.js`: logic thuần đọc report, phân loại campaign, lọc loại × cấp, dựng job, đặt tên file, dựng báo cáo Copy.
- `popup.js`, `popup.html`: nhận file Google, dựng cây, ô tick loại campaign và cấp.
- `background.js`: thay `googleCaptureJobs` (danh sách `Tên | URL` nhập tay) bằng job dựng từ cây report; vẫn giữ chế độ nhập tay cũ làm dự phòng.
- `google-content.js`: lọc bảng theo tên qua thanh công cụ `Search`, bấm link tên hàng khớp chính xác, đọc ID trên URL, xoá chỉ các chip bộ lọc do tool thêm; mở drawer Settings trên thanh đầu mục và cuộn `div.slidealog-body`; xác minh màn đang mở đúng ID/tên trước khi chụp; lọc theo `Ad ID` trên bảng Ads để lấy link `Share` preview của ad RSA.
- `tests/`: fixture report giả + fixture HTML giả bám sát DOM thật + test hồi quy.

## Lệnh kiểm tra

`node tests/check.js`; `node --check` cho mọi file JS đã sửa. Không có bước build.
Kiểm tra thực tế: Reload extension, F5 tab Google Ads, mở bảng Campaigns, import 3 report, chạy thử với 1–2 campaign SEM; kiểm tra bảng không còn bộ lọc của tool sau khi chạy (nhưng bộ lọc sẵn có của người dùng vẫn còn nguyên).

## Quy ước code

Giữ helper, kiểu đặt tên, định dạng hai khoảng trắng và thông báo lỗi tiếng Việt như hiện có.
Không đổi luồng Meta. Version tăng đồng bộ ở `manifest.json`, `google-content.js` (`MAC_CAPTURE_INIT`) và kiểm tra version trong `background.js`.

## 0. Luồng chạy (tóm tắt)

1. Người dùng mở bảng **Campaigns** cấp tài khoản (`/aw/campaigns`), import report, tick loại + cấp, bấm **Bắt đầu**. Tool ghi lại danh sách chip bộ lọc có sẵn của người dùng trước khi chạy.
2. Với mỗi Campaign được chọn: trên bảng Campaigns, bấm nút **Search** trên thanh công cụ bảng → gõ tên vào ô `Find campaigns` (`input[role=searchbox]`) → chọn tuỳ chọn `Filter campaigns by <tên>` (tuyệt đối không chọn `Or go to`) → bấm link tên hàng khớp chính xác → trang chuyển sang `/aw/adgroups?campaignId=<ID>` và URL phải có đúng `campaignId=<ID report>` → bấm nút **Settings** ở thanh đầu mục (`infosnack-settings material-button.setting-button`) để mở drawer `Campaign settings` → xác minh tên trong drawer → chụp cuộn dài bằng cách cuộn `div.slidealog-body` → đóng drawer.
3. Nếu tick Ad group: trong bảng Ad groups của campaign (`/aw/adgroups?campaignId=<ID>`) → lọc theo tên ad group → bấm link tên hàng khớp chính xác → trang chuyển sang `/aw/adgroups?campaignId=<ID>&adGroupId=<ID>` và URL phải có đúng `adGroupId=<ID report>` → bấm nút **Settings** (`Ad group settings`) → xác minh tên trong drawer → chụp cuộn dài bằng `div.slidealog-body` → đóng drawer.
4. Nếu tick Ad: mở thẳng trang chi tiết RSA `rsaassetdetails` dựng từ ID trong report (`/aw/unifiedassetreport/rsaassetdetails?campaignId=…&adGroupId=…&entityId=<adId>&adGroupIdForEntity=<adGroupId>&isPMax=false&adId=<adId>&…`), xác minh `adId=`, `adGroupId=`, `campaignId=` trên URL và `.entity-name` khớp tên ad group → chụp.
5. Nếu tick Preview Ad (SEM): mở bảng Ads của ad group (`/aw/ads?campaignId=…&adGroupId=…`) → **Add filter** → chọn trường `Ad ID` → nhập Ad ID → bấm `Apply` của hộp thoại lọc → xác nhận chip `Ad ID = <id>` và bảng có đúng 1 hàng ad → bấm `Preview ads` → bấm `Share` → đọc link từ `span.shareable-url` → bấm `Done` → đóng drawer → xoá chỉ chip `Ad ID = <id>`.
6. **Quay lại** bảng của cấp trên, **xoá chỉ các chip bộ lọc tool vừa thêm** (bằng nút Delete của từng chip ở chế độ sửa bộ lọc), lọc mục tiếp theo. Hết danh sách (kể cả khi Stop hoặc lỗi): xoá mọi chip bộ lọc tool đã thêm, không bao giờ bấm `Clear filters` / `Save` / `Add to saved filters`, để bảng của người dùng trở lại như trước khi chạy.

Chi tiết tìm/lọc và xác minh ở mục 4.

## 1. Định dạng report (đã kiểm tra trên file thật 17/12/2026)

- File XLSX, 1 sheet (`Sheet0`).
- Dòng 1: tên report (`Campaign report` / `Ad group report` / `Ad report`). Dòng 2: khoảng ngày. **Dòng 3: tiêu đề cột.** Dữ liệu từ dòng 4. Không có dòng Total ở cuối, nhưng nếu có dòng bắt đầu bằng `Total` thì bỏ qua.
- Ô rỗng được ghi là `--` → coi là rỗng.
- ID là chuỗi số (`24375502516`). Không chuyển ID qua `Number`.
- Không phụ thuộc dòng tiêu đề luôn là dòng 3: tìm dòng đầu tiên (trong 10 dòng đầu) có chứa `Campaign ID`.

Nhận diện loại file theo tiêu đề cột (không theo tên file):

| Loại file | Điều kiện | Cột dùng |
|---|---|---|
| Ad report | có `Ad ID` | `Ad ID`, `Ad type`, `Ad status`, `Status`, `Ad group`, `Ad group ID`, `Campaign`, `Campaign ID`, `Campaign type`, `Final URL`, `Ad name`, `Video`, `Headline 1` |
| Ad group report | có `Ad group ID`, không có `Ad ID` | `Ad group`, `Ad group ID`, `Ad group status`, `Campaign`, `Campaign ID` |
| Campaign report | có `Campaign ID`, không có `Ad group ID` | `Campaign`, `Campaign ID`, `Campaign type`, `Campaign status` |

- Người dùng có thể chọn **nhiều file một lúc**, theo bất kỳ thứ tự nào. Chỉ có Ad report vẫn dựng đủ cây (Ad report có tên + ID của Campaign và Ad group).
- Ad group report không có cột `Campaign type`: lấy loại từ Campaign report hoặc Ad report theo `Campaign ID`. Không xác định được loại → xếp vào nhóm **Khác** và báo.
- Ad/Ad group có cha không nằm trong file cấp cha: vẫn đưa vào cây, hiện cảnh báo.
- Chọn file Google khi đang ở tab Meta (hoặc ngược lại): báo lỗi rõ, không dựng cây.

## 2. Phân loại campaign

Map giá trị cột `Campaign type` (không phân biệt hoa thường, bỏ khoảng trắng thừa):

| Chế độ | Giá trị nhận | Ghi chú |
|---|---|---|
| SEM | `Search` | giai đoạn 1 |
| Video | `Video`, `In-stream video`, mọi giá trị chứa `video` mà không phải `Demand Gen` | file thật ghi `In-stream video` |
| Demand Gen | `Demand Gen`, `Discovery` | |
| Display | `Display` | |
| PMax | `Performance Max` | không có ad group/ad trong report thường |
| Khác | `Shopping`, `App`, `Smart`, giá trị lạ | hiện để biết, không chụp |

Giá trị lạ không được đoán: xếp vào **Khác** và ghi nguyên văn trong cây.

## 3. Giao diện chọn (popup / Side Panel)

Khi tab đang mở là Google Ads, khu vực chọn đổi thành:

**a. Import report** — nút chọn file nhận nhiều `.xlsx`. Sau khi đọc: `Đã dựng cây: 10 Campaign, 32 Ad group, 449 Ad (SEM 4 · Video 2 · Demand Gen 3 · PMax 1)`.

**b. Loại campaign cần chụp** — ô tick, mỗi ô ghi số campaign đọc được:
`☑ SEM (4)  ☐ Video (2)  ☐ Demand Gen (3)  ☐ Display (0)  ☐ PMax (1)`
- Loại có 0 campaign: ô bị mờ.
- Giai đoạn 1: chỉ SEM chụp được; các ô khác hiện nhãn `(sắp có)` và không tick được.
- Mặc định: tick tất cả loại đang hỗ trợ có campaign.

**c. Cấp cần chụp** — giống Meta, dùng lại kiểu `level-check` đang có:
`☑ Ảnh Campaign  ☑ Ảnh Ad group  ☑ Ảnh Ad  ☑ Preview Ad`

**d. Trạng thái** — `☑ Chỉ chụp mục đang chạy (Enabled)`, mặc định bật.
Bật: chỉ giữ Campaign `Enabled` → Ad group `Enabled` → Ad `Enabled` (cả cha phải `Enabled`; chỉ chấp nhận trạng thái rỗng khi không có file nào cung cấp cột trạng thái của cấp đó; không coi giá trị như `Eligible` từ cột `Status` chung là `Enabled` — dùng `Campaign status` / `Ad group status` / `Ad status`, chỉ dùng cột `Status` khi giá trị đúng là `Enabled` / `Paused` / `Removed`). Tắt: lấy `Enabled` + `Paused`. `Removed` không bao giờ lấy.

**Quy tắc kết hợp:** job = (loại được tick) × (cấp được tick).
- Tick nhiều loại thì chụp tất cả loại đó; tick nhiều cấp thì chụp tất cả cấp đó.
- Ví dụ tick SEM + Video và Campaign + Ad: chụp màn Campaign và từng Ad của mọi campaign SEM và Video; không chụp màn Ad group.
- Bỏ tick một cấp: cấp đó không được mở hay tìm, nhưng vẫn giữ trong cây và báo cáo để thấy quan hệ cha – con (giống `navigationTree` của Meta).
- Không có loại hoặc không có cấp nào được tick: báo `Hãy chọn ít nhất một loại campaign và một cấp.`, không chạy.

**e. Cây kết quả** — dùng lại cách hiển thị cây import của Meta; mỗi campaign có nhãn loại (`SEM`, `Video`…). Người dùng bỏ tick được từng Campaign / Ad group / Ad trong cây.
Số job dự kiến hiện ngay trên nút chạy, ví dụ `Bắt đầu (4 Campaign · 27 Ad group · 324 Ad)`.

Lưu lựa chọn loại/cấp/trạng thái vào storage như các tùy chọn khác. Không lưu nội dung report vào `chrome.storage.sync` (quá lớn); dùng `chrome.storage.local` như cây Meta.

## 4. Tìm theo tên trên Google Ads, xác minh bằng ID (đã xác minh DOM thật 17/12/2026)

**a. Tìm và mở một mục (Campaign / Ad group)**
- Mỗi job mang tên + `campaignId`, `adGroupId`, `adId` (nếu có) từ report.
- Mở ô lọc bảng: bấm nút thanh công cụ `Search` (`search material-dropdown-select dropdown-button [role="button"]` có nhãn `Search`, cạnh `Segment`/`Columns`) để mở ô `Find campaigns` (`input[role=searchbox]`). **Tuyệt đối không gõ vào ô combobox trên thanh ứng dụng phía trên** (`What are my top performing campaigns?`) và **không bao giờ gõ vào ô thiết lập** (tên, ngân sách…), giống quy tắc `entity-navigation` của Meta.
- Sau khi gõ tên chính xác, danh sách gợi ý `[role=listbox][aria-label="Suggestions for audience filtering"]` hiện ra:
  - Chọn tuỳ chọn `material-select-dropdown-item[role=option]` có dạng `Filter campaigns by <tên>` (biểu tượng `filter_alt`) để áp dụng bộ lọc.
  - **Không bao giờ chọn** nhóm `Or go to` (biểu tượng `pageview`, nhảy thẳng vào mục mà bỏ qua bước lọc và đối chiếu bảng).
- Bộ lọc được áp dụng là chip `Campaign name contains <tên>` (lọc chứa, không phân biệt hoa thường; không nằm trong URL). Tool tự đối chiếu tên khớp chính xác trên các hàng kết quả.
- Đọc hàng bảng (`[role=row]` chứa `ess-cell`):
  - Tên lấy từ `ess-cell[essfield=name] a.ess-cell-link` (vì chữ trong cả ô còn kèm biểu tượng `settings`).
  - Nếu bảng đang hiện cột Campaign ID (`ess-cell[essfield=campaign_id]`), ưu tiên đối chiếu ID ngay trên hàng; nếu không có cột đó (như bảng Ad groups), xác minh bằng ID trên URL sau khi bấm.
- Trong kết quả, chỉ nhận hàng có tên **trùng khớp hoàn toàn** (lọc "contains" có thể trả về nhiều hàng).
  - Không có hàng nào: báo `Không tìm thấy <cấp> "<tên>" trên Google Ads. Report có thể cũ hoặc khác tài khoản.`
  - Nhiều hàng trùng tên mà không phân biệt được bằng ID: dừng, không chọn bừa.
- Bấm vào `a.ess-cell-link` của hàng đó. Sau khi trang chuyển: **URL phải chứa đúng `campaignId=<ID report>`** (Ad group: cả `adGroupId=<ID report>`). Lệch ID: dừng job với lỗi `Tên khớp nhưng ID trên Google (<id URL>) khác ID trong report (<id>). Tool dừng để tránh chụp nhầm.` — lỗi này **không retry 3 lần**.

**b. Quay lại và dọn bộ lọc bảng**
- Bộ lọc **không nằm trong URL** (URL / `tableState` không đổi khi thêm hoặc xoá chip), nhưng Google Ads **lưu bộ lọc bảng cho người dùng** giữa các lần mở bảng.
- Lúc bắt đầu chạy, tool chụp lại toàn bộ chữ của các chip bộ lọc hiện có của người dùng (kiểm tra `predicate-editor > material-chip.predicateEditorChip[role=row] .content span`, popup `+ N more` qua `inline-filter-bar .view-all-label`, hoặc `inline-filter-bar .count-badge`).
- Khi thanh lọc bị thu gọn một phần hoặc toàn bộ (`+ N more`, chip của tool ẩn khỏi `predicate-editor`): bấm `inline-filter-bar .view-all-label` để mở popup `div[role=dialog].popup-wrapper .popup-predicate-container`, bấm đúng `span.view-all-predicate-text[role=button]` khớp chính xác chip của tool để chuyển sang chế độ sửa hiện đủ chip (đóng popup bằng `material-button.close-popup-btn[aria-label="Close"]` nếu không khớp).
- Trong suốt phiên và khi kết thúc (kể cả khi Stop hoặc lỗi): tool chỉ xoá **đúng những chip do tool thêm** (so khớp chính xác chữ của chip trong `.content span`), bằng nút `.delete-icon-container [role=button].delete-button` (`aria-label="Delete"`) của từng chip ở chế độ sửa bộ lọc, đóng panel lọc bằng `aria-label="Close filter panel"`, rồi xác minh chip đã biến mất (nếu vẫn không xoá được thì báo cảnh báo rõ ràng để người dùng xoá tay).
- **Tuyệt đối không bấm** `Clear filters` (xoá sạch cả bộ lọc người dùng), `Save`, hoặc `Add to saved filters`. Nếu bấm nhầm vào nội dung chip làm mở hộp thoại sửa giá trị, chỉ đóng bằng nút `Close`, không bấm `Apply`.

**c. Tham khảo URL đã xác nhận (17/12/2026)**
- Tham số tài khoản có trên mọi link: `ocid`, `euid`, `__u`, `uscid`, `__c`, `authuser` (thêm `workspaceId`, `ascid` ở một số màn). Không tự tạo; luôn copy từ tab đang mở.
- Bảng Campaigns toàn tài khoản: `/aw/campaigns?ocid=…`. Bảng Ad groups toàn tài khoản: `/aw/adgroups?ocid=…`. `tableState` chỉ lưu cột/sắp xếp/khoảng ngày.
- Bấm vào một campaign mở bảng Ad groups của campaign: `/aw/adgroups?campaignId=<id>&ocid=…` (không phải `/aw/campaigns?campaignId=`).
- Bấm vào một ad group mở: `/aw/adgroups?campaignId=<id>&adGroupId=<id>&ocid=…`.
- Bảng Ads của một ad group: `/aw/ads?campaignId=<id>&adGroupId=<id>&ocid=…`.
- Màn chi tiết tài sản ad RSA (đã xác nhận mở thẳng bằng URL): `/aw/unifiedassetreport/rsaassetdetails?campaignId=<c>&adGroupId=<g>&entityId=<adId>&adGroupIdForEntity=<g>&isPMax=false&adId=<adId>&<account params>`.
- Màn sửa ad Demand Gen: `/aw/campaigns/edit/demandgen?campaignId=<id>&adGroupId=<id>&deepLink={"2":"<Ad group ID>","3":"<Ad ID>","4":2}` — màn **Edit**: chỉ xem, không bấm Save/Publish.
- **Lưu ý Error 500**: `/aw/campaigns?adGroupId=…` thiếu `campaignId` sẽ trả về **Error 500** — luôn giữ `campaignId` khi dựng mọi URL.
- **Màn Settings không có URL riêng**: mở dạng ngăn kéo trượt (`material-drawer.slidealog`), URL không đổi.

**d. Mở Settings (Campaign và Ad group — đã sửa theo UI thật)**
- Trên giao diện Google Ads mới, **không có mục `Settings` trong menu điều hướng bên trái**.
- Nút Settings nằm ngay trên thanh đầu mục thực thể (infosnack): `infosnack-settings material-button.setting-button[aria-label="Settings"]` với nhãn hiển thị `Campaign settings` hoặc `Ad group settings`.
- **Nguy hiểm ngay bên cạnh**: `.status-picker[aria-label="Change status"]` — **tuyệt đối không bao giờ bấm**.
- Không thấy đúng 1 nút Settings hiển thị: dừng với lỗi rõ ràng, không đoán.
- Bấm nút Settings sẽ mở ngăn kéo `material-drawer.slidealog` (chỉ đọc tóm tắt, không có ô nhập liệu; không bấm mở rộng mục để sửa). Lưu ý DOM có nhiều `material-drawer.slidealog` đã đóng mang class `mat-drawer-collapsed` nhưng vẫn có kích thước hiển thị khác 0 — chỉ coi drawer không có class `mat-drawer-collapsed` là đang mở.
- Xác minh tên bên trong ngăn kéo: mục `Campaign name` / `Ad group name` phải hiển thị đúng tên trong report.
- Chụp toàn bộ bằng cách cuộn `div.slidealog-body` (không cuộn `window`). Chụp xong đóng ngăn kéo bằng `material-fab.slidealog-close-icon[aria-label="Close"]`.

**e. Mở một ad RSA (chụp ảnh Ad)**
- Bảng Ads (`/aw/ads?campaignId=…&adGroupId=…`) không hiển thị `Ad ID` trong DOM, nhưng mỗi ad RSA có trang chi tiết `rsaassetdetails` mở thẳng được bằng URL dựng từ report IDs:
  `/aw/unifiedassetreport/rsaassetdetails?campaignId=<c>&adGroupId=<g>&entityId=<adId>&adGroupIdForEntity=<g>&isPMax=false&adId=<adId>&<account params>`.
- Sau khi mở, xác minh `adId=`, `adGroupId=`, `campaignId=` trên URL và `.entity-name` trên thanh đầu mục khớp tên ad group trong report. Trang này (`Responsive search ad`, hiển thị Ad strength, bảng asset, tab Assets/Combinations) là màn chụp cho cấp Ad.
- Trên trang có nút bút chì sửa (edit pencil FAB) và chip mặc định `Asset status: All enabled` — **không bao giờ chạm vào cả hai**.

- Quy tắc chỉ đọc chung: không bao giờ bấm `Change status`, `Edit this Ad status`, `Clear filters`, `Save`, `Add to saved filters`, `Publish`, `Pause`, `Remove`, `Enable`, nút bút chì sửa, hoặc `Apply` (ngoại lệ duy nhất: nút `Apply` bên trong hộp thoại giá trị bộ lọc bảng do chính tool mở khi lọc `Ad ID`).

**f. Xác minh trước khi chụp** (`google-content.js`):
  - URL cuối cùng vẫn thuộc `ads.google.com` và chứa đúng ID cần mở (`campaignId`, `adGroupId`, `adId`).
  - Với Campaign / Ad group: `.entity-name` và tên dưới mục `Campaign name` / `Ad group name` trong drawer `div.slidealog-body` khớp chính xác tên trong report.
  - Với Ad (`rsaassetdetails`): `adId=`, `adGroupId=`, `campaignId=` trên URL khớp report và `.entity-name` khớp tên ad group.
  - Sai tên/ID: dừng job với lỗi `Google mở <cấp> khác với report: đang thấy "<tên>", cần "<tên>" (ID <id>). Tool dừng để tránh chụp nhầm.` — **không retry**.
- Kiểm tra tài khoản: report không có Customer ID. Campaign đầu tiên không tìm thấy, hoặc tìm thấy nhưng lệch ID: dừng toàn bộ với lỗi `Report có thể thuộc tài khoản khác với tab đang mở.` — **không retry**.

## 5. Chế độ SEM — màn chụp và Preview Ad

| Cấp | Màn chụp / đầu ra | Đặt tên ảnh / nhãn |
|---|---|---|
| Campaign | Drawer **Campaign settings** (cuộn `div.slidealog-body`) | `SEM_<Campaign>_Campaign` |
| Ad group | Drawer **Ad group settings** (cuộn `div.slidealog-body`) | `SEM_<Campaign>_<Adgroup>_Adgroup` |
| Ad | Trang **Responsive search ad** (`rsaassetdetails`: Ad strength, bảng asset, ghim, trạng thái) | `SEM_<Campaign>_<Adgroup>_Ad<NN>` |
| Preview Ad | **Link Share** của Google Ads (`https://ads.google.com/aw_cm/ExternalPreview?…`, mặc định hết hạn sau 14 ngày) | `Preview (link, hết hạn sau 14 ngày)` |

- Ad không có tên: đánh số `Ad01, Ad02…` theo thứ tự `Ad ID` tăng dần trong ad group (so sánh chuỗi số, không qua `Number`), để lần chạy lại cho cùng số.
- **Ad được xác định bằng `Ad ID`**, không theo vị trí trên màn hình và không theo headline.
- **Preview Ad (SEM — Quyết định người dùng 17/12/2026: dùng Google Share link, không chụp ảnh preview):**
  - Trang `rsaassetdetails` không có Preview/Share; nút Share chỉ có trong drawer `Preview ads` của bảng Ads.
  - Quy trình đã xác minh trên giao diện thật:
    1. Mở bảng Ads của ad group (`/aw/ads?campaignId=…&adGroupId=…`).
    2. Bấm **Add filter** (`inline-filter-bar material-button.add-filter-btn`) → ô tìm kiếm `input[aria-label="Add filter"][placeholder="Search"]` → gõ `Ad ID` → chọn menuitem `Ad ID`.
    3. Trong hộp thoại `Ad ID` (phần tử trong cùng `div[role=dialog].popup-wrapper` chứa đúng 1 ô nhập Value + nút `Apply`; nút đóng `material-button[aria-label="Close"]`), gõ đúng Ad ID vào ô Value → bấm nút `Apply` của hộp thoại lọc (nút `Apply` duy nhất tool được phép bấm).
    4. Xác nhận chip bộ lọc có chữ chính xác `Ad ID = <id>` và bảng hiển thị **đúng 1 hàng ad** (hàng có `ess-cell[essfield=ad] .preview-ads-link`); nếu 0 hoặc nhiều hơn 1 hàng thì dừng ngay, không chọn bừa. Tuyệt đối không bấm `[aria-label^="Edit this Ad status"]`.
    5. Bấm `.preview-ads-link` (`Preview ads`) của hàng duy nhất đó → mở drawer `material-drawer.slidealog` tiêu đề `Preview`.
    6. Bấm nút `Share` (`button.share-preview-button`) → hộp thoại `Share preview` (giữ mặc định hết hạn **14 ngày**).
    7. Đọc trực tiếp link từ `div.shareable-url-container span.shareable-url` (không cần clipboard).
    8. Bấm `Done` để đóng hộp thoại → đóng drawer bằng `material-fab.slidealog-close-icon[aria-label="Close"]` → xoá chỉ chip `Ad ID = <id>` (giữ nguyên các chip sẵn có của người dùng như `Ad status: Enabled`).
  - Vì token trong link `ExternalPreview` không chứa Ad ID, bước xác nhận chip `Ad ID = <id>` + đúng 1 hàng ad trước khi bấm `Preview ads` là bắt buộc.
  - Không dùng luồng chụp ảnh khung preview cho SEM.

## 6. Kết quả, Copy, checkpoint

- Báo cáo Copy giữ cấu trúc cây như Meta, có thêm nhãn loại:
  `[SEM] Campaign …`
  `  Ad group …`
  `    Ad01 (Ad ID …) — link ảnh — Preview (link, hết hạn sau 14 ngày): link — URL: …`
- Mỗi ad ghi kèm `Ad ID` và `Final URL` rút gọn để người nhận đối chiếu.
- Checkpoint/Resume dùng chung cơ chế hiện có; `fingerprint` gồm danh sách ID job đã chọn, để đổi report hoặc đổi lựa chọn thì không resume nhầm.
- Retry: lỗi lệch ID/tên/tài khoản/không tìm thấy/nhiều kết quả trùng **không** retry 3 lần (kết quả không đổi), báo ngay. Lỗi tải chậm/chuyển màn vẫn retry như cũ.

## Kiểm thử

- Fixture HTML giả bám sát DOM thật (`inline-filter-bar` + `.count-badge`, `predicate-editor` + chip `.delete-button`, hàng `ess-cell`, nút `infosnack-settings`, drawer `slidealog`, hộp thoại Share preview với `span.shareable-url`):
  - Thêm/xoá bộ lọc giữ nguyên chip có sẵn của người dùng (`Ad status: Enabled`), kể cả sau Stop/lỗi.
  - Tuỳ chọn `Or go to` không bao giờ được chọn; hàng chỉ khớp "contains" bị từ chối.
  - Lệch ID trên URL sau khi bấm campaign → dừng ngay không retry.
  - Thiếu hoặc trùng lặp nút Settings → dừng; `Change status` không bao giờ bị bấm; lệch tên trong drawer → dừng.
  - URL `rsaassetdetails` dựng đúng tham số tài khoản + ID; lệch `adId` → dừng.
  - Lọc `Ad ID` ra 0 hoặc 2 hàng → dừng; đọc đúng link `span.shareable-url` và xoá sạch chip `Ad ID = …`.
- Fixture report giả (không dùng dữ liệu khách hàng thật) cho 3 report, cùng cấu trúc file thật: 2 dòng đầu, tiêu đề dòng 3, `--`, ID dạng chuỗi, `Campaign type` gồm `Search`, `In-stream video`, `Demand Gen`, `Performance Max` và một giá trị lạ.
- Test đọc file, lọc trạng thái nghiêm ngặt (chỉ `Enabled` khi bật "Chỉ chụp mục đang chạy"; không coi `Eligible` ở cột `Status` chung là `Enabled`), tổ hợp loại × cấp, ổn định đánh số Ad, tên file, Copy report, retry.
- Test hồi quy Meta trong `tests/check.js` vẫn xanh.

## Giới hạn

- Luôn: xác minh ID và tên trước khi chụp; giữ dữ liệu người dùng cục bộ; chạy toàn bộ test.
- Hỏi trước: thêm quyền, thêm thư viện, dùng Google Ads API.
- Không bao giờ: sửa/pause/xóa quảng cáo; chọn mục gần đúng khi không khớp ID; commit file report thật của khách hàng vào repo.

## Giai đoạn sau (chưa làm trong spec này)

| Chế độ | Cấp | Preview |
|---|---|---|
| Video | Campaign, Ad group (targeting), từng video ad | link YouTube từ cột `Video` của Ad report (đã có sẵn `https://www.youtube.com/watch?v=…`) |
| Demand Gen | Campaign, Ad group (channels, audience, location), từng ad | đặt tên ảnh bằng cột `Ad name`; preview chụp ảnh hoặc Share (chưa xác nhận có nút Share) |
| Display | Campaign, Ad group (targeting), từng ad | chụp ảnh preview |
| PMax | Campaign, **Asset group** (cần thêm Asset group report) | link Share của asset group |

## Câu hỏi còn mở

1. ~~Cần xác nhận trên giao diện thật: vị trí ô tìm kiếm/lọc của bảng Campaigns và Ad groups, cách Google hiển thị và xoá bộ lọc, và cách mở màn xem/sửa một ad RSA từ Ad ID.~~ **Đã đóng (17/12/2026)**: ô lọc mở qua nút `Search` (`material-button.goto`) → `input[role=searchbox]` → `Filter campaigns by <name>`; chip trong `predicate-editor` xoá riêng từng chip bằng `.delete-button`; Settings nằm trên thanh đầu mục `infosnack-settings` mở drawer `div.slidealog-body`; RSA mở thẳng bằng URL `rsaassetdetails`; Preview SEM dùng link Share qua bộ lọc `Ad ID` trên bảng Ads (`span.shareable-url`, hết hạn sau 14 ngày).
2. ~~Ảnh chụp màn chi tiết/preview một ad RSA: tool đọc `Ad ID` từ đâu trên màn đó.~~ **Đã đóng (17/12/2026)**: màn `rsaassetdetails` chứa `adId=` trực tiếp trên URL và `.entity-name` khớp tên ad group; Preview Share xác minh `Ad ID` trước khi mở drawer thông qua chip `Ad ID = <id>` + đúng 1 hàng ad trên bảng Ads.
3. Giao diện Google Ads của người dùng là tiếng Anh hay tiếng Việt — **còn mở**. Các nhãn nút/mục hiện đã xác minh trực tiếp trên **giao diện tiếng Anh** (`Search`, `Find campaigns`, `Filter campaigns by …`, `Campaign settings`, `Ad group settings`, `Add filter`, `Ad ID`, `Apply`, `Preview ads`, `Share`, `Done`, `Close`, `Delete`, `Close filter panel`). Nếu người dùng dùng tiếng Việt, cần xác minh bổ sung các nhãn tương ứng trên giao diện thật trước khi bật.
