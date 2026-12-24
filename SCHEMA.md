# EC-DR 資料庫結構（Schema）— 唯一真相來源

> 這份文件定義資料庫的「不變地基」。**版面、UI、流程可以隨時改，但欄位結構以此為準。**
> 任何程式寫入都必須符合這裡的定義；新增欄位要先更新這份文件並升版 `schemaVersion`。

- 資料庫：Firebase Firestore（專案 `ec-dr-21416`）
- 目前版本：**schemaVersion = 16**（v138：新增 `products`／`matches` 兩個集合，見下方 5.／6.）
- 時間格式：日期 `YYYY-MM-DD`；時間戳 ISO 字串（台灣 UTC+8，例 `2026-06-10T09:30:00`）；時段 `HH:MM`

---

## 1. `videos/{id}` — 影片任務（一支毛片 → 剪輯 → 上片）

文件 ID = `V` + 時間戳(base36) + 3 碼亂數，例 `Vm3x9k2p7q`（**v71 起**）。
舊資料的 `V001`、`V002` 保持不動，兩種格式並存。

> **為什麼不用遞增流水號**：舊版是「掃自己這台看到的最大編號 +1」。兩個人幾乎同時新增，
> 兩邊會算出同一個 ID，後寫的那筆用 `set` 整份覆蓋前一筆 → **先建的影片無聲消失**；
> 也會撞到回收桶裡（已軟刪除、不在同步清單內）的舊編號。改成各自產生、永不重複。

| 欄位 | 型別 | 中文 | 說明 |
|---|---|---|---|
| `id` | string | 系統編號 | 與文件 ID 相同；新資料為 `V`+時間戳+亂數，舊資料為 `V001` |
| `code` | string | 影片編號 | **人看的編號**：民國年＋月日（7 碼）＋當日序號（3 碼），例 `1150728001`。新增時自動產生（含回收桶一起算序號，不會重覆）；舊資料若為空則退回取 `id` 數字（V001→001） |
| `name` | string | 影片貼文文案 | 對外顯示片名以此為主；不填則同 `rawName` |
| `rawName` | string | 原始片名 | 毛片名稱／素材說明 |
| `finalTitle` | string | 影片最終標題 | 成片實際用的標題；選填，進「剪輯中」之後才能填；所有片名搜尋都搜得到 |
| `readyMade` | string | 成品直接建檔 | 例 `"Jessica"`：設計師做好、審過的成片，建檔即「已完成＋審片通過」，帶同名標籤；沒有這個欄位＝一般流程 |
| `videoCopy` | string | 影片文案 | 新增影片時輸入 |
| `tags` | string[] | 標籤 | 由 `settings.videoTags` 選；寵粉/代理/流量/帶貨/家庭/理財/投資/教育/個人成長 |
| `subTag` | string | 子標籤 | = `tags[0]`，相容舊資料用 |
| `mainType` | string | 主類別 | `流量型`／`帶貨型`／`寵粉`，由標籤推導，**排程分類用** |
| `source` | string | 片源 | `老闆自拍`／`外部公司`（`settings.sources`） |
| `stage` | string | 階段 | `待處理`→`剪輯中`→`已完成`→`已上片`。畫面上另有虛擬階段「**待審核**」，三個條件同時成立才算：①`stage:已完成` ②`reviewStatus` 空 ③`publishedLink` 空（有上傳網址＝早就上片，不用審），且 `finishedAt` ≥ `settings.reviewSince`（流程上線日，舊片不回溯） |
| `editor` | string | 剪輯人員 | 成員名字（對應 `users`） |
| `assignedTo` | string | 指派對象 | 管理員把待剪毛片指派給的成員名字（只分配、不計時；空＝公用待剪池）。員工認領後才開始計時。**⚠️ 在版本殼上這個欄位存的是「誰建立的」而不是指派**（見 `chNewVersion`），所以指派鎖只套源片 |
| `claimedBy` | string | 認領人 | 拉下來剪的人 |
| `claimedAt` | string(ISO) | 認領時間 | |
| `finishedAt` | string(ISO) | 完成時間 | 完成上架的時間（排序、KPI 用） |
| `updatedAt` | string(ISO) | 最後更新 | 任何欄位異動時間（影片庫「最後更新日」、排序用） |
| `createdBy` | string | 建立者 | 建立這筆影片/二創殼的成員（2026-07 起新資料自動記；池列/chip/檢視視窗顯示） |
| `createdAt` | string(ISO) | 建立時間 | 同上 |
| `durationMin` | number\|null | 剪輯耗時 | 分鐘（認領→完成） |
| `scheduledDate` | string\|null | 預排上片日期 | `YYYY-MM-DD` |
| `publishTime` | string | 預排上片時間 | `HH:MM`（10:00/12:00/16:00） |
| `platforms` | string[] | 投放平台 | 對應 `settings.postPlatforms[].name` |
| `products` | object[] | 商品（最多 4 個） | 每筆 `{name, price, salePrice}`；`price`＝原價、`salePrice`＝售價（寵粉價，選填），皆手動輸入。只有源片（台灣中文版）可編輯；海外/蝦皮二創版的編輯畫面只唯讀顯示（依 `settings.exchangeRates` 即時換算幣別），不能改 |
| `productUrl` | string | 商品頁網址 | 導購連結基底（+ `?utm_source=平台`） |
| `driveFolder` | string | 存檔位置 | 雲端備份連結（同一支重播都一樣） |
| `refLink` | string | 參考來源網址（選填，v93） | 這支的靈感／參考影片是哪來的。影片詳情裡顯示成「參考來源 → 開啟參考來源」，點了開新分頁（`rel=noopener`） |
| `cover` | string | 封面圖網址（選填，v95） | Firebase Storage 的下載網址，檔案固定在 `covers/<影片id>.jpg`（一支一張，重傳直接蓋掉）。空字串＝沒有封面。詳見下面「影片封面圖」 |
| `publishedLink` | string | 上傳連結 | 社群貼文網址 |
| `socialLink` | string | 社群預排連結 | 排程工具／預約貼文（選填） |
| `note` | string | 備註 | 補充說明（整併自舊 Google 試算表） |
| `usageHistory` | object[] | 重播紀錄 | 每筆 `{date, link, drive, time, by, at}` |
| `totalUsed` | number | 重播次數 | |
| `locked` | boolean | 鎖定 | 完成上架後鎖定 |
| `published` | boolean | 已上架 | 完成確認旗標 |
| `backupDone` | boolean | 已備份 | 完成確認旗標 |
| `socialScheduled` | boolean | 已預排 | 完成確認旗標 |
| `reviewStatus` | string | 審核狀態 | Regina／管理員審片：``＝等審／`通過`／`退回`。剪輯完成後等審，通過後剪輯才上傳雲端補連結；剪輯的上班計畫有「審片進度」卡追蹤三種狀態。**⚠️ 剪輯自己也能標「通過」**（`editorMarkReviewed`，設計上是「Regina 口頭說 OK，剪輯自己按」），寫進來的值跟 Regina 按的一模一樣 —— 要分辨只能看 `reviewedBy`，所以畫面上一律把它寫出來（見下方 v128） |
| `reviewNote` | string | 退回原因 | 退回時填，剪輯端會看到 |
| `reviewedBy` | string | 審核人 | |
| `reviewedAt` | string(ISO) | 審核時間 | |
| `reviewAck` | boolean | 已審過通知收起 | 剪輯在審片進度卡按「知道了」收起已審過通知（連結補齊後才能收；審過 7 天自動不顯示） |
| `deleted` | boolean | 軟刪除 | true＝在回收桶（畫面一律隱藏，僅管理員回收桶可見、可復原）。**全員都可刪**（2026-07 起）：任何角色在影片視窗按刪除→進回收桶並記 `deletedBy`；救回／永久刪除只有管理員能做 |
| `deletedBy` | string | 刪除者 | 成員名字 |
| `deletedAt` | string(ISO) | 刪除時間 | |
| `metrics` | object[] | 平台成效 | 後端以**文案**比對平台貼文後自動填（v198，`tools/meta_sync.py`）；每筆 `{platform, account, views, likes, comments, shares, at, postId, postAt, link}`。`at`＝抓取時間、`postAt`＝發文時間、`postId`＝平台那則的 id（同一支片在同一個帳號重播兩次＝兩則不同貼文、兩列，用 `postId` 當 key 才不會互相蓋掉） |
| `metricsAt` | string(ISO) | 成效更新時間 | 後端最後一次寫入的時間 |
| `metricsHist` | object[] | 成效快照（v201） | 每筆 `{postId, d, views, comments}`；`d`＝抓取日。`metrics` 只留每則貼文的**最新**累計，這裡才留得住「上片後第 N 天是多少」—— 沒有它，二創跟原片只能拿「30 天」去比「半年」。上片超過 35 天不再記，一則最多 15 個點。詳見下方「二創流程」 |
| `ads` | object[] | 廣告花費（v214） | `tools/ads_sync.py` 自動填（老闆選 A：系統自己去跟 Meta 要）。每筆 `{adId, name, status, postId, spend, impressions, reach, clicks, purchases, since, until, at}`，一列＝**一則廣告在一個區間**；同一則同區間只留最新。廣告→貼文靠 Meta 的 `effective_object_story_id`／`effective_instagram_media_id`，貼文→影片靠 `metrics[].postId`，**兩步都是平台給的 id，不猜**；同一則貼文掛在兩支片上就兩支都不給。`clicks` 用 `inline_link_clicks`（點連結，不是點圖）。⚠️ 只有「花了多少」，「賺回多少」要等 Shopline 訂單對回來 |
| `adsAt` | string(ISO) | 廣告花費更新時間 | 後端最後一次寫入的時間 |
| `locale` | string | 語言別 | `""`＝台灣中文源片（預設）；`"en"`／`"th"`＝英／泰在地化二創版（海外剪輯做）。馬來西亞已改走 `channel:"ms"`（台灣區，schemaVersion 14 起；既有 `locale:"ms"` 資料已遷移） |
| `sourceVideoId` | string | 來源片 | 在地化版本指回台灣源片的 `id`；源片本身為 `""`（同一源片同語言可有多支＝不同帳號/成片） |
| `account` | string | 上傳帳號 | 在地化版本上傳的海外 TikTok 帳號名（取自 `settings.intlAccounts`）；每支＝一個帳號一個成片 |
| `nameEn` | string | 英文片名（源片） | 全庫已批次翻譯填入（2026-07）；海外視角在中文標題下顯示英文小字，新片仍可由管理員/經理人補填 |
| `videoCopyEn` | string | 英文文案（源片） | 有 `videoCopy` 的源片已批次翻譯填入（2026-07）；海外視角在文案下顯示英文翻譯 |
| `channel` | string | 二創平台別 | `""`＝一般（源片本身）；`"shopee"`＝蝦皮二創版（同語言、換平台）；`"ms"`＝馬來西亞二創版（翻馬來文重剪，比照蝦皮流程、價格換 MYR）；`"remake"`＝**二創**（同語言同平台，原片再剪一次，v201，見下方「二創流程」）。跟 `locale` 是平行的兩種衍生方式 |
| `brand` | string | 公司／品牌（v131） | `""`＝第一家（原本的泰熙爾札娜，既有資料全部天生屬於它，**一筆都不用搬**）；其餘為 `settings.brands[].id`。**同一批剪輯服務多家公司**：人、出勤、交辦、訊息共用（一天只上一次班），分開的只有影片庫、月排程、待認領、毛片庫存、指派、成效 |
| `origLang` | string | 一創語言（原本） | 只對一創原本（`locale=""` 且 `channel=""`）有意義：`""`＝中文（預設）、`"th"`泰、`"en"`英、`"my"`馬來。影片庫用「原本語言」選單分庫檢視（schemaVersion 15 起）。v122 起清單列不再標語言徽章 —— 下拉一次只顯示一種語言，每列再標一次是重複；語言只寫在單支影片的視窗裡 |

> **平台成效串接（v198，程式已寫好、等權杖）**：`tools/meta_sync.py` 跑在 Mac mini 上（跟每日備份同一台），
> 用 Meta Graph API 抓 FB 粉專／IG 各帳號的貼文，比對回本集合，寫入 `metrics`/`metricsAt`，
> 順便把空的 `publishedLink` 補回去。前端只讀 Firestore 顯示。
>
> ⚠️ 比對用的是**文案**（`videoCopy`），不是影片標題。原本規劃寫「貼文標題＝影片 `name`」——
> 那行不通：`name` 是內部檔名（「0819 黃鐵礦帶財」），平台貼文上根本沒有這串字。
> 兩邊真正都有的只有文案。做法與實測數字見 `tools/meta_match.py`，測試在 `tests/meta-match.py`。
>
> 帳號粉絲數、「本週」差值需要每天存快照（官方 API 只給當下數字），另存 `channelStats/{yyyy-mm-dd}`（待實作）。

> **跨語言二創（海外英文版）**：海外剪輯（`users.role="intl"`，全英文介面）在影片庫挑台灣**已完成**源片，
> 建立一筆 `locale:"en"`、`sourceVideoId` 指回源片的**衍生影片**，翻譯重剪後填回 `driveFolder`（英文版存檔）、
> `publishedLink`（上傳連結）、`platforms`（海外 TikTok 帳號），走既有認領/完成流程。源片視窗「各語言版本」卡
> 以 `sourceVideoId` 反查，中英一起看；成效（`metrics`）待後端接入後自動並列。本階段**不做成效追蹤**。

> **蝦皮／馬來二創（台灣區換平台）**：跟海外二創同一套邏輯，差別是**換平台**——不開新角色，掛在既有
> `users.role="editor"`（剪輯）下。挑台灣**已完成**源片，建立一筆 `channel:"shopee"／"ms"`、`sourceVideoId`
> 指回源片、`account`＝平台帳號名的**衍生影片**，走既有認領/完成流程；`scheduledDate` 對應「月排程」hub
> 內對應平台的月曆（依帳號、各自 dailyTarget 判斷已排滿／缺幾支）。
>
> **全員畫面一致（2026-07 起，只分中/英介面）**：editor 與 intl 權限完全相同 —— 待剪池／我的工作把
> 台灣毛片與 蝦/馬/EN/TH 衍生版本合併同一份清單（小圖分辨）；「建立二創版本」四線（蝦皮／馬來西亞／
> 英文／泰文）合在同一個選單、任何人都能新增任一線（英/泰區的帳號下拉只列該語言帳號）。
> 唯一差別是介面語言（intl＝全英文＋中文標題下顯示英文小字）。
> 待剪池的二創殼有「✕ 退回」＝退回資料庫（purge 殼、不動源片）；台灣毛片不適用。
> 同時在手上的支數**不設上限**（2026-07 取消原本的全域 3 支上限）；今日完成／下班匯報／管理員每日回報仍為全線合計，拖延警示（剪到第 N 天）照常顯示。
> 源片視窗以 `sourceVideoId` 反查各平台/語言版本卡。
>
> **台灣／海外分區（2026-08 起，v115）**：取代原本的一創／二創分工（`users.craft` 已停用）。
> 分區由兩件事決定 ——
> **影片**（v119 修正）：有 `locale`（`en`／`th`）＝海外做的版本殼；有 `channel`（`shopee`／`ms`）
> ＝台灣做的版本殼；兩者都沒有＝**源片，看 `origLang`**：`th`／`en` 拍的原創＝海外，
> `""`（中文）與 `my`（馬來西亞）＝台灣。
> **人**：`role=intl` → 海外，`boss`／`manager`／`hr` → 兩區都看，其餘 → 台灣。
> 職位是唯一真相來源，要換區就改職位。
>
> ⚠️ **用泰文／英文拍的原創確實存在**（巴基斯坦同事拍的片）。v115 誤以為沒有，只看 `locale`，
> 結果那些片被判成台灣區、跑進台灣剪輯的待認領池。要把一支片換區，就改它的「原本語言」
> —— v123 起這個下拉在編輯視窗的**主要區塊**（緊接在編號／原始片名下面），
> 不再埋在「進階」裡（埋著等於沒有人找得到，這是 v120 那張卡沒能收尾的主因）。
>
> **偵測與搬移（v123）**：`origLangGuess(v)` 回傳 `{lang, sure}`，證據取自
> `rawName` ＋ `name` ＋ **`videoCopy`（口播稿）** 三個欄位 —— 只看標題會漏掉一大半，
> 因為腳本都是老闆寫的，泰文片的標題常常還是中文。
>
> | 證據 | 判斷 | 處理 |
> |---|---|---|
> | 任一欄位出現泰文字母 | `th`，**確定** | 自動搬 |
> | 有口播稿、是拉丁字母、三欄都沒有中日韓字 | `en`，**確定** | 自動搬 |
> | 只有標題像英文、沒有口播稿佐證 | `en`，不確定 | 進卡片問人 |
> | 其餘（含只有數字） | 不猜 | 不動 |
>
> 「確定」的由 `autoMoveOrigLang()` 在 `applyState` 尾端自動寫入，
> **只有管理員／經理人會觸發**（避免每個人的瀏覽器都去寫），`ORIG_AUTO_RAN` 保證一次載入只跑一次
> —— 寫入會再觸發一次 `onSnapshot`，沒有這個鎖就會自己叫自己。
> 每次搬移都寫進操作紀錄並跳 toast 告知；搬錯了把「原本語言」改回中文就會搬回來。
> 「不確定」的留在**「原本語言可能要調整」**卡（`origLangFixCard`，管理員／經理人限定），
> 每支一個下拉、預選建議語言，確認後一次儲存。
> 台灣影片庫＝中文源片＋蝦皮版＋馬來版（同一份清單）；海外影片庫＝台灣已上片的來源清單＋
> 他們自己的英／泰版本。海外點源片只會跳出唯讀四欄（標題、文案、毛片連結、完成影片連結），
> 看不到月排程、階段與刪除鍵。
> 安全網：**已認領（剪輯中）的項目不受分區影響**，永遠留在本人的「我的工作」。
> **團隊看板也只列同區的人**（卡片上會寫出每個人今天完成的片名）；管理層（管理員／經理人／
> 人資）看全部，而且永遠對所有人可見 —— 大家要找得到主管。
>
> ⚠️ 「版本殼」與「海外」是兩件事：蝦皮／馬來版是版本殼，但屬於**台灣區**。毛片庫存、指派清單、
> 儀表板數字用的是「源片 vs 版本殼」（`isSourceVid`／`isVersion`），不是分區判斷 —— 混用會讓
> 蝦皮／馬來殼被算進毛片庫存。
>
> **二創封存**：二創版本上片後（`stage="已上片"` 或 `已完成`＋有 `publishedLink`）視為完成任務，
> 不再列在「建立二創版本」的版本 chip 中，改以「已封存 N」摘要顯示；資料仍完整留在資料庫，
> 管理層與人資的清單照常看得到。

> **建立／刪除追蹤**：所有新影片（含二創殼）記 `createdBy`/`createdAt`，待剪池、版本 chip、檢視視窗都看得到
> 「由誰建立」；軟刪除記 `deletedBy`/`deletedAt`（回收桶可見）、退回/刪除動作寫入 `logs`（含操作者與片名）。

**衍生（不存資料庫，前端即時算）**：`last30dUsed`、`light`（重播熱度）、新／舊片（`scheduledDate` 預排上片日未到＝新片，已過＝舊片，可重播；亦可手選 `tags` 覆寫）。

---

## 2. `schedule/{YYYY-MM-DD}` — 每日排程

| 欄位 | 型別 | 說明 |
|---|---|---|
| `slots` | object[] | 當天排的影片，每筆一個 slot |

**slot 結構**：
```jsonc
{
  "videoId": "V001",      // 對應 videos
  "time": "10:00",         // 上片時段
  "reused": true,          // 是否為舊片重播（新片自動排入則無此旗標）
  "by": "test",            // 排片人（重播時）
  "at": "2026-06-10T...",  // 排入時間
  "publishedLink": "",      // 上傳連結（重播該次）
  "driveFolder": "",        // 存檔位置（重播該次，預設帶影片的）
  "locked": false
}
```
> 某日的影片清單 = `schedule.slots` ∪「`videos` 中 `scheduledDate`=該日」（去重）。
> **v99 起不看 `stage`** —— 排日期與剪片是兩條獨立的線，排了就要看得到（見下面「排程與剪輯是兩條獨立的線」）。

> **`slots` 一律用原子寫入（v72 起）**：新增用 `arrayUnion`、刪除用 `arrayRemove`（`window.DB.arrayAdd` / `arrayDel`），
> 由伺服器直接加減陣列元素。**不可以再用「讀出整份 → 改 → 整份寫回」** ——
> 兩個人同時排同一天，後寫的會把前一筆整份蓋掉，排片就這樣消失；
> 刪除若用索引，別人同時新增／刪除會讓索引位移，變成刪到別人的排片。
> 同理，`videos.usageHistory` 用 `arrayAdd`／`arrayDel`、`videos.totalUsed` 用 `bump`（`increment`）。

---

## 3. `users/{name}` — 成員

| 欄位 | 型別 | 說明 |
|---|---|---|
| `name` | string | 名字（= 文件 ID） |
| `role` | string | `boss`（管理員）／`manager`（經理人）／`editor`（剪輯）／`intl`（海外剪輯・全英文介面）／`mkt`（行銷）／`pick`（選品行銷，v138：從商品出發配一支影片、送審，額外多一頁「選品配對」，只有這個職位、經理人與管理員看得到——見下方 5.）／`svc`（客服）／`ship`（出貨）／`cs`（員工：被交辦工作＋每日匯報，不剪片、沒有一創二創之分）／`hr`（人資：只看團隊看板，純檢視、不能操作）。`mkt`／`pick`／`svc`／`ship`／`cs`／`hr` 都不剪片，畫面與權限比照 `cs`（`pick` 額外多「選品配對」） |
| `workStart` / `workEnd` | string | 個人上下班時間（`HH:MM`）。**空＝用全公司那一組**（`settings.workStart/workEnd`） |
| `pw` | string | **舊制的明文密碼**，只剩兩個用途：新成員的預設 `0000`，以及還沒轉換的舊帳號登入。設好新密碼之後一律被寫成 `""`。**任何新程式碼都不要再讀寫這個欄位** |
| `pwHash` | string | **密碼雜湊**，格式 `pbkdf2$<次數>$<鹽 base64>$<雜湊 base64>`（PBKDF2-SHA256、每人一組 16 bytes 隨機鹽、21 萬輪）。算得出來、推不回去 —— 資料庫被讀走也拿不到任何人的真實密碼 |
| `pwSet` | boolean | `false` ＝管理員剛重設過，下次登入一定要再設一次 |
| `pwAt` | string(ISO) | **第一次**設好自己的密碼那一刻＝這個人的**出勤起算時間**。這天之前的打卡只留著參考，不判遲到早退。第二次以後改密碼不會覆蓋它；在這個欄位出現之前就改過密碼的舊帳號，下次登入時由 `ensurePwAt()` 自動補上 |
| `flexHours` | boolean | 變動工時：只記上下班與工時，**不判遲到早退**。未設定時 `role=hr` 視為 `true`、其他人 `false`（管理員可在設定 → 成員逐一調整） |
| `devices` | object[] | 用過的打卡裝置 `{id, ua, mobile, firstAt}`。**第一次用就自動記起來，不需要核准**；換新裝置時出勤頁會提醒人資 |
| `craft` | string | **已停用（v115 起改用分區，見上）**。舊值：`orig`／`derived`／`both`。程式不再讀它，但 `app.js` 的 `PUT /api/users/:name` 仍原樣寫回（欄位保留不動），之後要回頭還救得到 |
| `intlLocale` | string | 海外剪輯綁定語言 | `en`／`th`／`ms`（僅 `role=intl` 用；未設定＝`en`）。帳號綁語言：只做/只看該語言 |
| `perms` | string[] | **逐人額外開的權限**（v202）：`assign`／`find`／`perf`／`output`／`attend`／`df`／`lead`。只存「職位沒給、額外開給他」的那幾項；職位本來就有的不寫進來。詳見下方「逐人權限」 |
| `canAssign` | boolean | 工作指派（**舊旗標**，v202 併進 `perms.assign`）。`hasPerm()` 兩邊都看，資料庫不用搬；`setMemberPerm()` 改這一項時會把它一起動 —— 只清一邊等於沒清 |
| `canFindAssets` | boolean | 找影片（**舊旗標**，v202 併進 `perms.find`），同上 |
| `outsourced` | boolean | 外包人員：看不到其他同事的看板與成效，也看不到月排程。這是**限制**不是授權，所以獨立一欄、不進 `perms` |
| `isDefault` | boolean | 系統預設旗標 |

> 管理員（Vito）以「🔒 管理員登入」進入，不需建 user 文件。
>
> **加一個新職位時，`ROLE_LABEL`／`ROLE_TABS` 不夠**：`app.js` 裡另外還有幾處手動列出「有哪些職位」
> 的陣列，忘了同步加新職位，那個職位的人會在特定畫面**悄悄消失**（不是報錯，就是選單裡沒有這個選項）：
> `staffOptGroups()` 的 `groups`（下拉選單的分組標籤）、呼叫它的每一處自己傳的 `roles` 篩選陣列
> （目前有儀表板「員工視角」`dashViewAsCard()`、「指派交辦給員工」`dashAssignTaskCard()`）、
> `STAFF_GROUPS`（**登入頁**分組——漏了這個，那個職位的人登入按鈕整個不會出現，比其他幾處都嚴重）、
> `TPL_ROLES`（設定裡「每日固定工作範本」可填的角色）。`pick`（選品行銷，v138）上線時就漏了全部
> 這幾處，後來才補上；`tests/smoke-v138.js` 的「⑬ 新職位不能在既有的『職位清單』畫面裡悄悄消失」
> 把這幾處釘住，之後再加職位漏了哪一處，這支測試會紅。

---

## 3b. `tasks/{id}` — 交辦工作與 HR 通知（每日）

文件 ID = `T<base36 時間戳>`（交辦）／`N<base36 時間戳>`（HR 通知）。
同一個集合用 `kind` 分流：**沒有 `kind`＝交辦工作**、**`kind:"notice"`＝HR 通知**。

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` | string | 文件 ID |
| `kind` | string | 空＝交辦工作；`notice`＝HR 通知 |
| `user` | string | 對象（= users.name） |
| `date` | string | `YYYY-MM-DD`，當天計畫。**⚠️ 這是「排在哪一天」，不是「只有那一天看得到」**（v130）。`myTasks()` 收三種：① `date` 是今天 ② `date` 比今天早**而且還沒 `done`**（沒做完就一直留著，沒有天數上限）③ **`doneAt` 是今天**（做完的當天還留著，隔天才收掉 —— 用 `doneAt` 不是 `date`，不然一件拖三天今天才做完的會一打勾就從畫面蒸發）。排在未來的（`date > today`）不進今天，留在「之後要做」 |
| `title` | string | 工作項目／通知內容 |
| `contact` | string | 對接窗口（選填，通知不用） |
| `report` | string | 回報狀況（進度；通知不用） |
| `done` | boolean | 完成打勾（false=進行中；通知恆為 false） |
| `assignedBy` | string | 交辦人／發通知的人（空＝自己建立的） |
| `ack` | boolean | 已按「收到」（自己建立的直接 true） |
| `ackAt` | string(ISO) | 按下收到的時間 |
| `doneAt` | string(ISO) | 打勾完成的時間 |
| `createdAt` | string(ISO) | 建立時間 |

> **指派鎖（v124）**：毛片被指派給某位剪輯之後，其他剪輯**照樣看得到**那一列
> （不藏 —— 藏了「排了幾支」「共 N 支」就會跟看得到的列數對不上），
> 但整列變灰（CSS `.vlock`）、片名點不開，旁邊掛一顆 🔒 標出是誰的。
> 判斷在 `assignLocked(v)`：源片 ＋ 有 `assignedTo` ＋ 不是自己 ＋ 不是主管 ＋ 還沒上片完成。
> 解鎖點是 `assignAired(v)`＝**已上片或已貼上片連結**（「已完成」只是剪完，還沒上片，仍然鎖）。
> 真正的守門在 `editVideo()` —— 灰色只是外觀，所有點影片的入口都會走到那裡被擋下來。
> 月排程日視窗裡片名點不開，但**改日期與移出排程照舊可以按** —— 排程跟剪輯是兩條獨立的線。
> 待認領池（`poolAll`）維持原本的「看不到」，因為那一頁的語意是「你可以認領的」。
>
> **注音／拼音選字的 Enter（v130）**：IME 選字的那一下 keydown，`event.key` 一樣是 `"Enter"`。
> 全站所有「按 Enter 送出」一律走 `enterKey(e)`（`!e.isComposing && e.keyCode!==229`），
> 不然使用者選字選到一半，格子裡的半成品就被送出而且存檔。
> **新增任何 Enter 送出時都要用它** —— `smoke-v130` 會掃整份 `app.js`，
> 只要還有一處裸用 `key==="Enter"` 就紅。
>
> **多公司（v131）**：`brand` 這個維度橫跨整個系統 —— 有 **48 個地方**在讀 `STATE.videos`。
> 與其改 48 個地方（改漏一個就是某家的片混進另一家的毛片庫存或成效，而且不會有人發現），
> **在 `decorate()` 就切好**：
>
> | | 內容 | 誰在用 |
> |---|---|---|
> | `STATE.videosAll` | 全部公司（未刪除） | 只有三個：`nextVideoCode`（編號全公司共用不能撞號）、`brandBar` 的計數、`vidLocal`（操作紀錄／回收桶反查別家的片名） |
> | `STATE.videos` | **只有目前這家** | 其餘 48 個地方原封不動，自動拿到對的東西 |
>
> `deletedVideosAll` / `deletedVideos` 同理。設定裡把某家刪掉時 `decorate` 會把 `BRAND` 退回 `""`，不會把人卡在空畫面。
>
> **登入後選一次，之後不再問（v132）**：有兩家以上而且這台裝置還沒選過時，`render()` 先顯示
> `brandPickHTML()` 讓他挑；`setBrand(id)` 寫進 localStorage `ecdr_brand`，之後每次登入直接進那一家。
> 要換就按齒輪選單的「🎬 切換影音帳號」（`pickBrandAgain()`，把 key 刪掉、回到選擇畫面）。
> **⚠️「有沒有選過」與「選了哪一家」是兩件事** —— 空字串是合法答案（＝第一家），
> 所以 `brandPicked()` 看的是 key 在不在，不是值是不是空的。
> 不做常駐的切換列：大部分的人一輩子只會選一次，不值得每一頁都佔一條。
>
> **各家分開的東西**（v132）：
>
> | 項目 | 第一家 | 其他家 |
> |---|---|---|
> | 每日上片目標 | `settings.dailyTarget` | `settings.brands[].dailyTarget`（沒設就沿用左邊） |
> | 影片編號 | `1150815001` | 各自從 001 起算；可選填 `codePrefix`（例 `C1150815001`）|
> | 標籤／片源／投放平台 | `videoTags`／`sources`／`postPlatforms` | `videoTags__care` 等（`brandField(base)` 加後綴）|
>
> 影片編號 `code` 是**人看的編號**，不是文件 ID（那個是 `V`+時間戳+亂數，本來就永不重複），
> 所以各家各自從 001 開始不會有任何資料問題。
> `DEFAULT_TAGS` 與程式裡補的「寵粉／珠寶介紹／子女傳承／代理招商」都是珠寶生意的字，
> **只有第一家吃得到** —— 硬塞給長照等於每次選標籤都要跳過一半。
>
> **主管交辦（v67 更名，原「老闆指派」）**：Regina／管理員在「流程中控」或「儀表板」派工，
> 對方的工作頁會出現，按小小的「**收到**」開始執行，填滿 12 字處理狀況才能打勾完成。
>
> **HR 通知（v67 新增）**：人資在「團隊看板」的發送卡選一位同仁或**全體同仁**送出，
> 寫成 `kind:"notice"` 的文件。對方工作頁最上面出現 📣 通知卡，**只要按小小的「收到」**，
> 不用回報、不能打勾完成、**不計入任何人的交辦成效**（所有統計都先用 `realTasks()` 濾掉通知）。
> 今天發的都看得到；以前發但還沒按收到的會一直留著，不會漏看。
> 人資在看板可以看到每則通知「已收到 x/y」與是誰收了，也可以收回發錯的通知。

> **本月成效的圖表（v126）**：團隊看板的「本月成效」除了原本那張精確數字的表，
> 上面多兩張圖 —— 表回答「多少」，圖回答「什麼形狀」（誰在哪幾天有產出、誰斷檔、月底有沒有塞車）。
>
> | 圖 | 函式 | 編碼 |
> |---|---|---|
> | 每天完成上片（熱力圖） | `teamHeatCard` ← `teamHeatData` / `heatLevel` | **序列**：同一個金色相、L 由淺到深五階，最大值撐滿最深的一階 |
> | 本月完成上片（橫條排行） | `teamBarCard` | 單一數量，單一色（`--accent`），數字直接標在旁邊 |
>
> 規則：色階是**一個色相由淺到深**，不用彩虹（深淺就是多寡）。最淺的一階故意接近底色，
> 所以每一格把數字直接標上去、底下也留著那張表 —— 判讀不必只靠顏色。
> **今天之後的日子不畫格子**（畫成空白會被讀成「都沒做」）。熱力圖與長條圖都**依總量由多到少排序**，
> 兩張圖的列對得起來。
> 兩張圖都**只列會剪片的人**（`noEdit()` 為真的行銷／客服／出貨不列）——
> 他們不剪片，畫進去整列是空的，看起來像沒做事；卡片下面會寫一行說明他們的數字在表裡。

> **審片看得見（v128）**：流程沒有改（Regina 按不按都走得完），改的是兩邊都看得到對方。
>
> | 誰 | 看到什麼 |
> |---|---|
> | 剪輯 | 上班計畫的「審片進度」下面多一張摺疊卡**「最近 7 天剪完的片」**（`workRecent7Card`）：每支寫出審片狀態，還沒審的標**等了幾天**（2 天轉黃、3 天以上轉紅），「已審過」後面寫出**是誰按的**，自己標的註明「（自己標的）」 |
> | Regina／管理員 | 「🎞 待你審片」從流程中控**整頁最後面**移到**「🎬 毛片庫存＆指派」的下一個**（仍預設摺疊），每一列標出**等了幾天**，最久的排最上面 |
>
> 共用 `reviewWaitDays(v)`（剪完那天算第 1 天）、`reviewWaitPill(v)`、`reviewStateHTML(v)`。
> `reviewStateHTML` 的判斷順序是 待審 → 退回 → 通過 → 已上片 → 不需審核；
> 「通過」一定要寫出 `reviewedBy`，因為剪輯自己標的跟 Regina 按的在資料上完全一樣。


---

## 3d. `logs/{id}` — 操作紀錄（稽核，**管理員看**）

文件 ID = `L<base36 時間戳>`。每個資料異動動作寫一筆；前端只訂閱最近 300 筆（`orderBy at desc, limit 300`）。

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` | string | 文件 ID |
| `at` | string(ISO) | 時間（台灣 UTC+8） |
| `user` | string | 操作者名字 |
| `role` | string | `boss`／`editor` |
| `action` | string | 動作（例：已新增影片／已刪除影片／指派毛片 N 支／登入…） |
| `target` | string | 對象（影片標題／成員／排程日…） |

---

## 3e. ~~`hrchecks/{videoId}`~~ — 已停用（v64）

人資改成**只看成效、不做任何記錄**，程式已不再讀寫這個集合，也不再訂閱它。
Firestore 裡既有的舊文件留著不影響任何功能，可自行刪除。

---

## 3c. `shifts/{name__date}` — 上下班打卡（**只給管理員看**）

文件 ID = `名字__YYYY-MM-DD`。登入（上班）寫 `clockIn`；按「下班匯報→確認下班」寫 `clockOut`。

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` | string | `名字__日期` |
| `user` | string | 剪輯名字 |
| `date` | string | `YYYY-MM-DD` |
| `clockIn` | string(ISO) | 上班時間 |
| `clockOut` | string(ISO) | 下班時間（空＝上班中） |
| `autoOut` | boolean | 這筆下班是系統補登的（當天忘了打，隔天登入時以下班時間補上） |
| `inDev` / `outDev` | string | 打卡裝置代碼（瀏覽器產生並記在該裝置上）。同一台裝置幫多人打卡時，出勤頁會示警 |
| `inMobile` / `outMobile` | boolean | 是不是用手機打的 |
| `inDevUA` / `outDevUA` | string | 裝置摘要，例 `Windows・Chrome`。裝置代碼清快取會變，這串不會，人資對照時看得出是不是同一台機器 |
| `inNewDev` | boolean | 這個人第一次用這台裝置打卡（出勤頁會提醒人資去關心） |
| `issueNote` / `issueAt` | string | 遲到／早退／忘了打下班時，**本人填的原因**與填寫時間 |
| `inGeo` / `outGeo` | object | 打卡當下的座標 `{lat,lng,acc}`；拿不到或使用者不授權就是 `null`，**不影響打卡** |

### `tasks.kind` — 同一個集合裝四種東西

| `kind` | 是什麼 | 誰建立 | 誰要處理 |
|---|---|---|---|
| （沒有這個欄位） | **交辦／自己排的工作** | 主管交辦，或員工自己新增 | 員工按「收到」→ 寫處理狀況（滿 12 字）→ 打勾完成 |
| `"notice"` | **HR 通知** | 人資／管理員 | 員工按「收到」，可以順手文字回覆 |
| `"msg"` | **員工主動發的私人訊息**（v83） | 員工／人資自己 | 收件人（人資或主管）**一定要回覆** |
| `"p2p"` | **同事之間的訊息**（v120） | 任何員工，傳給**同區**的一位同事 | 三步：收件人按「收到」→ 回覆 → 發訊人再按「收到」 |

判斷用 `isTask()`（＝沒有 `kind`）、`isNotice()`、`isMsg()`、`isP2P()`。
**只算交辦成效的地方一律走 `realTasks()`／`isTask()`**，不要寫 `!isNotice(t)` —— 以後再多一種
`kind` 就會漏掉，混進「交辦完成」的數字裡。

`kind:"msg"` 的欄位：`to`（`"hr"` 或 `"boss"`）、`title`（訊息內容）、
`reply` / `replyBy` / `replyAt`（收件人的回覆）、`seen`（發訊的人看過回覆了沒）。
誰收得到由 `msgInboxFor(role)` 決定：人資收 `to:"hr"`、經理人收 `to:"boss"`、
**管理員兩種都收得到**（人資由管理員考核）。還沒被回覆之前，發訊的人可以自己收回。

`kind:"p2p"` 的欄位：`user`（**收件人**，跟其他 kind 一致＝這則屬於誰的收件匣）、
`from`（發訊人）、`title`（訊息內容）、
`ack`／`ackAt`（收件人按了「收到」）、`reply`／`replyAt`（收件人的回覆）、
`fromSeen`／`fromSeenAt`（發訊人看完回覆按了「收到」）。

> **三步都做完才會消失**：`!ack || !reply` 就一直留在收件人的畫面上、`!fromSeen` 就一直留在
> 發訊人的畫面上。跨天也不會被沖掉 —— 這條跟交辦、HR 通知同一個原則：**完成才會消失**。

誰傳得到誰由 `p2pTargets()` 決定：**同區**（`zoneOfUser` 相同）的員工，不含自己，
也不含管理層（管理員／經理人／人資走「找主管／人資說一件事」那條，不重複開路）。
管理員與經理人另外在團隊看板看得到所有 p2p 訊息（`p2pWatchCard`）—— 工作上的溝通要追蹤得到；
人資看不到。

> **打卡「只記錄不擋」（v76 起）**：沒有任何一種網頁打卡擋得住有心作弊 ——
> GPS 可以用假定位 App、公司 IP 用手機 4G 就繞過去。所以系統一律讓打卡成功，
> 只把裝置、是不是手機、座標與離公司多遠記下來，在出勤頁標出異常讓人資判斷。
> 要改成「擋」只需要在打卡前加條件，資料結構不用動。

> **什麼時候開始算遲到早退（v81 起）**：`shifts` 一直照實記，但**判定**要通過 `attendCounted()`：
> 那天必須 ≥ `attendStartOf(user)`（＝`users.pwAt` 與 `settings.attendStart` 取較晚者），
> 而且那個人不是變動工時（`users.flexHours`）。不通過就是 `late=0 / early=0`、`attIssues()` 回空陣列，
> 畫面上寫「未列入計算」。**正式啟用前的舊紀錄因此自動不算，不需要去刪資料。**


> 單片工時（認領→完成）由 `videos.claimedAt`／`finishedAt`／`durationMin` 衍生，亦只給管理員看（「工時/KPI」頁）。

---

> **團隊看板（v66 起，全員都看得到）**：分頁「團隊看板」，**純檢視、沒有任何按鍵**，也不會寫入任何資料。
> ①**今日成效**：每人一張卡（出勤時間與工時、今日完成、進行中、交辦完成 x/y；每一件交辦顯示**誰交辦的**、
> 有沒有接收、做完沒、處理狀況）。②**本月成效**：一張表（完成上架、剪片速度、平均工時、帶商品、出勤天數、交辦完成）。
> 全部由 `videos`／`shifts`／`tasks` 即時算出來。**人資（`role:"hr"`）只有這一頁**。
>
> **員工（`role:"cs"`，v66 起；v69 由「客服」更名）**：分頁只有「本日工作」與「團隊看板」。本日工作＝交辦工作卡＋下班匯報，
> 完全沒有毛片／影片／排程，也沒有一創二創之分；常用項目是（回覆客戶訊息、訂單處理／出貨、退換貨處理、客訴追蹤、商品資訊更新）。
> 登入即打上班卡，按「下班匯報」彙整當日工作項目與處理狀況後打下班卡 —— 這就是每日工作匯報。
> Regina 在「流程中控」與「儀表板」可以交辦並看回報；毛片指派清單**不含**這類員工。
>
> **顯示順序（全站一致）**：台灣（剪輯 → 行銷 → 客服 → 出貨 → 員工 → 人資）→ **海外一律排最後**；同組內中文名在前、英文名在後。
> 團隊看板的今日成效卡在桌機一排 4 人（1400px 以下 3 人、1040px 以下 2 人、手機單欄）。

---

## 4. `meta/settings` — 全域設定（單一文件）

| 欄位 | 型別 | 說明 |
|---|---|---|
| `schemaVersion` | number | 結構版本（目前 9） |
| `backupStatus` | map | **備份回報**（Mac mini 上的 `tools/backup.py` 每天寫入，見 [`BACKUP.md`](BACKUP.md)）。`{at, docs, covers, sizeMB, host, ok}`；`at` 是台灣時間 ISO 字串。設定頁用它畫「資料備份」狀態卡，超過 3 天沒更新變紅。<br>**由外部工具寫入，前端只讀不寫**，且一律用 `updateMask` 只改這個欄位——整份覆寫會把系統設定洗掉。<br>沒有這個欄位是正常的（還沒設排程），畫面會顯示「還沒收到回報」而不是假裝正常。 |
| `metaSyncStatus` | map | **成效同步回報**（`tools/meta_sync.py` 每天寫入，v226 起）。`{at, ok, videos, failed, hits, posts, matched, days, code, codeNote}`；`code`＝排程跑之前程式有沒有更新成功（`updated`／`current`／`dirty`／`offline`／`diverged`，見 `tools/_pull-main.sh`）。設定頁用它畫「平台成效同步」卡：超過 3 天沒更新、上次有失敗、或 `code` 不是前兩種，都變紅並寫出原因。**沒有 `code` 的是舊版同步程式**，不當成故障。 |
| `adsSyncStatus` | map | **廣告花費同步回報**（`tools/ads_sync.py`，v214）。`{at, ok, videos, failed, ads, matched, orphan, spend, orphanSpend, days, account, code, codeNote}`；`orphan`＝對不到影片的廣告則數、`orphanSpend`＝它們的花費（推的貼文不在系統裡，或那支片還沒對到成效）。 |
| `postsale` | map | **Shopline 貼文銷售彙總**（`tools/postsale_sync.py`，v211）。`{at, dataAt, rows, posts, src, items[]}`；`items` 一個商品一筆 `{k, p, n, first, last, c, a, s}`（`k`＝比對身分、`p`＝顯示名、`n`＝推過幾次、`c`＝留言、`a`＝留言加購、`s`＝銷售額）。`dataAt`＝CSV 最後一筆活動日 —— 那份 CSV 是人手動匯出的，選品頁用它標「資料到哪一天」，超過 45 天變紅。`k` 的規則在 Python 與 JS 各一份，`tests/postsale.py` 把同一批字餵進兩邊比結果。 |
| `dailyTarget` | number | **每日應上片數（單一數字，不分類型）**；月排程以此判斷已排滿／缺幾支。未設定時沿用 `weekdayTargets` 加總 |
| `weekdayTargets` | map | （舊）`{0..6: {流量型, 帶貨型, 寵粉}}` 每星期幾各類型上片數；已被 `dailyTarget` 取代，僅作未設定時的後備加總 |
| `reviewSince` | string | 審片流程上線日 `YYYY-MM-DD`；這天之前完成的舊片不列入待審核（預設 `2026-07-27`） |
| `workStart` / `workEnd` | string | **全公司**上下班時間 `HH:MM`（預設 09:00 / 18:00）；個人例外放在 `users.workStart/workEnd` |
| `lateGraceMin` | number | 遲到寬限分鐘（預設 10）。超過上班時間 + 寬限才算遲到 |
| `dailyTemplates` | object[] | **每日固定工作範本**（v85），每筆 `{t:"工作內容", r:"all"｜"editor"｜"cs"｜"intl"}`。沒設定或設成空陣列時沿用程式裡的 `WORK_PRESETS`／`CS_PRESETS`，行為跟以前一樣。員工的工作頁上方只列「今天還沒有的」，全部帶進去之後那一排就消失 |
| `dataEn` | map | **海外同仁看到的英文說法**（v94），`{中文: English}`。標籤、片源、影片類型這些是管理員自己設的中文，海外剪輯的畫面全是英文，混在裡面很突兀。程式裡有一份內建對照（`DATA_EN`），這裡只存「跟內建不一樣或內建沒有」的；兩邊都沒有就照原樣顯示 —— 品牌名、人名本來就不該硬翻 |
| `attendStart` | string | **全公司**出勤起算日 `YYYY-MM-DD`（選填）。留白＝各人以自己的 `users.pwAt` 起算；有填則兩者**取比較晚**的那一天 |

| `pcOnly` | boolean | 只能用電腦登入（預設 `true`）。一般員工用手機會被擋在登入頁；經理人／人資／管理員不受限 |
| `mobileAllow` | string[] | **個別開放手機打卡**（v125）。`pcOnly` 打開時，這份名單上的人不受限（外務、跑倉庫、外派）。在設定→出勤那一區逐一勾選；空陣列或沒有這個欄位＝沒有人被放行。名單上的人用手機打卡**不再被出勤報表標成異常**（今日出勤的紅字計數會排除他們，那一列改標中性的「手機（已開放）」），但裝置、UA、GPS 照常記錄 |
| `officeGeo` | object | 公司座標 `{lat,lng}`（選填）。有填才會在出勤頁標出「打卡地點離公司 N 公尺」 |
| `scheduleHorizonDays` | number | 預排天數視窗 |
| `intlAccounts` | object[] | 海外 TikTok 帳號清單，每筆 `{locale, name}`（en/th/ms ＋ 帳號名）；建立在地化版本時挑帳號用 |
| `intlDailyTarget` | number | 海外每日目標（**每個帳號**每天幾支），預設 2；海外月歷（P2）以此判斷已排滿／缺幾支 |
| `shopeeAccounts` | string[] | 蝦皮帳號清單（純名稱，無語言分組）；建立蝦皮版本時挑帳號用 |
| `shopeeDailyTarget` | number | 蝦皮每日目標（**每個帳號**每天幾支），預設 2；蝦皮排程月曆以此判斷已排滿／缺幾支 |
| `msAccounts` | string[] | 馬來帳號清單（純名稱）；建立馬來版本時挑帳號用（台灣區，比照蝦皮） |
| `msDailyTarget` | number | 馬來每日目標（**每個帳號**每天幾支），預設 2；馬來排程月曆用 |
| `exchangeRates` | map | 各平台商品價格換算：`{en/th/ms/shopee:{code,rate,mult}}`；`rate`＝1 台幣可換多少該幣別（蝦皮固定 1＝台幣不換匯）、`mult`＝該平台售價**加乘倍數**（例 1.2＝加價 2 成，預設 1）。各平台編輯畫面即時以源片 `products[].price`／`salePrice` × `rate` × `mult` 顯示（唯讀） |
| `videoTags` | string[] | 影片標籤清單 |
| `postPlatforms` | object[] | 投放平台 `{name, utm}`，UTM 用 `utm_source` 分平台 |
| `shoplineBase` | string | Shopline 網址（導購連結用） |
| `sources` | string[] | 片源清單 |
| `mainTypes` | string[] | 主類別清單 |
| `reuseWindowDays` | number | 重播熱度視窗 |
| `adminPassword` | string | 管理員登入密碼（預設 1234，可於設定自改） |

**已淘汰（保留不再使用，勿依賴）**：`dailyPublishTarget`、`typeTargets`、`fridayTargets`、`editorDailyQuota`、`kpiStartDate`、`languages`、`materialLowThreshold`、`platforms`、`subTags`、`reuseCap`、`offsiteBackupDir`。

---

## 5. `products/{id}` — 選品商品庫（v138）

選品行銷的工作追蹤用商品庫：**「這個商品要配哪支影片賣」**。跟 `videos.products[]`（印在影片貼文裡的
銷售商品資訊，最多 4 個）是兩件事，不要混為一談。文件 ID＝`PD`+`uid()`（見 `newProductId()`）。
刻意不做軟刪除／回收桶——這個集合量小、是工作追蹤用，不像影片庫需要救援機制，直接 `DELETE` 硬刪。

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` | string | 文件 ID |
| `name` | string | 商品名稱（必填） |
| `sku` | string | SKU（選填） |
| `image` | string | 商品圖片網址（選填） |
| `officialUrl` | string | 官網商品頁網址。空＝還沒建立官網頁，畫面上會提醒「請先新增商品才能往下配影片」 |
| `shoplineLink` | string | 保留欄位，供未來接 Shopline 連結（目前畫面未使用） |
| `activeVideoId` | string | **正式配對的影片 id**。空＝還沒定案；老闆核准配對時寫入（見下方 `matches.approve`）＝「1 商品 → 1 影片」正式建立 |
| `createdBy` / `createdAt` | string | 建立者／建立時間 |
| `updatedAt` | string(ISO) | 最後更新時間 |

> **不指派特定選品人員**：早期版本有 `assignedCurator`（指派給誰），拿掉了——「選品行銷」是一個職位，
> 不是個人任務指派；任何有這個職位的人都能認領任何商品，不需要先分派。
>
> **貼網址自動帶入名稱／SKU／圖片**：新增商品時填「商品網址」按「🔍 自動抓取」，`fetchProductMeta(url)`
> 透過公開 CORS 代理（`api.allorigins.win`）讀回網頁 HTML，交給 `parseProductMetaHTML(html)`
> 解析 Open Graph（`og:title`／`og:image`）與 JSON-LD 商品結構化資料（`Product.sku`／`mpn`／`gtin13`）。
> 純字串解析、不依賴瀏覽器 DOM API，離線測試（`tests/smoke-v138.js`）能直接餵假 HTML 驗證，
> 不用連真的網路。抓不到就留空，欄位本來就可以手動填或修正；純前端方案的取捨是**依賴第三方代理的
> 穩定度、抓不到結構化資料的網站會抓空**——之後真的常態需要更準的話，再考慮加一個 Cloud Function
> 在後端抓（目前系統完全沒有後端，加這個要先開通 Firebase 付費方案）。

## 6. `matches/{id}` — 選品配對（v138）

一次「幫某商品挑影片」的配對草案／送審／核准紀錄。選品行銷從影片庫挑 1 支**主選**＋（可選）1 支**備選**，
填建議文案修改與建議上架日期，送老闆審核；老闆核准其中一支之後，寫回 `products.activeVideoId`。
文件 ID＝`MT`+`uid()`。刻意不做軟刪除——只有 `draft`／`rejected` 狀態允許刪除，送審後的紀錄要留著。

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` | string | 文件 ID |
| `productId` | string | 對應 `products.id`（必填） |
| `primaryVideoId` | string\|null | 主選影片（送審必填） |
| `backupVideoId` | string\|null | 備選影片（選填） |
| `suggestedCopyEdit` | string | 建議文案修改（例：商品名稱要換掉、片尾 CTA 要換、原文案可直接使用…） |
| `suggestedLaunchDate` | string | 建議上架日期 `YYYY-MM-DD` |
| `status` | string | `draft`（草稿，還在編輯）／`submitted`（已送老闆審核）／`approved`（老闆核准，已寫回 `products.activeVideoId`）／`rejected`（老闆退回，`bossNote` 寫原因，可修改後重新送審） |
| `createdBy` / `createdAt` | string | 建立者／建立時間 |
| `submittedBy` / `submittedAt` | string | 送審人／送審時間 |
| `reviewedBy` / `reviewedAt` | string | 審核人（核准或退回）／審核時間 |
| `bossNote` | string | 核准或退回時的備註（退回原因最重要） |
| `finalVideoId` | string | 核准時選定的那支影片 id（一定是 `primaryVideoId` 或 `backupVideoId` 其中之一） |

> **「建立並送審」是一次寫入，不是兩趟**：`POST /api/matches` 帶 `{match, submit:true}` 會直接以
> `status:"submitted"` 建立，不用先建立草稿、再回頭用新產生的文件 id 送審第二趟——這個架構下
> `write()` 不會把新文件的 id 回傳給呼叫端，兩趟寫入根本湊不出同一筆該用的 id。已有草稿／被退回
> 的配對要修改再送審，才是「`PUT` 改欄位 → `POST .../submit`」兩趟（這種情況 id 是既有的，不用湊）。
>
> **「等待選品中」是即時算出來的（`videoAwaitingCuration(v)`），不存在影片身上**：一支影片沒有任何
> 商品把它訂為 `activeVideoId` 就算等待選品中。存成影片的旗標的話，配對核准／換片、商品刪除都要
> 記得同步改那個旗標，兩邊很容易兜不起來；即時算就永遠不會錯。
>
> **「已完成影片」／「僅有腳本」沿用既有的 `isPublished()`／`vidNotShot()`**（`matchVidDone()`／
> `matchVidScript()`），不是另開一套判斷標準——影片庫的「有文案・未拍片」（`script` 分段）本來就是
> 同一件事，沒必要在選品配對這裡重新定義一次「拍了沒」。
>
> **選片優先推薦影片庫大流**：候選片源＝`STATE.videosDF`（影片庫大流，見上方「兩個影片庫」）＋
> `STATE.videos`（影片庫A），大流的片排在前面（`isDF()` 排序）——大流是現成成品，選品行銷應該先看
> 這裡有沒有現成的可以用，庫A（要走完整生產流程的片）才是關鍵字搜尋補位用的。`vid(id)`／`vidTitle()`
> 這些通用查找本來就含大流（見「影片索引」那一節），所以配對紀錄、老闆審核卡引用大流的片一樣正常
> 顯示，不需要另外處理。

---

## 規則
1. **寫入一律走 `app.js` 的 `newVideoRecord()`／route**，確保每筆影片都是完整一致的結構。
2. 讀取時對缺漏欄位以預設值容錯（`v.field || 預設`）。
3. 改欄位前**先改這份文件**並升 `schemaVersion`；UI／版面改動不影響本結構。

---

## 8. 開發／測試

- **離線煙霧測試**：`node tests/run-all.js`（語法檢查 ＋ 18 套角色/流程斷言 ＋ 中英介面洩漏掃描）。
  每支 `tests/smoke-*.js` 用假的 `document`／`localStorage` 把 `app.js` eval 進來，直接呼叫 view 函式驗證輸出，
  不需瀏覽器、不連資料庫。改完 `app.js` 一定要跑過再上版。
- **CI**：`.github/workflows/tests.yml` 在每次 push／PR 自動跑同一支腳本。
- **語言洩漏掃描**：`tests/audit-lang.js` 把測試資料全換成英數，掃 intl 視角殘留的中文與中文視角殘留的英文 UI 詞；
  標籤（寵粉／珠寶介紹…）與階段內部值屬設計例外，已列在該檔的 `ALLOW` 清單。

---

## 讀取量與訂閱策略（v82）

Firestore 是**按「讀了幾筆文件」計費**的，不是按流量。這一節寫下每一筆訂閱為什麼長這樣，
改動前請先算一次「22 個人 × 每天開關幾次 × 這一次要讀幾筆」。

| 集合 | 怎麼訂閱 | 為什麼 |
|---|---|---|
| `meta/settings` | 常駐（1 筆） | 每個畫面都要用 |
| `users` | 常駐全量 | 22 筆，很小 |
| `videos` | 常駐全量 | 目前 407 筆，是最大宗。所有角色的畫面都要用，沒辦法只讀一部分 |
| `schedule` | 常駐全量 | 一天一筆，很小 |
| `tasks` | 常駐全量 | 交辦與 HR 通知，要即時 |
| `shifts` | **常駐只訂閱最近 62 天**；更早的月份由 `window.DB.loadShiftMonth(ym)` 補讀一次 | 22 人 × 每個工作天一筆，一年會長到 5,000 筆以上。62 天＝本月＋上個月，薪資報表要的範圍 |
| `logs` | **點進「操作紀錄」才訂閱**（`window.DB.watchLogs()`），最近 300 筆 | 只有管理員看得到，卻要 300 筆。以前是每個人一進系統就白讀 300 筆 |

**本機快取（最關鍵的一項）**：`initializeFirestore(app, {localCache: persistentLocalCache(...)})`
把快取寫進 IndexedDB。重新整理或隔天重開時先用快取畫面，伺服器只補「有變動」的文件。
**不要改回 `getFirestore(app)`** —— 那是記憶體快取，等於每個人每次重新整理都把整個資料庫重下載一次。
即時性不受影響：`onSnapshot` 照樣連著伺服器，別人一改還是 ~1 秒同步過來。
無痕視窗或瀏覽器不給 IndexedDB 時會丟例外，已經 try/catch 退回記憶體快取。

---

## 密碼（v84 起只存雜湊）

```
pbkdf2$210000$<鹽 base64>$<雜湊 base64>
```

PBKDF2-SHA256、每人一組 16 bytes 隨機鹽、21 萬輪。同一組密碼算兩次結果不同（鹽不同），
**系統知道你密碼對不對，但系統自己也不知道你的密碼是什麼**。

| 函式 | 做什麼 |
|---|---|
| `pwMakeHash(pw)` | 產生一組新的雜湊（自帶隨機鹽） |
| `pwVerifyHash(pw, stored)` | 比對；格式壞掉、空字串、被竄改都回 `false`，不會丟例外 |
| `pwCheck(u, input)` | **登入用**。有 `pwHash` 就比對雜湊；沒有（舊帳號）才比對明文 `pw` |
| `pwRuleError(a, b)` | 新密碼的規定：至少 `PW_MIN`（6）碼、不能全是 0、兩次要一致 |

**誰會被要求重設**：`mustSetPw()` ＝ `pwSet===false`（管理員剛重設）**或沒有 `pwHash`**。
v84 上線時沒有人有 `pwHash`，所以**全員下次登入都會被要求設一組 6 碼以上的新密碼**，
設完就只剩雜湊、明文被清成 `""`。舊帳號在設之前還是用原本的密碼登入，不會被鎖在外面。

**改動時注意**
- 不要把 `PW_ITER` 調小，也不要拿掉隨機鹽 —— 那等於讓暴力破解變快、還能一次破所有人。
- 管理員重設密碼（`resetMemberPw`）**一定要同時把 `pwHash` 清成 `""`**，
  否則舊雜湊還在，重設等於沒用。
- 雜湊要靠 `crypto.subtle`，只在 HTTPS 或 localhost 底下才有。GitHub Pages 是 HTTPS，沒問題。

**管理員密碼（v89 起也只存雜湊）**：`settings.adminPwHash`，同一套 `pwMakeHash`／`pwVerifyHash`。
`adminPwCheck()` 有雜湊就比對雜湊、沒有才比對舊的 `settings.adminPassword`（預設 `1234`）；
用舊密碼登入成功的那一刻 `ownerLogin()` 直接換成雜湊、把 `adminPassword` 寫成 `""`。
設定頁那一格因此**不再顯示目前的密碼**（`type="password"`、留空＝不改）——
忘記的話只能從資料庫改，這是雜湊的必然代價。

---

## 影片庫的六個分段（`vidSegment`）

| 分段 | 是什麼 | 判定 |
|---|---|---|
| `script` | **有文案・未拍片**（v88） | 還沒剪完 ＋ 有 `videoCopy` ＋ **沒有 `rawLink`** |
| `rawNoSched` | 待剪・未排程 | 還沒剪完、沒排上片日 |
| `rawSched` | 待剪・已排程 | 還沒剪完、排了上片日 |
| `newNoSched` | 剪完・未排程 | 剪完了、沒排上片日 |
| `newSched` | 剪完・已排程 | 剪完了、排了上片日但還沒到 |
| `old` | 舊片 | 過了預排上片日（或手動標「舊片」） |

**為什麼用「有沒有毛片雲端連結」判斷拍了沒**：`rawName`（原始片名）每一支都有 ——
新增影片時是必填，所以它區分不出東西。`rawLink` 才是「這支真的拍出來了」的訊號；
實際資料裡待剪的 58 支有 57 支都填了，只有真的還沒拍的那一支沒填。

判定順序有意義：先看是不是舊片，再看剪完沒，**最後才分文案／待剪**。
所以剪完的片就算沒填毛片連結也不會掉回 `script`。

## 查詢與篩選（v85）

**操作紀錄**（`viewLog`）：常駐只訂閱最近 300 筆（見上一節）。畫面上的搜尋、挑人、日期範圍
全部是**在已載入的資料上做**，不會多打資料庫。要看更早的才按「載入更早的」——
那會呼叫 `window.DB.watchLogs(現在的數量 + 700)`，關掉舊訂閱、用更大的 limit 重訂一次
（上限 5000 筆）。每按一次就是那幾百筆的讀取成本，只有管理員按得到。
畫面最多畫 400 列，超過會寫明「只顯示最近 400 筆」。

**待認領**（`poolMatch`，v86）：`POOL_Q` 比對片名、編號（`code`）、原檔名、英文片名、
來源、平台／語言、標籤 —— 剪輯記得哪個字都找得到，不分大小寫。
快選分類上的數字**跟著搜尋一起變**（搜「珠寶」時看得出各類各有幾支符合），
但工作頁上方的「待認領」統計與折疊標題的數字維持總數，那是「總共還有幾支等著」。

**團隊看板**（`teamFilter`）：`TEAM_GROUP`（角色）＋ `TEAM_Q`（找人）純粹在前端過濾。
看板的原則沒變 —— **只能換個看法，不能操作任何東西**：整頁除了這兩個篩選控制項之外
沒有其他 `<input>`／`<select>`，也不能出現 `reviewVid(`／`flowAssign(`／`taskDone(` 這類
會改到資料的呼叫。smoke-v55 與 smoke-v66 會盯著這件事。

---

## 雙語（v94 補完）

畫面文字用 `T(zh, en)`，海外剪輯（`role=intl`）看英文。除此之外還有三種東西也要跟著語言走：

| | 函式 | 說明 |
|---|---|---|
| **設定資料** | `dataLabel(x)` | 標籤、片源、影片類型是管理員設的中文。內建 `DATA_EN` 對照，`settings.dataEn` 可覆寫；都沒有就照原樣（品牌名、人名不硬翻） |
| **標點** | `paren(x)`、`PLUS()` | 中文用全形（）＋，英文用半形 () + |
| **階段** | `stageLabel(s)` | 待處理／剪輯中／待審核／已完成／已上片 |

**重點：翻譯只影響「看得到的文字」，不動資料。** 標籤 chip 的 `value`、片源下拉的 `value`、
`vidTagToggle()` 傳的參數一律是原本的中文值 —— 不然存回資料庫就把資料弄髒了。
smoke-v94 會盯著這件事。

---

## 影片封面圖（v95）

**存哪裡**：Firebase Storage，路徑固定 `covers/<影片id>.jpg`。
一支片一張，重傳直接蓋掉，不會愈積愈多；`videos.cover` 只存下載網址。
規則見 `firebase/storage.rules`（要登入、只收圖片、單張 < 2MB，`covers/` 以外一律不開）。

**上傳前一定先壓**（`coverCompress`）：畫到 canvas 縮成長邊 720px、輸出 JPEG q0.72，
一張約 60–90KB。手機截圖原檔動輒 3–5MB，不壓的話 22 個人各傳幾百張就是好幾 GB，
而且每個人翻影片庫都要再下載一次。只縮不放大；透明底的 PNG 會先鋪白（不然轉 JPEG 會變黑）。

**流量的關鍵在快取**：`uploadCover` 送 `cacheControl: public, max-age=31536000, immutable`。
每次上傳 `getDownloadURL` 都會給一組新 token（網址跟著變），所以舊網址可以放心讓瀏覽器
永久快取 —— 同一個人天天翻影片庫也只下載一次。清單與格子的 `<img>` 都掛 `loading="lazy"`，
沒捲到的不會下載。**不設這兩件事的話，縮圖會變成整套系統最大的流量來源。**

**上傳時機**：選完檔就直接傳、直接寫回 `videos.cover`，不等「儲存修改」。
不然使用者傳完圖卻按取消，Storage 會留一張沒人指向的孤兒圖。
移除封面則是先清 `cover` 欄位再刪檔 —— 檔案刪不掉不算失敗（可能早就被蓋掉了）。

**顯示在三個地方**：編輯彈窗左上角（`cv-slot`，點了上傳）、影片詳情（`cv-view`）、
影片庫清單的小縮圖（`coverThumbHTML`，沒封面就維持原本的 ▶ 方塊）。

**影片庫兩種瀏覽方式**（`VID_MODE`）：`list` 清單（原本的表格）／`grid` 圖片（封面平鋪）。
兩種模式共用同一份 `vidVisibleList()`，所以分頁、搜尋、標籤篩選在兩邊行為完全一致。
選擇記在 `localStorage.ecdr_vidmode`（每個人習慣不同，不值得為它多寫一次資料庫）。

---

## 清單上的片名與編號（v96）

| 函式 | 用在哪 | 輸出 |
|---|---|---|
| `vidName(v)` | **有版面的清單**（影片庫列表、封面卡） | 只有片名，去掉後面那串 `#標籤` |
| `vidTitle(v)` | **純文字場合**（確認視窗、toast、操作紀錄） | `編號 片名`，一行講完是哪一支 |

影片編號是系統流水號，每一列都長得差不多。擺在開頭會把真正要看的片名擠掉，
所以清單裡改成**小灰字靠右**（`.vt-code`），片名往前站到最左邊。

**編號在 HTML 裡排在片名「前面」是刻意的**：手機版的片名本來就設成可換行、顯示完整
（`table.responsive .vt-title{white-space:normal !important}`），編號若還占著 flex 的一格，
會把片名擠掉整整一行。所以手機上這一列改成一般區塊排版，縮圖 `float:left`、編號 `float:right`，
片名文字繞著兩者排 —— **一行都不會多**。而浮動元素必須先出現才繞得到，所以順序不能調。
桌機仍是 flex 一排，用 `order:9` 把編號推回最右邊。smoke-v96 會盯著這件事。

---

## 剪片天數是「管理用」資訊（v97）

`claimDayBadge(v)` 算「這支在這個剪輯手上第幾天」：今天領＝新、昨天領＝2、以此類推。
2–3 天轉琥珀色、4 天以上轉紅色。

**誰看得到**：由 `canSeeEditDays()` 統一決定 —— 只有 `boss`／`manager`／`hr`。
剪輯自己的上班計畫**不顯示**（盯著自己的天數只會有壓力，對他要做的事沒有幫助）。
團隊看板是全員都看得到的分頁，所以那裡的天數同樣走這個判斷。

| 畫面 | 誰看得到 | 顯示方式 |
|---|---|---|
| 上班計畫（本人的工作列） | 沒有人 | — |
| 團隊看板 `teamDayCard` | boss / manager / hr | `daySmall()` 小字 |
| 儀表板 `dashEditorCard` | boss / manager | `daySmall()` 小字 |
| 流程中控 `flowStaffCard` | boss / manager | 本來就有的「第N天」pill |

`canSeeEditDays()` 另外擋一次 `VIEW_AS`：`currentRole()` 本來就會解析成被預覽員工的角色，
但被預覽的人若已從名單移除，它會退回登入者自己的角色 —— 那樣預覽出來的畫面就跟員工
實際看到的不一樣了。smoke-v97 會盯著這件事。

---

## 影片編輯彈窗的兩個小約定（v98）

**影片文案（`e_vcopy`）是 `<textarea>` 不是 `<input>`。**
平常 `rows="1"`（跟隔壁輸入框一樣高、不占版面），點下去 `vcopyOpen()` 撐成 6 排。
展開後不收回去 —— 打到一半突然縮回去比占版面更煩。
換成 textarea 之後**換行才存得進 `videoCopy`**（原本是單行 input，貼多行會被壓成一行）；
影片詳情本來就用 `.replace(/\n/g,'<br>')` 顯示，兩邊現在對得上了。

**欄位順序**：封面＋編號／片名 → 毛片連結 → 影片文案 → 參考來源 → **預排上片日期** → 標籤 → …
日期排在標籤上方（v98 從商品頁網址下面搬上來）。

**沒存檔就想離開一定會被擋**，三個出口講法一致（都走 `warnUnsaved()`）：

| 出口 | 行為 |
|---|---|
| × 鍵 `tryExitVideoEdit()` | 提醒＋不關 |
| 點視窗外 `modalBackdrop()` | 提醒＋不關（v98 之前是**靜靜不理**，使用者會以為當掉然後直接重整，改的東西就沒了） |
| 關分頁／重新整理 `beforeunload` | 跳瀏覽器的確認對話框（自訂訊息現在都被瀏覽器忽略，所以只要有取消事件就好） |

「取消編輯」是明確表示要丟掉，直接關、不再問。

---

## 排程與剪輯是兩條獨立的線（v99）

一個人先把日期排好，其他人再照著剪 —— **排日期不需要等剪完**。

**`dayVideoList(date)` 一律算「`scheduledDate` 等於這天的影片」，不看 `stage`。**
v99 之前這裡卡了 `["已完成","已上片"].includes(v.stage)`，結果排了日期但還沒剪完的片
在月曆上完全看不到（當時線上就有 33 支這種片）—— 等於排了也不知道自己排過。
月曆格子的數字＝**這天排了幾支／每日目標**，不分剪完沒剪完（剪片進度看「流程中控」）。

**點月曆某天 → 「排一支影片到這天」**（`openDay` → `odCandidates` / `odSelectHTML` / `odAdd`）：

| | 篩選 | 說明 |
|---|---|---|
| 搜尋 | `OD_Q` | 編號／片名／剪輯 |
| 分類 | `OD_CAT`（預設 `all`） | 全部／還沒剪好的毛片（`raw`）／已剪好的新片（`done`）／舊片（`old`）。由 `odCat(v)` 判定，**互斥且涵蓋全部**，鈕上各帶數量 |
| 只看還沒排的 | `OD_UNSCHED`（預設**關**） | 附加開關，不是主要的篩選方式。濾掉已排在**今天或之後**的；舊片的排程日在過去，所以**不受影響**——不然就不能重播了 |

`odCat(v)`：`vidIsOld(v)` → `old`；否則 `isPublished(v)` → `done`；其餘 → `raw`。
分類鈕的數字算在「排除當天已排過的 ＋ 套用只看還沒排的」之後、**搜尋之前**，
所以清單是空的時候搜尋框也還看得到各類還有幾支。

`odAdd()` 依影片狀態分成兩種寫入，按鈕文字與說明會跟著換：

- **舊片**（`vidIsOld`，已經播過）→ `POST /reuse`：寫進 `schedule.slots` 的重播紀錄，
  **不動它原本的 `scheduledDate`**（存檔位置自動帶入、上傳連結手動補）。
- **其餘**（含還沒剪完的）→ `PUT /api/videos/:id`：直接把 `scheduledDate`（與 `publishTime`）設成這天。

**日期欄位下方的 14 天速覽**（`nextDaysStrip(fieldId)`）：每天一顆「排了幾支／目標」，
排滿轉綠，點一下把日期帶進欄位並標記 `MODAL_DIRTY`（離開才會提醒沒存檔）。
放在欄位下方是因為**手機的日期選擇器是作業系統畫的，沒辦法在它裡面加東西**。

---

## 批次寫入的兩條規矩（v134）

批次動作（指派毛片、收回指派、批次新增、簡繁轉換、語言搬移、成員改名…）
一律走 **`bulkRun(items, fn)`**，不准自己寫 `for … await … catch(e){}`。

```js
const r = await bulkRun(ids, id => window.DB.update("videos", id, patch));
// r = { ok:[…], bad:[…], done:成功幾筆, failed:失敗幾筆 }
bulkToast(r, "已指派 " + r.done + " 支給「" + who + "」", "支");
```

**① 失敗一定要說出來。**
`try{ await update(); n++; }catch(e){}` 然後只報 `n`，就是**假裝成功**：
100 支掉了 30 支，畫面照樣說「已指派 70 支」，那 30 支永遠留在公用池，沒有人會發現。
`bulkToast()` 有失敗就轉紅字並附上失敗數；`logA()` 也要一起記（事後查得到）。
`toast` 只有一格，第二則會蓋掉第一則 —— 成功與失敗**要併成同一句**。

**② 一次一趟太慢。**
`await` 排在迴圈裡＝N 支跑 N 趟來回，期間 `BULK_BUSY=true` 把整個畫面凍住。
以 80ms 一趟計：100 支從 8.0 秒降到 0.8 秒（每批 `BULK_CHUNK`＝10 筆平行）。
用 `Promise.allSettled` 不是 `Promise.all` —— `all` 會在第一個失敗就整批放棄。

**寫入順序的陷阱（`renameMember`）**：先改影片、**全部成功了才動 `users`**。
反過來做的話，中途失敗會讓新名字已經存在，下次再按改名被同名檢查擋住，修不回來。
而且改名要掃 **`videosAll`**（全部公司）不是 `videos`（目前這家），
`editor`／`claimedBy`／**`assignedTo`** 三個欄位都要換 —— 漏掉 `assignedTo`
那支片會被鎖給一個不存在的人，誰都點不開。

**在 `applyState` 裡被呼叫的批次動作不准因為失敗就放開自己的執行鎖**
（`autoMoveOrigLang` 的 `ORIG_AUTO_RAN`）：它的 `finally` 又會呼叫 `applyState`，
放開鎖就是「失敗→重試→失敗」的無限迴圈。

---

## 讀不出來的數字：保留舊值，不准退回預設（v135）

`meta/settings.exchangeRates[loc] = {code, rate, mult}`。

以前是 `parseFloat(val("set_rate_en"))`：欄位空白、打成全形、或數字後面接了字，
都會變成 `NaN`，然後 `(rate>0?rate:1)` **悄悄存成 1**。
後果是海外平台的售價把台幣數字掛上美金符號（10000 元變成 `$10,000`）——
看起來很正常的錯，沒有人會發現。**改成 1 是最糟的答案：既不是使用者的意思，也不是原本的值。**

`readRates(prev)` 的規則：

| 欄位狀況 | 存進去的值 | 警告 |
|---|---|---|
| 合法數字（> 0） | 使用者填的 | 無 |
| 空白／非數字／全形／≤ 0 | **原本存著的那個數字** | 有，講出是哪一格 |
| 元素根本沒渲染出來 | 原本的值 | 無（別的設定畫面照樣存得了） |
| 連舊值都沒有 | 1 | 有 |

用 `Number()` 不用 `parseFloat()`：`"1.2abc"` 要被擋掉，不能只取前面那段。

刻意**不擋下整份設定** —— 匯率跟班表、密碼、標籤是同一顆「確認送出設定」，
為了一格匯率把管理員剛改好的班表一起退回去，比留著舊匯率更討厭。

---

## 唯讀防線：員工視角（`dbBlocked`）

管理員用「員工視角」預覽時 `VIEW_AS` 有值，**任何寫入都不該發生**。
`tests/smoke-v135.js` 會掃原始碼，把「函式內出現 `window.DB.set/update/del/setSettings`」
的 function 全抓出來，每一個都必須有 `dbBlocked()` 或 `VIEW_AS` 守衛，
否則測試變紅。新增寫入動作時只有兩條路：加守衛，或把它加進測試裡的豁免清單並寫清楚理由。

豁免的是「本人在操作、與預覽無關」的路徑：打卡（`clockIn`／`doClockOut`／
`autoCloseOpenShifts`）、登入與密碼（`loginAs`／`ownerLogin`／`setPw`…）。

**特別容易漏的形狀**：`saveVideo()` 先呼叫 `persistNewTags()`、後面才走有守衛的寫入。
守衛不在最前面的話，主要動作被擋下來、附帶的那個副作用卻已經寫進去了。


---

## 兩個影片庫：A 與大流（v137）

`videos.lib`：`""`＝**影片庫A**（既有 610 支天生就是）、`"大流"`＝**影片庫大流**。

| | 影片庫A | 影片庫大流 |
|---|---|---|
| 內容 | 生產中的片 | **已經做完的成品**（以前沒進過系統的舊片） |
| 流程 | 寫腳本→排日期→拍毛片→剪→審→上片 | 直接建檔，四個欄位：檔名、封面、存檔連結、文案 |
| 建檔時的 stage | `待處理` | `已完成`＋`published:true`＋`reviewStatus:"通過"` |

**核心分界：成果 ≠ 生產。**

- **生產面**（毛片庫存、待認領池、審片清單、未拍、剪輯 KPI）→ 大流**一支都不算**。
  它沒經過拍片也沒經過剪片，混進去的話「還要不要去拍片」這種判斷會整個失真。
- **出片面**（月排程、當天已排幾支）→ 大流**一起算**。那是「今天到底出幾支」，不管它從哪個庫來。

### 切法：刻意跟品牌相反

品牌是把「別家的」濾掉；`lib` 是把大流**抽出** `STATE.videos`：

```js
st.videosDF = st.videos.filter(isDF);
st.videos   = st.videos.filter(v=>!isDF(v));   // 只剩影片庫A
```

理由：生產流程有幾十個地方在讀 `STATE.videos`，要看到大流的只有月排程那少少幾個地方。
**讓多數自動正確、少數明確加回來**，比反過來安全得多 —— 改漏一個生產流程的地方，數字錯了不會有人發現。

明確加回來的只有三處，一律走 `allLibVideos()`：`vidxBuild()`（`vid()` 是全系統反查）、
`dayVideoList()`（月排程當天列表）、`odBase()`（排一支影片到這天）。
`tests/smoke-v137.js` 會掃原始碼確認 `allLibVideos()` 的用量不超過 5 處 ——
**生產面不准偷用它**。

### 二創：記在原片底下，不另開一筆

大流的二創跟蝦皮／馬來／海外的二創**不是同一套**。那三種會建立版本殼
（`channel`/`locale` + `sourceVideoId`，另一筆影片記錄）；大流的二創不會：

```js
remakes: [{ id, by, at, note }]   // 直接掛在原片那一筆上
```

名字、封面、存檔資料夾**全部沿用原片** —— 成品本來就都存在同一個資料夾，
所以清單上永遠只有一列，資料夾也只顯示一個。做過幾次寫在名字旁邊（`二創 ×N`）。

寫入走 `dbArrayAdd("videos", id, "remakes", entry)`（伺服器端 arrayUnion，多人同時做不會蓋掉彼此）。

### 權限

`seesDF()`＝`boss`／`manager`／`editor`。海外（`intl`）看不到這個分頁 —— 海外不做大流。
分頁 id 是 `videosDF`，`intl` 的分頁清單因此不再與 `editor` 完全相同（差的就是這一個）。

### 存檔連結顯示成短連結

`dfDriveLink(v)`：一條 Google Drive 網址有 80 幾個字，攤在清單上三支片就把整列擠爆。
顯示成一顆「存檔」超連結，整條網址收在 `title` 裡（要複製還是拿得到）。

### 版本號：月排程上分得出是哪一版

二創沿用原片的名字與 **id**，所以排進月排程會長得一模一樣。排程格（`schedule.slots[]`）
因此多一個 `ver`：**原片＝1（不標，標了只是雜訊）、第 n 次二創＝n+1**，畫面上顯示成一顆數字標籤。

```js
slots: [{ videoId, reused:true, by, at, time, ver }]   // ver 省略或 1 ＝原片
```

排片選單只在「選到的是大流的片、而且真的做過二創」時才長出版本下拉 ——
沒做過二創的片只有一個選項，多一個永遠只能選同一項的下拉是雜訊。
影片庫A 的片一律 `ver:1`，不吃版本選單。

**⚠️ 排程格不能再按 `videoId` 併列。** 以前 `dayVideoList()` 用 `seen` 把同一支片併成一列；
二創跟原片同 id，同一天排原片＋第 2 版就會少一列，月曆上的「已排 N」也跟看得到的列數對不上。
現在每一格各自列一列，並把 `slotIdx` 帶給 `moveReuse()`／`unscheduleReuse()` ——
不指名第幾格的話，搬天與移出永遠動到第一格。

## 逐人權限（v202）

老闆：「這個功能要開權限，現在我的後台都沒有做好，權限還沒有明確可以依照人員新增。」
「不是『管理員』是權限，把我其他員工的各式權限都整合給我在後台設定。」

以前職位決定一切，只有三個旗標（`canAssign`／`canFindAssets`／`outsourced`）能逐人開。
結果是：**想讓 Regina 看「影片成效」，只能把她升成管理員** —— 連設定、成員、回收桶、
操作紀錄一起給出去，中間沒有檔位。

現在每一項功能一個 key，寫在 `app.js` 的 `PERMS`：

| key | 名字 | 職位預設 | 有分頁 |
|---|---|---|---|
| `assign` | 工作指派 | boss, manager | — |
| `find` | 找影片 | boss, manager | `assets` |
| `perf` | 影片成效 | boss, manager, editor | `perf` |
| `output` | 剪輯產出 | boss, hr | `output` |
| `attend` | 出勤 | boss, hr | `attend` |
| `df` | 大流量影片 | boss, manager, editor | `videosDF` |
| `lead` | 主管看板 | boss, manager, hr | — |

v204 起沒有 `remake` 這一項了 —— 二創併進「影片成效」，`perf` 的預設值也因此從
`boss` 放寬成原本 `remake` 的範圍（boss／manager／editor）。理由見下方「二創併回影片成效」。

判斷一律走 `hasPerm(key, name?)`：**職位給的 ∪ `users.perms` 逐人給的 ∪ 舊旗標**。
不要各寫一份條件 —— 改了一邊，另一邊會默默不一樣（v195 的 `canMarkUrgent` 已經吃過一次虧）。

`users.perms` 是字串陣列，只存「額外開的」；職位給的不寫進去也不必寫。
舊的三個旗標照樣算數，**資料庫不用搬**；`setMemberPerm()` 改一項時會把對應的舊旗標
一起動 —— `hasPerm` 兩邊都看，只清一邊等於沒清（取消了他還是有權限）。

### ⚠️ 職位預設值不能動

`tests/smoke-v202.js` 第 ① 段把改這套**之前**的名單抄在測試裡，逐一比對每一項 × 十個職位。
這裡動一個字，就會有人突然多看到或少看到一整頁，而且不會有任何錯誤訊息。

v204 **刻意**動了兩項（測試裡寫明了為什麼）：`remake` 整個拿掉、`perf` 從 `boss`
放寬成 `boss/manager/editor`。其餘六項一個字都沒變。

### ⚠️ 預覽名單上沒有的人 → 一項權限都沒有

`currentRole()` 找不到人時會讀 localStorage 裡**管理員自己**的職位。所以 `hasPerm` 只有在
「就是現在登入的本人、而且不是在預覽別人」時才退回 `currentRole()`，其餘一律回 false ——
否則員工視角預覽一個不存在的名字就借到了管理員權限（`tests/smoke-v196.js` 在守這一條）。

### ⚠️ 海外剪輯（intl）不給中文頁

`zhOnly` 標出來的五項（影片成效／剪輯產出／出勤／大流量影片／主管看板）整頁是中文的，
權限頁上海外那一列不給勾。**前四項有分頁，`myTabs()` 本來就擋；`lead` 沒有分頁，
所以第一版漏掉了** —— `seesLeadBoard()` 因此再擋一道：畫面上勾不到，不等於資料裡不會有。

### 設定／成員／回收桶／操作紀錄不在這張表裡

老闆選的。拿到設定的人可以再把權限發給別人，那等於多配一把管理員鑰匙。
那一項照舊只認 `isOwner()`（比對 `ADMIN_NAME`，不是職位）。

---

## 二創併回影片成效（v204）

v203 讓二創自成一頁（`remake`），三張卡擺在一起。老闆看過之後說：

> 「現在的二創理論上不就該和影片成效是一樣的嗎？只是多了一個『二創』的按鍵，
> 還有小主管能夠指派，然後指派後還能新增回原片的影片資料裡面。」

他是對的。二創殼在資料庫裡本來就是一支普通影片（`channel:"remake"` ＋ `sourceVideoId`），
認領、剪輯中、完成、審片、上片、抓成效全部走既有那一套 —— 差別只有那顆按鍵。
所以 v204 把那一頁拆掉，三塊東西各回各家：

| 原本在二創頁的 | 搬到哪 | 為什麼 |
|---|---|---|
| 二創建議 | **影片成效 → 影片排行**，多一個「依二創建議」排法 ＋ 每列一顆「排二創」 | 那張排行本來就是照觀看排的強片榜，跟二創建議是同一批片、同一件事 |
| 剪輯二創成效 | **影片成效**，接在排行下面 | 它就是成效 |
| 進行中的二創 | **看板（流程中控）** | 誰收到了沒、上片日到了還沒人收 —— 這是生產面，不是成效 |

分頁因此從 11 回到 10（`tests/smoke-v181.js` 釘這個數字）。

### 影片排行的三種排法

| 情況 | 池子 | 排序 |
|---|---|---|
| 有搜尋 | **整個影片庫**（不限成效、不限 5,000 觀看） | 照觀看 |
| 依二創建議 | `rmkPool()`：非版本殼 ＋ 觀看 ≥ 5,000 ＋ 排過上片日且日子到了 | 成效 × 隔多久沒用 × 用過幾次 |
| 依觀看（預設） | 有成效數字的片 | 照觀看 |

⚠️ **熱度是百分位，池子一換分數就全變**，所以「依二創建議」一定要用 `rmkRank()` 的預設池，
不能拿全庫去算。搜尋那條線走 `rmkRank(rmkSearchPool(q))`，分數是在搜尋池裡算的 ——
順序換成照觀看，但「為什麼不推薦」照樣標在旁邊（老闆：**只標不擋**）。

### ⚠️ 影片成效本來看不到大流

`viewPerf()` 一直讀 `STATE.videos`，而 `decorate()` 早就把大流那半邊抽到 `videosDF` 去了。
正式資料實測：**大流 47 支裡有 13 支有成效數字，觀看合計 1,467,885** —— 那 146 萬
從來沒被算進平台總覽，那 13 支也從來沒排進影片排行。成效是出片面不是生產面，
v204 改用 `allLibVideos()`（`tests/smoke-v137.js` 的上限因此 6 → 8，理由寫在那裡）。

### ⚠️「上次二創」不可以退回原片的剪輯

`rmkLastCut()` 在「這支從來沒二創過」時會退回原片自己的剪輯 —— 那在原本
「上次誰剪」那一欄是對的，但這一欄叫「上次二創」，印出來會變成「某某剪過這支的二創」，
而他根本沒剪過，旁邊「剪輯」那一欄還印著同一個名字。沒有二創就留破折號。
（這是在真的瀏覽器上看出來的，測試補在 `tests/smoke-v201.js`。）

### ⚠️「大流量」是核心，被移除的只有畫面

老闆特別澄清過：「不是叫你把大流量的移除，那是我們核心要做的事情」。
找出高流量的片拿來再用，正是整套東西的目的。候選池照樣含大流的片
（公司做過的 5 次二創**全部都在大流**）—— 搬走的是**畫面**，不是資料。

### ⚠️「多久沒用／用過幾次」看的是**平台上真正的發文日**（v205）

老闆在畫面上抓到的：一支片在排行寫「多久沒用 —」，點進去卻看到它 8/12 就發過了。
原因是排序只看**人工填的預排上片日**（`scheduledDate`，那支填 2026-10-10，還沒到）。

正式資料實測，168 支有發文日的片：

| | |
|---|---:|
| 排程日與實際發文日對得起來（7 天內） | 100 支 |
| 差超過 7 天 | **47 支** |
| 排程日還在未來，但早就發了 | **7 支** |
| 根本沒填排程日 | **14 支** |

也就是 **68 支的「多久沒用／用過幾次」是錯的** —— 而那正是二創建議排序的兩個乘數。
最誇張的一支：排程說「32 天沒用、用過 1 次」，實際上三個月內重發了 7 次、最近一次
是 4 天前，系統卻把它排在推薦的第 11 名。

所以 `rmkAired()` 把 `metrics[].postAt` 也算進去。改完之後推薦名單上
**13 支掉出去**（其實幾天前才重發過）、**11 支新進來**（排程日還在未來但早就發了）。

**⚠️ 日期去重就夠了，不要做鄰近日期合併。** 同一天的 FB＋IG 自動算一天。量過正式資料：
相隔剛好一天的 7 對裡，只有 1 對是跨平台時差，其他 6 對都是同一個粉專隔天又發一次
（那是真的重發）。為了修 1 個時差吃掉 6 次真重發，划不來。

### ⚠️「同一支片發了 N 次」不是貼文則數

成效卡底下那一行以前寫「同一支片發了 N 次」，N 取的是**貼文則數** ——
但 FB 一則 ＋ IG 一則是同一次上片發到兩個平台，不是發了兩次。
畫面上會出現「發了 2 次」而旁邊排行寫「多久沒用 —」，兩個數字打架。

改成講**出過幾天**（跟 `rmkAired()` 同一個算法），則數另外講：
「這支片出過 **3** 次，共 5 則貼文」／「同一次上片，共 2 則貼文」。

### ⚠️ FB 觀看數：修好之後，舊的壞數字不會自己好

2026-09-12 修好 Reels 播放數之後，正式資料上還有 **12 列「觀看比讚還少」**
（物理上不可能 —— 沒有人能在沒看過的情況下按讚），最誇張的是「觀看 1、讚 182、分享 29」。

兩個不同的原因：

**① 10 列是舊版寫的殘留。** 同步只重問「留言夠多」或「還在追蹤期內」的貼文，
一則一個月前、留言只有 1 的舊貼文永遠不會被重問，就停在錯的數字上。
→ `looks_broken()`：存下來的那一列如果**觀看 < 讚**，或上次標了 `viewsMissing`，
`needs_insights()` 就再問一次。下一次排程同步自己會修，不用任何人記得下指令。

**② 2 列是修好的版本也抓不到。** 它們的網址是 `facebook.com/<粉專>/posts/<id>`，
不是 `/reel/<id>/` —— `RE_FB_VIDEO` 拆不出影片 id，就從頭到尾沒問過影片。
→ `fb_video_id_deep()`：網址拆不出來的時候，**逐則**去問那篇貼文的
`object_id` / `attachments{target}`。只在拆不出來時才問（275 則裡只有 2 則）。
⚠️ 不可以改成在 `/posts` 清單上要 attachments 的子欄位 —— 會被擋成
`(#12) deprecate_post_aggregated_fields_for_attachement`，整支掛掉。

**③ `viewsMissing` 以前會說謊。** 它寫成「FB 而且沒有影片 id → 不算抓不到」，
用意是對的（圖文貼文沒有播放數是正常的，標成抓不到會變成熄不掉的紅字），
但它把**真的沒問到的影片**也一起吞成 0，畫面上看起來就像「這支片真的沒人看」。
→ `viewsMissing` 誠實記（`view is None`），改在**報告那一段**用 `notVideo` 分兩堆講。

### 用過幾次：不歸零

老闆：「用過幾次 不要四個就歸 0，還是能用，只是上面要註明一個小數字，已經用過幾次。」

`rmkUsedK()` 1 次＝1.0、2 次＝0.7、3 次＝0.4，4 次以後每多一次 ×0.6，**下限 0.1**。
永遠排得出來，只是排在後面。次數本身用 `rmkUsedBadge()` 標在片名旁邊（1 次不標，
4 次以上用警示色），讓人自己判斷還要不要再榨這一支。
真正該擋的是「剛用過」（`rmkTimeK()` 的 30 天冷卻）—— 那是時間問題，不是次數問題。
`rmkWhyNot()` 因此也不再把「已經用過 4 次」當成不推薦的理由。

### 老闆的分頁暫時變成 11 個

`tests/smoke-v181.js` 有一條「不要再回到什麼都塞進導覽列」的上限，本來是 10。
加了「二創」變 11 —— 這是**暫時的**，大流量那一頁拿掉之後就回到 10。
⚠️ 下一次有人想加第 12 個之前，先把大流量收掉。

---

## 二創流程（v201，第三步）

老闆：「一樣要有一個人先安排片源的『上片日期』，和新的片名（原始腳本名和原毛片名
**禁止修改**）給指定的剪輯，他們收到（才等同新片有拿到毛片）才開始剪，然後剪完再次
上傳後我才能再回到第一步，再次追蹤。」

二創＝一筆**版本殼**：`channel:"remake"` ＋ `sourceVideoId` 指回原片。
形狀跟蝦皮／馬來／英／泰那四條線一樣，所以排日期、指派、認領計時、審片、完成、
拖延警示、團隊看板整套直接沿用 —— 沒有第二套流程要維護。

跟那四條線只差兩件事：

| | 蝦皮／馬來／英／泰 | 二創 |
|---|---|---|
| 月曆 | 各自一本（`schedLineOf` 回它自己的線） | **跟原片同一本**（`schedLineOf` 往上找原片，通常是 `tw`） |
| 片名 | 自動加後綴（「（蝦皮版）」） | **排片人現取**；`rawName` 沿用原片，上片後鎖住 |
| 誰發起 | 剪輯自己挑源片、指派給自己 | 有**「工作指派」權限**的人排，指派給某個剪輯 |

> **用詞**：二創拿到的不是毛片，是**舊片素材** —— 那是一支已經上過片的成品。
> 講成「毛片」會讓剪輯以為還要等攝影給檔案。畫面上只有「原毛片名」那一欄
> 照舊叫毛片，因為那本來就是原片毛片的名字。

### 誰能排二創：走既有的「工作指派」權限

`canPlanRemake()` 直接回 `canAssignWork()`，不另外發明一套名單。
老闆要的「工作指派」權限系統裡本來就有：`users.canAssign`（設定→成員的勾勾，正式資料
2026-09 是管理員／經理人 ＋ 泓儒）。排二創跟指派毛片本來就是同一件事 ——
把工作分給誰。共用一個開關，換人時只要改一個地方；兩份定義遲早會不一致。

流程：排片人排「上片日期」＋取新片名＋指定剪輯 → 剪輯在「每日工作」按
**認領開始剪**（＝收到毛片，`claimedAt` 從這裡起算）→ 剪完存回同一個資料夾 →
審片 → 上片 → 成效自動回來，原片視窗的「二創」卡並排顯示。

### 三個必填，一個都不能少

沒日期＝月曆上看不到；沒片名＝清單上跟原片長得一模一樣；沒指定人＝沒有人知道該他剪。
`openRmkPlan()` 三格都擋。

### ⚠️ 殼的 `lib` 永遠是 `""`（影片庫A）

就算原片在大流也一樣。生產面（每日工作、待認領、團隊看板）讀的是 `STATE.videos`，
大流那半邊已經被 `decorate` 切到 `videosDF` 去了 —— 殼放大流＝被指派的剪輯永遠看不到
自己有工作。（它照樣不會污染毛片庫存：`isVersion()` 為真，`rawStock()` 只收源片。）

### 原毛片名鎖住不是規矩問題，而且**上片後才鎖**

成效是拿 `videoCopy`／`name`／`rawName` 去跟平台貼文比對的。名字一改，那支片的成效整批
對不回來。所以 `rmkNameLock()` 會回一句鎖定理由，畫面上 `readonly`，**存檔時再擋一次**
（`saveVideo` 回存舊值）—— readonly 擋得住手滑，擋不住 devtools 或一個開了三天的舊分頁。

⚠️ 但**上片日過了才鎖**（老闆：「鎖死，是在影片上架日過後再鎖，以免要修改」）。
上片之前平台上還沒有這支的貼文，沒有東西會對不上，而那正是最需要能改的時候
（打錯字、片名臨時要換）。判斷在 `rmkSelfAired()`：看**它自己**的上片日到了沒
（或已標 `published`／`已上片`），不看它的二創 —— 鎖的理由是「平台上已經有這支的貼文」，
那是它自己的事。

### 二創的二創掛回原片，但**看得出是題材還是剪輯**

`rmkPlanTarget()`：成效永遠拿**原片**當基準。鏈子一節一節接下去，「比原本好還是壞」
會越比越糊塗（第 3 版比第 2 版好 8%、第 2 版比原片差 60%，那第 3 版到底行不行？）。

老闆補的：「如果已經剪了二創 3 次，每次都退步，那就話題不行了，還是剪輯爛。」
`rmkTrend()` 把同一支片每一次的比值排成一條線（`60% → 45% → 30%`）放在原片視窗上，
並且只在形狀夠明顯時才下判斷：

| 形狀 | 判斷 |
|---|---|
| 三次以上、每一次都比上一次低 | 「這個題材到頂了，不是哪個人剪壞」 |
| 不同人剪、最好 ≥50% 且 ≥ 最差 ×1.8 | 「差在剪輯，不是題材」 |
| 其他 | 只排數字，寫「還看不出是題材還是剪輯」 |

兩三個點本來就撐不起結論 —— 形狀不明顯時不要硬給一句話，那只是把雜訊講得像發現。

### 比值旁邊一定要寫原片年齡

老闆選的是「照算，也拿來排剪輯」。正因為這樣，`rmkSrcAgeDays()` 算出來的天數一定要
擺在旁邊，原片累積 155 天、二創才跑 30 天，比值天生就難看 —— 看得到年齡，才分得出
「這個剪輯不行」還是「這支本來就比得不公平」。超過 60 天的原片在卡片下方直接寫白話警語。

### ⚠️「對到很多則」不等於誤配 —— 要看形狀，不是數量（v202）
**疑似誤配的處理方式，三個版本的演進：**

| 版本 | 做法 | 為什麼不夠 |
|---|---|---|
| ① | 警告印在寫入**後面** | 發現問題卻擋不住問題，等於沒有警告 |
| ② | 整支中止（`return 2`） | 為了 2 支可疑的，擋住另外 166 支正確的 |
| ③ 現在 | **可疑的跳過、其餘照寫** | `--force` 才連可疑的一起寫 |

⚠️ 關鍵是「真的被排除」，不是「印一行警告然後照寫」—— 那會退回版本 ①。
測試盯著 `skip` 集合真的被用在組寫入清單的那個迴圈裡。


原本只看則數：超過 8 則就喊誤配、擋住寫入。那個數字是照 734 則那次大磁鐵訂的。
結果一支寵粉商品片在兩個平台、半年內重發 11 次也被喊成誤配 —— 11 跟 734 是兩回事。

老闆：「這可不該會重覆，如果重覆他就是同一支片，可能重覆發了。」

磁鐵跟重發的**形狀**不一樣：

| | 那堆貼文彼此的文案 |
|---|---|
| **磁鐵** | 都不一樣（幾百個不同商品，只共用一句招呼語） |
| **重發** | 幾乎一模一樣（同一支片、同一段文案，發很多次） |

所以則數超標只是**觸發條件**，接著用 `looks_like_reposts()` 看那幾則彼此的相似度
（兩兩 Jaccard 的中位數），像的就放行。

⚠️ **相似度一定要先扣掉罐頭句再算**。招呼語一長，不扣的話磁鐵會被墊到 0.57 ——
高過門檻，反而被判成重發。扣掉之後：磁鐵 0.37、重發 0.90～1.00，中間空得很開，
門檻怎麼動都不會翻面。`tests/meta-match.py` 有一條專門守這件事。

### ⚠️ FB Reels 的播放數在「影片」上，不在「貼文」上（v202）

老闆看畫面問「fb 怎麼才 5636」。查正式資料：

| | 貼文 | 觀看合計 | 讚 |
|---|---|---|---|
| IG | 139 則 | 2,704,555 | 64,546 |
| FB | 290 則（**288 則是 Reels**） | **5,962**（178 則是 0） | **85,241** |

有一則 **1,152 個讚只有 148 觀看** —— 那不是成績差，是量錯了東西。

拿正式帳號一個一個問（`tools/meta_probe_fb.py`）問出來的：

| 問哪裡 | 結果 |
|---|---|
| 貼文物件 `/{post_id}/insights` | `views`／`post_impressions`／`blue_reels_play_count` **根本沒有**；`post_video_views` 有，但對 Reels **一律回 0** |
| 影片物件 `/{video_id}/video_insights` | `fb_reels_total_plays`＝709／273（總播放）<br>`blue_reels_play_count`＝636／255（初次）<br>`fb_reels_replay_count`＝73／18（重播）<br>`post_impressions_unique`＝603／258（觸及） |

**636＋73＝709、255＋18＝273** —— 加得起來，所以 `fb_reels_total_plays` 就是總播放。

影片 id 從貼文網址拆（`facebook.com/reel/<數字>/`）。
⚠️ **不要改用 `attachments` 去問** —— `/posts` 清單與單則都會被擋成
「(#12) deprecate_post_aggregated_fields_for_attachement is deprecated for versions v3.3 and higher」，
整支腳本會掛掉（2026-09-12 試過）。

圖文／連結貼文本來就沒有播放數，那**不算「抓不到」**（`viewsMissing` 為假、另標 `notVideo`）——
標成抓不到會讓它一直掛在「要查」的名單上，變成永遠熄不掉的紅字。

### 成效歸戶：先認家族，再用上片日期分（v201）

二創沿用原片的腳本與原毛片名，文案幾乎一模一樣 —— 用文字永遠分不出哪則貼文是誰發的。
所以 `meta_match` 的索引單位改成**家族**（原片＋它的每一支二創），先認出是哪一家，
再用**上片日期**決定是家族裡的哪一支（`attribute()`，容忍 `FAMILY_NEAR_DAYS=7` 天）。

**這不只是為了認出二創 —— 不這樣做，原片自己的成效會消失。**
拿正式資料實測（一支片掛 2 支二創）：

| | 原片自己那則貼文 | 二創那則 |
|---|---|---|
| 分開索引（舊） | **對不上**（「有 3 支文案一樣、日期也分不開」） | RMK1 |
| 家族歸戶（新） | 原片 ✓ | RMK1（上片日期差 1 天）✓ |

分不出來就算**原片**：寧可少算一筆二創，也不要把不確定的成效掛到某個剪輯頭上 ——
那個數字最後會變成「這個剪輯適不適任」的證據。
上片連結對得上的話贏過日期（那是最硬的證據），而且連結要比對到**家族裡每一支**。

`df`（罐頭句判定）一個家族只數一次。照筆數數的話，一支片被二創 6 次，它的腳本就在
7 筆資料裡各出現一次 → 被當成罐頭句扣掉 → 這支片的指紋沒了，整家的成效全部對不回來。

### `metricsHist` — 成效快照（v201）

```js
metricsHist: [{ postId, d, views, comments }]   // d＝抓取日
```

Meta 只給「到現在為止的累計」，每次同步都把上一次蓋掉。於是原片是半年前上的、累計
10 萬；二創上了 30 天 3 萬 —— 系統會說「只有原本的 30%」。**那句話是假的**：我們根本
不知道原片它自己前 30 天拿多少，搞不好也才 2.5 萬，那這個二創其實是贏的。

這個數字沒有人存過、也補不回來（老片就是沒有），只能從現在開始存：每次同步替還在
追蹤期內的每一則貼文記一個點，上片超過 `HIST_MAX_DAYS=35` 天就不再記，一則最多留
`HIST_MAX_PER_POST=15` 個點。洞察沒給數字的（`viewsMissing`）不記 —— 空的不是 0。

被二創過的原片（`remake_parents()`）一律繼續量，留言再少也要量：原片的數字停在半年前、
二創的數字是這個月的，那個比值就不是在比剪輯，是在比誰的數字比較新。

> **老片的比值怎麼看**：老闆選的是「照算，也拿來排剪輯」。所以比值照算、照排，
> 但每一列都把原片的年齡寫出來（`rmkSrcAgeDays`）。等新片累積兩三個月，
> `metricsHist` 就有「第 30 天對第 30 天」可以比，那時候的比值才是真的。

### 看結果：成效頁的「剪輯二創成效」

`rmkCompare(二創)` 回 `{r, basis, age}`：兩邊都有第 30 天的點就回 `basis:"same"`（真的比值），
否則退回累計並帶出原片年齡（`basis:"total"`）。畫面上兩種都會標出來是哪一種。

`rmkViewsAtAge(v, 30)` 要**每一則貼文都有**第 30 天的點才算數 —— 一支片在兩個帳號各發
一次，只拿到其中一則就去比，等於拿半支片比整支片，那比沒有數字更糟。

剪輯排行用**中位數**不用平均：一支爆片就能把一個人的平均拉到天上，那不叫穩定。
還沒有數字的算「進行中」，不進比值（沒有數字不等於零分）。另外一欄是「他分到的原片
平均幾天」—— 有人平均分到 150 天的老片，比值難看不一定是他的問題，這一欄就是要讓
分配的人看見這件事。

### 二創算一次「再用」

`rmkAired(v)` 把它的二創的上片日期也算進去（還沒到上片日的不算）。少了這一段，一支片
被二創三次之後，建議選單上還是寫「用過 1 次、120 天沒用」，然後它會一直排在最前面被
推薦去二創第四次 —— 跟老闆說的「也不能太常用」正好相反。

`remakesOfSrc()` 走 `rmkIndex()` 建的表（快取靠陣列身分認，跟 `allLibVideos` 同一招）：
排序那裡是「每支片都問一次」，掃全庫的話 1,045 支就變成一百萬次比對。

⚠️ **但有搜尋的時候，一律照觀看排，不照二創分數排。**
老闆：「他還是要能被排列出來（如果我要找強片為了某個品項銷售）。」
有搜尋＝他在找「這個商品最強的那支片」，不是在找「現在最適合二創的片」。
照分數排的話，一支二創過三次的 10 萬觀看強片會沉到一堆沒人看過的新片下面。
二創狀態照樣標在旁邊（`rmkWhyNot`：「18 天前才用過」「已經用過 4 次」）—— **只標不擋**。

### ⚠️「上次誰剪」與「上次二創幾成」必須指同一個人

第一版兩個值各自取，畫面上就出現「巧芸　上次二創 50%」—— 那 50% 是陳鋒剪的，
巧芸那支還在剪。同一格裡兩個數字指到不同的人，看的人一定誤會。
`rmkLastCut()` 一次回傳 `{who, c}`：有成績就都取最近一支**有成績的**，都還沒有成績
就只顯示最近被指派的人、不給數字。

### 大流的燈號

大流沒有毛片這一步，標「缺毛片」會變成又一個永遠熄不掉的紅字（跟 v136 修掉的
「缺上片連結」同一類病）。大流只檢查兩件它真的該有的：**缺存檔連結、缺文案**。


---

## 為什麼會卡，以及兩道防線（v138）

員工反映「很卡」。實測（正式資料 777 支影片、剪輯 泓儒 名下 401 支）：
**一次同步要 586 ms，整頁 4692 個 DOM 節點。** 兩個原因疊在一起，都不是新功能造成的。

### ① 六個訂閱各自重畫一次 → `fb.js` 的 `push()` 要節流

`fb.js` 掛了六個 `onSnapshot`（settings／users／videos／schedule／tasks／shifts），
每一個進來都直接 `window.__onState(raw)`。開機時六個幾乎同時到 ＝ **同一份資料被完整
重畫六遍**，三秒多的全畫面凍結。而且之後全公司任何人改任何東西，每個人都要再重畫一次；
`bulkRun` 一次送 10 筆更是引發一連串快照。

節流規則（`PUSH_GAP = 150ms`）：**頭一次立刻畫**（不然登入畫面會多等），
同一個窗口內的後續通通併成最後一次。

### ② 大清單要「打開才畫」，不是「畫好再收起來」

「建立二創版本」那張卡的來源清單是**所有舊片**（347 支）＝ 3110 個 DOM 節點，
佔掉剪輯整頁的 77%。收在 `<details>` 裡**沒有用** —— 關著的 `<details>` 內容仍然在 DOM，
建立節點與解析 HTML 的成本照付，只有排版省掉。

清單不能截斷（v121：要動手處理的清單一律不截斷），所以改成 **`data-lazy` ＋ 打開才填**：

```html
<details class="fold" data-fold="…" data-lazy="shopee">
  <summary>挑一支舊片來做<span class="n">347</span></summary>
  <div id="shp_list"></div>   <!-- 收起來時是空的 -->
</details>
```

`toggle` 監聽器看到 `data-lazy` 且 `open` 就呼叫 `lazyFill(zone)` 把清單填進去；
重繪時如果 `foldIsOpen()` 為真就直接內嵌（開著的摺疊不會因為同步而變空）。

**結果：一次同步 586 ms → 158 ms，節點 4692 → 949。** 管理員本來就不受影響（167→183 ms）。

> 以後再加「幾百筆以上、而且不是一進來就要看」的清單，一律用這個模式。
> 判斷方式：`document.getElementById("view").querySelectorAll("*").length` 超過 ~1500 就該檢查了。


### 誰該下載影片資料（v138）

**判斷依據不是「他有沒有影片庫分頁」，而是逐頁比對過「拿掉影片資料，畫出來有沒有變」。**

| 職位 | 每一個分頁拿掉影片資料 | 結論 |
|---|---|---|
| `mkt`／`svc`／`ship`／`cs`／`hr` | **完全一樣** | 不訂閱 |
| `editor`／`manager`／`boss`／`intl` | 不一樣 | 訂閱 |

所以 `videos` 改成按需訂閱（`window.DB.watchVideos()`，跟 `watchLogs` 同一套），
由 `render()` 依 `needVideos()` 呼叫；`watchVideos` 自己防重，呼叫幾次都只有一條訂閱。

以後新增職位或新增卡片，請照同一個方法驗一次（`tests/smoke-v138.js` 有現成的比對），
**不要用猜的** —— 團隊看板會顯示剪輯的產量，看起來像是人資要用，實測他那兩頁完全沒差。

### 操作紀錄：日期與筆數兩個條件都要

```js
query(collection(db,"logs"), where("at",">=",LOGS_FROM), orderBy("at","desc"), limit(want))
```

**只用日期不設上限會反過來變慢。** 這個系統平均一天產生 **138 筆**操作紀錄，
所以「最近一個月」＝ **3785 筆／519 KB**，比原本的「最近 300 筆／39 KB」**多 13 倍**。

日期是「不要翻到太舊的」，筆數才是「一次別下載太多」—— 兩件事，兩個都要。

> 順帶一提：3.2 MB 那個數字是 Firestore REST API 的封裝格式（每個欄位包一層型別描述），
> 不是真實傳輸量。777 支影片的純 JSON 只有 **0.72 MB**（平均一支 0.9 KB）。
> 量傳輸量請用純 JSON 長度，不要用 REST 回應的長度。


### ⚠️ 按需訂閱的陷阱：時機，不是有沒有訂（v140）

v138 把影片改成按需訂閱，但**只在 `render()` 裡呼叫 `watchVideos()`** ——
那要等畫面先畫完，中間多出一個「畫面全部畫出來了、影片還在路上」的空窗期。
海外同事在那幾秒裡看到空清單，而且任何動到影片的操作都會走到
`route()` 的 `if(!v) throw 找不到影片` ——
使用者理解成「**我輸入的資料不見了**」。

**規則：按需訂閱只能決定「要不要下載」，不能延後「什麼時候開始下載」。**
`fb.js` 在開機的訂閱區就依 `localStorage.ecdr_role` 判斷並訂閱，跟其他集合並行；
`app.js` 在 `render()` 裡那一行保留當保險（換人登入時補訂）。

`NO_VIDEO_ROLES` 在 `app.js` 與 `fb.js` 各有一份，**必須一致** ——
`tests/smoke-v140.js` 會比對兩邊，不一致就變紅。
`fb.js` 讀不到職位時一律下載（寧可多下載，不能少）。

**「還沒載完」與「真的找不到」要講不同的話。** `videosLoading()`：
需要影片、但訂閱還沒回來或一支都沒到 → 訊息是「影片資料還在載入中，請等幾秒再試一次」。
講成「找不到影片」就是在告訴使用者他的資料不見了。


---

## 中文欄位配英文欄位（v141）

主編輯視窗裡兩組並列：**原始片名 → 英文片名**（`nameEn`）、**影片文案 → 英文腳本**（`videoCopyEn`）。
這兩個欄位資料庫早就有，以前只有海外二創的視窗填得到；現在台灣同仁寫完中文就能順手把英文準備好。

翻譯刻意做成**半自動**（`enFieldHTML()` ＋ `trOpen()`）：

1. 英文欄位的標籤旁邊一顆 `.tricon`（文A）
2. 點下去 `window.open(gtranslate(中文,"en"), "_blank", "noopener")` ——
   **中文已經帶在網址裡**，人不用再貼一次過去
3. 人把結果複製貼回英文欄位，之後隨時可以自己改

**不串翻譯 API 是刻意的**：翻出來的東西一定有人看過才會存進資料庫。

- `trOpen(srcId)` 讀的是**那一格當下的值**（`val(srcId)`），不是資料庫裡的舊值 ——
  使用者剛改完中文還沒存也要翻得到。
- 中文是空的就不開視窗，並且用紅字說一聲（開了也沒東西翻）。
- 英文欄位**不跑 `zhTW()`**（簡繁轉換是給中文的），只 `trim()`。

> ⚠️ 測試 `.tricon` 那顆按鈕時：`window.open(..., "noopener")` 開出來的視窗跟原頁**沒有 opener 關係**，
> Playwright 的 `page.waitForEvent("popup")` 不會觸發。而且這個環境連不到 translate.google.com。
> 要驗就**攔 `window.open` 檢查網址** —— 那本來就是我們該負責的部分。

`文` 這個字是圖示字形（文A），不是漏翻譯的介面文字，已列入 `audit-lang.js` 與 `smoke-v94.js` 的例外。
