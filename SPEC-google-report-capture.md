# Spec: google-report-capture

## Mục tiêu

Chụp Google Ads hàng loạt từ **file report** tải trên web Google Ads (Campaign / Ad group / Ad report).
Report cho tool tên + ID của từng Campaign / Ad group / Ad. Với mỗi mục, tool **gõ tên vào ô tìm kiếm/lọc của bảng Google Ads**,
bấm vào kết quả, **kiểm tra ID trên URL khớp ID trong report**, bấm Settings, chụp, rồi quay lại bảng, lọc tên tiếp theo.
Giống cách tool đang làm bên Meta: tìm theo tên, xác minh bằng ID.
Người dùng tick **loại campaign** và **cấp** cần chụp, giống cách tick cấp khi chụp Meta. Không bao giờ sửa quảng cáo.

Giai đoạn 1 (spec này): import report, chọn loại + cấp, chụp **SEM (Search)** đầy đủ tới từng ad RSA.
Các loại khác đã được đọc, phân loại và hiện trên giao diện, nhưng chế độ chụp riêng làm ở giai đoạn sau (xem cuối spec).

## Công nghệ và cấu trúc

Chrome extension Manifest V3, JavaScript thuần, không thêm thư viện, không thêm quyền.
- `xlsx-parser.js`: giữ nguyên; đã đọc được report Google (đã thử với file thật).
- `popup.js`, `popup.html`: nhận file Google, dựng cây, ô tick loại campaign và cấp.
- `background.js`: thay `googleCaptureJobs` (danh sách `Tên | URL` nhập tay) bằng job dựng từ cây report; vẫn giữ chế độ nhập tay cũ làm dự phòng.
- `google-content.js`: lọc bảng theo tên, bấm vào mục, đọc ID trên URL, xoá bộ lọc đã thêm; bấm Settings; xác minh màn đang mở đúng ID/tên trước khi chụp; liệt kê và mở từng ad trong ad group.
- `tests/`: fixture report giả + test hồi quy.

## Lệnh kiểm tra

`node tests/check.js`; `node --check` cho mọi file JS đã sửa. Không có bước build.
Kiểm tra thực tế: Reload extension, F5 tab Google Ads, mở bảng Campaigns, import 3 report, chạy thử với 1–2 campaign SEM; kiểm tra bảng không còn bộ lọc của tool sau khi chạy.

## Quy ước code

Giữ helper, kiểu đặt tên, định dạng hai khoảng trắng và thông báo lỗi tiếng Việt như hiện có.
Không đổi luồng Meta. Version tăng đồng bộ ở `manifest.json`, `google-content.js` (`MAC_CAPTURE_INIT`) và kiểm tra version trong `background.js`.

## 0. Luồng chạy (tóm tắt)

1. Người dùng mở bảng **Campaigns** cấp tài khoản (`/aw/campaigns`), import report, tick loại + cấp, bấm **Bắt đầu**.
2. Với mỗi Campaign được chọn: lọc bảng Campaigns theo tên → bấm tên campaign → URL phải có đúng `campaignId=<ID report>` → bấm **Settings** ở menu trái → chụp.
3. Nếu tick Ad group: trong campaign đó, mở bảng **Ad groups** → lọc theo tên ad group → bấm vào → URL phải có đúng `adGroupId=<ID report>` → bấm **Settings** → chụp.
4. Nếu tick Ad: mở bảng **Ads** của ad group (`/aw/ads?campaignId=…&adGroupId=…`, đã xác nhận) → tìm hàng có đúng Ad ID → mở ad → chụp.
5. **Quay lại** bảng của cấp trên, **xoá bộ lọc vừa thêm**, lọc mục tiếp theo. Hết danh sách: xoá mọi bộ lọc tool đã thêm, để bảng của người dùng trở lại như trước khi chạy.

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
Bật: chỉ giữ Campaign Enabled → Ad group Enabled → Ad Enabled (cả cha phải Enabled). Tắt: lấy Enabled + Paused. Removed không bao giờ lấy.

**Quy tắc kết hợp:** job = (loại được tick) × (cấp được tick).
- Tick nhiều loại thì chụp tất cả loại đó; tick nhiều cấp thì chụp tất cả cấp đó.
- Ví dụ tick SEM + Video và Campaign + Ad: chụp màn Campaign và từng Ad của mọi campaign SEM và Video; không chụp màn Ad group.
- Bỏ tick một cấp: cấp đó không được mở hay tìm, nhưng vẫn giữ trong cây và báo cáo để thấy quan hệ cha – con (giống `navigationTree` của Meta).
- Không có loại hoặc không có cấp nào được tick: báo `Hãy chọn ít nhất một loại campaign và một cấp.`, không chạy.

**e. Cây kết quả** — dùng lại cách hiển thị cây import của Meta; mỗi campaign có nhãn loại (`SEM`, `Video`…). Người dùng bỏ tick được từng Campaign / Ad group / Ad trong cây.
Số job dự kiến hiện ngay trên nút chạy, ví dụ `Bắt đầu (4 Campaign · 27 Ad group · 324 Ad)`.

Lưu lựa chọn loại/cấp/trạng thái vào storage như các tùy chọn khác. Không lưu nội dung report vào `chrome.storage.sync` (quá lớn); dùng `chrome.storage.local` như cây Meta.

## 4. Tìm theo tên trên Google Ads, xác minh bằng ID

**a. Tìm và mở một mục (Campaign / Ad group)**
- Mỗi job mang tên + `campaignId`, `adGroupId`, `adId` (nếu có) từ report.
- Tool gõ **tên chính xác** của mục vào ô tìm kiếm/lọc **của bảng** (bảng Campaigns, hoặc bảng Ad groups bên trong campaign), nhấn Enter, chờ bảng tải ổn định.
  Vị trí ô lọc phải xác định trên giao diện thật; chỉ được gõ vào ô lọc của bảng, **không bao giờ gõ vào ô thiết lập** (tên, ngân sách…), giống quy tắc `entity-navigation` của Meta.
- Trong kết quả, chỉ nhận hàng có tên **trùng khớp hoàn toàn** (lọc "chứa" có thể trả về nhiều hàng). Ưu tiên hàng mà link chứa đúng ID cần tìm.
  - Không có hàng nào: báo `Không tìm thấy <cấp> "<tên>" trên Google Ads. Report có thể cũ hoặc khác tài khoản.`
  - Nhiều hàng trùng tên mà không phân biệt được bằng ID: dừng, không chọn bừa.
- Bấm vào tên của hàng đó (chỉ bấm link tên). Sau khi trang chuyển: **URL phải chứa đúng `campaignId=<ID report>`** (Ad group: cả `adGroupId=<ID report>`). Lệch ID: dừng job với lỗi `Tên khớp nhưng ID trên Google (<id URL>) khác ID trong report (<id>). Tool dừng để tránh chụp nhầm.` — lỗi này **không retry 3 lần**.
- Rồi bấm Settings như dưới, chụp.

**b. Quay lại và lọc mục tiếp theo**
- Quay lại bảng của cấp trên (nút Back của trình duyệt hoặc mở lại URL bảng đã lưu lúc bắt đầu), **xoá bộ lọc tên vừa thêm**, rồi lọc tên tiếp theo.
- Google Ads **lưu bộ lọc bảng cho người dùng**, nên tool phải ghi lại các bộ lọc có sẵn lúc bắt đầu và khi kết thúc (kể cả khi Stop hoặc lỗi) chỉ xoá những bộ lọc **tool đã thêm**, không xoá bộ lọc của người dùng.
- Nhiều campaign liên tiếp: có thể lọc một lần cho mỗi tên; không cần tải lại cả trang nếu bảng đã sẵn sàng.

**c. Tham khảo URL đã xác nhận (17/12/2026)**
- Tham số tài khoản có trên mọi link: `ocid`, `euid`, `__u`, `uscid`, `__c`, `authuser` (thêm `workspaceId`, `ascid` ở một số màn). Không tự tạo; dùng giá trị trên tab.
- Bảng Campaigns toàn tài khoản: `/aw/campaigns?ocid=…`. Bảng Ad groups toàn tài khoản: `/aw/adgroups?ocid=…`. `tableState` chỉ lưu cột/sắp xếp/khoảng ngày.
- Bên trong một campaign: `/aw/campaigns?campaignId=<id>&ocid=…`.
- Bảng Ads của một ad group: `/aw/ads?campaignId=<id>&adGroupId=<id>&ocid=…`.
- Màn sửa ad Demand Gen: `/aw/campaigns/edit/demandgen?campaignId=<id>&adGroupId=<id>&deepLink={"2":"<Ad group ID>","3":"<Ad ID>","4":2}` — màn **Edit**: chỉ xem, không bấm Save/Publish.
- **Màn Settings không có URL riêng**: bấm Settings ở menu trái thì URL không đổi.

**d. Bấm Settings** (Campaign và Ad group): sau khi đã vào đúng mục và xác minh ID, **tool tự bấm mục `Settings` trong menu điều hướng bên trái** (khớp chữ `Settings` hoặc `Cài đặt`, chỉ tìm trong vùng menu điều hướng, không bấm nút nào trong nội dung). Sau đó chờ màn Settings tải xong và xác minh tên campaign/ad group như bên dưới rồi mới chụp. Không thấy đúng một mục Settings trong menu: dừng với lỗi rõ ràng, không đoán.

**e. Mở một ad RSA**: mở danh sách Ads của ad group (link đã xác nhận), tìm đúng hàng có Ad ID cần chụp (đọc từ link/thuộc tính của hàng, cách đọc phải kiểm tra trên DOM thật), rồi mở màn xem/sửa của ad đó. Màn sửa ad Search chưa có URL thật; nếu Google dùng `deepLink` như Demand Gen thì có thể mở thẳng, nhưng phải xác nhận trên tài khoản thật trước.

- Mọi cú bấm của tool chỉ là điều hướng (menu trái, mở ad để xem). Không bấm Save, Publish, Apply, Pause, Remove, Edit trong nội dung.

**f. Xác minh trước khi chụp** (`google-content.js`):
  - URL cuối cùng vẫn chứa đúng ID cần mở (Google không chuyển sang màn khác hoặc trang đăng nhập).
  - Tên Campaign / Ad group hiện trên màn (breadcrumb hoặc tiêu đề) khớp chính xác với tên trong report.
  - Sai tên/ID: dừng job với lỗi `Google mở <cấp> khác với report: đang thấy "<tên>", cần "<tên>" (ID <id>). Tool dừng để tránh chụp nhầm.`
- Kiểm tra tài khoản: report không có Customer ID. Campaign đầu tiên không tìm thấy, hoặc tìm thấy nhưng lệch ID: dừng toàn bộ với lỗi `Report có thể thuộc tài khoản khác với tab đang mở.`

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

- Fixture HTML giả của bảng Campaigns / Ad groups / Ads: lọc theo tên trả về 0 / 1 / nhiều hàng; tên gần giống (chứa) không được chọn; URL sau khi bấm lệch ID thì dừng không retry; chỉ gõ vào ô lọc của bảng; sau khi chạy (cả khi Stop/lỗi) bộ lọc của tool bị xoá, bộ lọc có sẵn của người dùng còn nguyên.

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

1. Cần xác nhận trên giao diện thật: vị trí ô tìm kiếm/lọc của bảng Campaigns và Ad groups, cách Google hiển thị và xoá bộ lọc, và cách mở màn xem/sửa một ad RSA từ Ad ID.
2. Ảnh chụp màn chi tiết/preview một ad RSA: tool đọc `Ad ID` từ đâu trên màn đó.
3. Giao diện Google Ads của người dùng là tiếng Anh hay tiếng Việt (ảnh hưởng nhận diện tên trên màn hình, không ảnh hưởng report vì cột report đã kiểm tra là tiếng Anh).
