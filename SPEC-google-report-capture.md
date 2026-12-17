# Spec: google-report-capture

## Mục tiêu

Chụp Google Ads hàng loạt. **Cách chính: người dùng mở bảng Campaigns của Google Ads** (lọc sẵn tùy ý), bấm chạy;
tool tự đọc danh sách campaign trên bảng, tự lọc theo loại + cấp đã tick, tự vào từng campaign, tự bấm Settings và chụp,
rồi đi tiếp xuống Ad group / Ad nếu có tick. Không cần file. **Cách phụ:** import file report (mục 1) khi cần danh sách cố định.
Người dùng tick **loại campaign** và **cấp** cần chụp, giống cách tick cấp khi chụp Meta. Không bao giờ sửa quảng cáo.

Giai đoạn 1 (spec này): quét bảng Campaigns + import report, chọn loại + cấp, chụp **SEM (Search)** đầy đủ tới từng ad RSA.
Các loại khác đã được đọc, phân loại và hiện trên giao diện, nhưng chế độ chụp riêng làm ở giai đoạn sau (xem cuối spec).

## Công nghệ và cấu trúc

Chrome extension Manifest V3, JavaScript thuần, không thêm thư viện, không thêm quyền.
- `xlsx-parser.js`: giữ nguyên; đã đọc được report Google (đã thử với file thật).
- `popup.js`, `popup.html`: nút quét bảng, nhận file Google, dựng cây, ô tick loại campaign và cấp.
- `background.js`: thay `googleCaptureJobs` (danh sách `Tên | URL` nhập tay) bằng job dựng từ cây report; vẫn giữ chế độ nhập tay cũ làm dự phòng.
- `google-content.js`: đọc bảng Campaigns / Ad groups / Ads trên màn hình (mục 0); bấm Settings; xác minh màn đang mở đúng ID/tên trước khi chụp; liệt kê và mở từng ad trong ad group.
- `tests/`: fixture report giả + test hồi quy.

## Lệnh kiểm tra

`node tests/check.js`; `node --check` cho mọi file JS đã sửa. Không có bước build.
Kiểm tra thực tế: Reload extension, F5 tab Google Ads, mở bảng Campaigns lọc còn 1–2 campaign SEM, quét và chụp; sau đó thử import 3 report.

## Quy ước code

Giữ helper, kiểu đặt tên, định dạng hai khoảng trắng và thông báo lỗi tiếng Việt như hiện có.
Không đổi luồng Meta. Version tăng đồng bộ ở `manifest.json`, `google-content.js` (`MAC_CAPTURE_INIT`) và kiểm tra version trong `background.js`.

## 0. Quét bảng Campaigns (cách chính)

Luồng người dùng: mở `https://ads.google.com/aw/campaigns?...` ở cấp tài khoản, tự lọc bảng như muốn (trạng thái, loại, tên…),
tick loại + cấp trong tool, bấm **Bắt đầu**. Tool làm hết phần còn lại.

**a. Đọc danh sách campaign trên bảng** (`google-content.js`, chỉ đọc):
- Chỉ chạy khi tab đang ở bảng Campaigns cấp tài khoản (URL `/aw/campaigns` không có `campaignId`). Ở màn khác: báo `Hãy mở bảng Campaigns của tài khoản rồi chạy lại.`
- Với mỗi hàng: tên campaign, **Campaign ID** (từ `campaignId=` trong link tên campaign; nếu bảng có cột `Campaign ID` thì đối chiếu cho khớp), **loại** (cột `Campaign type`), trạng thái (cột `Campaign status` / `Status`).
- Bảng thiếu cột `Campaign type`: không đoán; báo `Hãy thêm cột Campaign type vào bảng (Columns → Attributes).` Thiếu được ID của một hàng: bỏ hàng đó và liệt kê trong cảnh báo.
- **Đọc hết mọi hàng, kể cả hàng chưa hiện**: bảng Google tải dần khi cuộn và có phân trang. Tool cuộn hết bảng và lật qua mọi trang (chỉ bấm nút chuyển trang), đếm số hàng đọc được so với tổng Google hiển thị (ví dụ `1 - 50 of 107`). Lệch số: dừng, không chụp thiếu.
- Bỏ các dòng tổng (`Total: …`) và hàng không phải campaign.
- Tôn trọng bộ lọc người dùng đã đặt trên bảng: chỉ lấy những gì bảng đang hiển thị; sau đó mới áp ô tick loại và ô "chỉ Enabled" của tool.

**b. Xuống cấp dưới khi có tick Ad group / Ad**: tool tự mở danh sách bên trong từng campaign đã chọn và đọc tiếp theo cùng cách:
- Ad group: bảng Ad groups của campaign (`/aw/adgroups?campaignId=<id>`, dạng link cần xác nhận lần chạy đầu) → tên, Ad group ID (từ link), trạng thái.
- Ad: bảng Ads của ad group (`/aw/ads?campaignId=<id>&adGroupId=<id>`, đã xác nhận) → Ad ID, loại ad, trạng thái.
- Không tick cấp dưới thì không mở các bảng này.

**c. Xem trước rồi mới chụp**: sau khi quét, Side Panel hiện cây giống khi import file (`Đọc từ bảng: 12 Campaign (SEM 7 · Video 3 · Demand Gen 2)`) để người dùng bỏ tick bớt, rồi bấm chụp. Có tùy chọn `☐ Chụp luôn sau khi quét` để chạy thẳng không cần dừng xem.

Sau khi có cây (từ bảng hoặc từ file), mọi bước sau (lọc loại × cấp, mở theo ID, bấm Settings, chụp, báo cáo) dùng chung một luồng.

## 1. Định dạng report — cách phụ (đã kiểm tra trên file thật 17/12/2026)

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

**a. Nguồn danh sách** — nút chính `Quét bảng Campaigns đang mở` (mục 0); nút phụ `Import report` chọn nhiều `.xlsx`. Sau khi đọc: `Đã dựng cây: 10 Campaign, 32 Ad group, 449 Ad (SEM 4 · Video 2 · Demand Gen 3 · PMax 1)`.

**b. Loại campaign cần chụp** — ô tick, mỗi ô ghi số campaign đọc được:
`☑ SEM (4)  ☐ Video (2)  ☐ Demand Gen (3)  ☐ Display (0)  ☐ PMax (1)`
- Loại có 0 campaign: ô bị mờ.
- Giai đoạn 1: chỉ SEM chụp được; các ô khác hiện nhãn `(sắp có)` và không tick được.
- Mặc định: tick tất cả loại đang hỗ trợ có campaign.

**c. Cấp cần chụp** — giống Meta, dùng lại kiểu `level-check` đang có:
`☑ Ảnh Campaign  ☑ Ảnh Ad group  ☑ Ảnh Ad  ☑ Preview Ad`

**d. Trạng thái** — `☑ Chỉ chụp mục đang chạy (Enabled)`, mặc định bật.
Bật: chỉ giữ Campaign Enabled → Ad group Enabled → Ad Enabled (cả cha phải Enabled). Tắt: lấy Enabled + Paused. Removed không bao giờ lấy.

**Quy tắc kết hợp:** job = (loại được tick) × (cấp được tick).
- Tick nhiều loại thì chụp tất cả loại đó; tick nhiều cấp thì chụp tất cả cấp đó.
- Ví dụ tick SEM + Video và Campaign + Ad: chụp màn Campaign và từng Ad của mọi campaign SEM và Video; không chụp màn Ad group.
- Bỏ tick một cấp: cấp đó không được mở hay tìm, nhưng vẫn giữ trong cây và báo cáo để thấy quan hệ cha – con (giống `navigationTree` của Meta).
- Không có loại hoặc không có cấp nào được tick: báo `Hãy chọn ít nhất một loại campaign và một cấp.`, không chạy.

**e. Cây kết quả** — dùng lại cách hiển thị cây import của Meta; mỗi campaign có nhãn loại (`SEM`, `Video`…). Người dùng bỏ tick được từng Campaign / Ad group / Ad trong cây.
Số job dự kiến hiện ngay trên nút chạy, ví dụ `Bắt đầu (4 Campaign · 27 Ad group · 324 Ad)`.

Lưu lựa chọn loại/cấp/trạng thái vào storage như các tùy chọn khác. Không lưu nội dung report vào `chrome.storage.sync` (quá lớn); dùng `chrome.storage.local` như cây Meta.

## 4. Mở từng màn theo ID

- Mỗi job mang `campaignId`, `adGroupId`, `adId` (nếu có) và tên.
- Tool tự tạo link `https://ads.google.com/aw/...` từ ID, giữ các tham số tài khoản (`ocid`, `__u`, `__c`… nếu có) lấy từ URL tab đang mở. Dùng lại `openGoogleCapturePage`.
- Gom việc tạo link vào **một hàm duy nhất** để sửa một chỗ. Không đoán link rồi phát hành khi chưa có URL thật.
- Đã xác nhận từ URL thật (17/12/2026):
  - Tham số tài khoản có trên mọi link: `ocid`, `euid`, `__u`, `uscid`, `__c`, `authuser`. Copy nguyên từ URL tab đang mở, không tự tạo.
  - Danh sách Ads của một ad group: `/aw/ads?campaignId=<Campaign ID>&adGroupId=<Ad group ID>&ocid=<ocid>` (+ các tham số tài khoản).
  - Màn sửa ad Demand Gen: `/aw/campaigns/edit/demandgen?campaignId=<id>&adGroupId=<id>&deepLink={"2":"<Ad group ID>","3":"<Ad ID>","4":2}` (deepLink được URL-encode). Đây là **màn Edit**: chỉ được xem, tuyệt đối không bấm Save/Publish; rời trang không lưu.
  - `/aw/campaigns` và `/aw/adgroups` là bảng danh sách toàn tài khoản; `tableState` chỉ lưu cột, sắp xếp và khoảng ngày của bảng, không phải ID. Không dùng chúng để mở một mục cụ thể.
  - Vào bên trong một campaign: `/aw/campaigns?campaignId=<Campaign ID>&ocid=<ocid>` (+ tham số tài khoản; link thật còn có `workspaceId`, `ascid`).
  - **Màn Settings không có URL riêng**: bấm Settings ở menu trái thì URL không đổi (người dùng đã thử 17/12/2026).
- Cách mở màn Settings (Campaign và Ad group): mở link có ID ở trên, chờ trang ổn định, rồi **tool tự bấm mục `Settings` trong menu điều hướng bên trái** (khớp chữ `Settings` hoặc `Cài đặt`, chỉ tìm trong vùng menu điều hướng, không bấm nút nào trong nội dung). Sau đó chờ màn Settings tải xong và xác minh tên campaign/ad group như bên dưới rồi mới chụp. Không thấy đúng một mục Settings trong menu: dừng với lỗi rõ ràng, không đoán.
  - Ad group: mở `/aw/adgroups?campaignId=<id>&adGroupId=<id>&ocid=<ocid>` rồi bấm Settings như trên. **Dạng link này chưa xác nhận**; nếu sau khi mở, URL không còn giữ `adGroupId` hoặc tên ad group không khớp thì dừng (không chụp nhầm), báo để cập nhật spec.
- Mở một ad RSA: mở danh sách Ads của ad group (link đã xác nhận), tìm đúng hàng có Ad ID cần chụp (đọc từ link/thuộc tính của hàng, cách đọc phải kiểm tra trên DOM thật), rồi mở màn xem/sửa của ad đó. Màn sửa ad Search chưa có URL thật; nếu Google dùng `deepLink` như Demand Gen thì có thể mở thẳng, nhưng phải xác nhận trên tài khoản thật trước.
- Mọi cú bấm của tool chỉ là điều hướng (menu trái, mở ad để xem). Không bấm Save, Publish, Apply, Pause, Remove, Edit trong nội dung.
- Sau khi mở, `google-content.js` phải xác minh trước khi chụp:
  - URL cuối cùng vẫn chứa đúng ID cần mở (Google không chuyển sang màn khác hoặc trang đăng nhập).
  - Tên Campaign / Ad group hiện trên màn (breadcrumb hoặc tiêu đề) khớp chính xác với tên trong report.
  - Sai tên/ID: dừng job với lỗi `Google mở <cấp> khác với report: đang thấy "<tên>", cần "<tên>" (ID <id>). Tool dừng để tránh chụp nhầm.`
- Kiểm tra tài khoản: report không có Customer ID. Trước lượt chụp đầu, mở campaign đầu tiên theo ID; nếu Google báo không tìm thấy hoặc tên không khớp thì dừng toàn bộ với lỗi `Report có thể thuộc tài khoản khác với tab đang mở.`

## 5. Chế độ SEM — màn chụp

| Cấp | Màn chụp | Đặt tên ảnh |
|---|---|---|
| Campaign | Màn **Settings** của campaign (toàn bộ, chụp cuộn dài như hiện tại) | `SEM_<Campaign>_Campaign` |
| Ad group | Màn **Settings** của ad group | `SEM_<Campaign>_<Adgroup>_Adgroup` |
| Ad | Màn **chi tiết / preview** của từng ad RSA (headline, description, ghim, path, Final URL, ad strength) | `SEM_<Campaign>_<Adgroup>_Ad<NN>` |

- Ad không có tên: đánh số `Ad01, Ad02…` theo thứ tự `Ad ID` tăng dần trong ad group, để lần chạy lại cho cùng số.
- **Ad được xác định bằng `Ad ID`**, không theo vị trí trên màn hình và không theo headline. Mở được ad nhưng không xác minh được Ad ID: dừng job.
- **Preview Ad (SEM):** Google không có link chia sẻ cho RSA. Khi tick Preview, chụp khung preview của ad thành ảnh riêng, upload như ảnh thường, ghi nhãn `Preview (ảnh)`.
- Chỉ đọc: chỉ bấm các nút mở xem (mở ad, mở preview, mở rộng mục thu gọn). Không bấm Save, Apply, Edit, Remove, Pause, Enable; vẫn chặn nhập liệu như `google-content.js` hiện tại.

## 6. Kết quả, Copy, checkpoint

- Báo cáo Copy giữ cấu trúc cây như Meta, có thêm nhãn loại: `[SEM] Campaign …`, `  Ad group …`, `    Ad01 (Ad ID …) — link ảnh — Preview (ảnh): link`.
- Mỗi ad ghi kèm `Ad ID` và `Final URL` rút gọn để người nhận đối chiếu.
- Checkpoint/Resume dùng chung cơ chế hiện có; `fingerprint` gồm danh sách ID job đã chọn, để đổi report hoặc đổi lựa chọn thì không resume nhầm.
- Retry: lỗi lệch ID/tên/tài khoản **không** retry 3 lần (kết quả không đổi), báo ngay. Lỗi tải chậm/chuyển màn vẫn retry như cũ.

## Kiểm thử

- Fixture HTML giả của bảng Campaigns / Ad groups / Ads: đọc tên, ID từ link, loại, trạng thái; bảng tải dần khi cuộn; nhiều trang; thiếu cột Campaign type; hàng không có ID; dòng Total; số hàng đọc được lệch tổng thì dừng.

- Fixture giả (không dùng dữ liệu khách hàng) cho 3 report, cùng cấu trúc file thật: 2 dòng đầu, tiêu đề dòng 3, `--`, ID dạng chuỗi, `Campaign type` gồm `Search`, `In-stream video`, `Demand Gen`, `Performance Max` và một giá trị lạ.
- Test đọc file: nhận đúng loại file theo cột; chỉ Ad report vẫn dựng đủ cây; thứ tự file bất kỳ; Ad group report không có `Campaign type` vẫn được phân loại; con mồ côi có cảnh báo; ID dài không mất chữ số.
- Test lọc: mọi tổ hợp loại × cấp (gồm tick 2 loại + 2 cấp); bỏ tick cấp giữa vẫn giữ quan hệ; "chỉ Enabled" loại đúng mục có cha Paused; Removed luôn bị loại; không tick gì thì báo lỗi.
- Test job: đánh số Ad ổn định theo Ad ID; tên file; lỗi lệch ID/tên không retry.
- Test hồi quy Meta trong `tests/check.js` vẫn xanh.
- Kiểm tra thực tế trên Google Ads nếu truy cập được; ghi rõ phần nào chỉ mô phỏng.

## Giới hạn

- Luôn: xác minh ID và tên trước khi chụp; giữ dữ liệu người dùng cục bộ; chạy toàn bộ test.
- Hỏi trước: thêm quyền, thêm thư viện, dùng Google Ads API.
- Không bao giờ: sửa/pause/xóa quảng cáo; chọn mục gần đúng khi không khớp ID; commit file report thật của khách hàng vào repo.

## Giai đoạn sau (chưa làm trong spec này)

| Chế độ | Cấp | Preview |
|---|---|---|
| Video | Campaign, Ad group (targeting), từng video ad | link YouTube từ cột `Video` của Ad report (đã có sẵn `https://www.youtube.com/watch?v=…`) |
| Demand Gen | Campaign, Ad group (channels, audience, location), từng ad | đặt tên ảnh bằng cột `Ad name`; preview chụp ảnh (chưa xác nhận có nút Share) |
| Display | Campaign, Ad group (targeting), từng ad | chụp ảnh preview |
| PMax | Campaign, **Asset group** (cần thêm Asset group report) | link Share của asset group |

## Câu hỏi còn mở

1. Màn Settings không có URL riêng nên tool tự bấm Settings ở menu trái (mục 4). Còn cần xác nhận trên tài khoản thật: link vào một ad group (`/aw/adgroups?campaignId=…&adGroupId=…`) và cách mở màn xem/sửa một ad RSA từ Ad ID.
2. Ảnh chụp màn chi tiết/preview một ad RSA: tool đọc `Ad ID` từ đâu trên màn đó.
3. Giao diện Google Ads của người dùng là tiếng Anh hay tiếng Việt (ảnh hưởng nhận diện tên trên màn hình, không ảnh hưởng report vì cột report đã kiểm tra là tiếng Anh).
