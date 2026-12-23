# 開發與維護規範

修改這個系統之前請先讀完。不論是自己改程式，或請 AI 幫忙改，都照這份規範。

## 1. 紅線（絕對不能做）

| 不能做 | 原因 |
| --- | --- |
| 把 `data/`、備份檔、匯入檔、xlsx、csv、json（`package.json` 除外）放進 GitHub | repo 是公開的，裡面有會員個資。push 前一定跑 `git status` 確認 |
| 升級 Firebase Blaze 付費方案，或使用需要付費方案的功能（Cloud Functions、Cloud Storage） | 系統設計為完全免費，不能有帳單 |
| 在程式、資料庫或設定裡存密碼、身分證字號、金融帳號、信用卡號 | 外流風險；扣繳需要的身分證字號只寫在紙本領據 |
| 放寬 `firestore.rules`，就算只是暫時測試（例如 `allow read, write: if true`） | 規則一旦放寬，任何人都能讀寫全部資料 |
| 真的刪除收支或收據；修改已開立收據的內容；修改或刪除操作紀錄 | 財務資料只能作廢、補發，要留下完整軌跡 |
| 使用 `innerHTML`、`eval`、`new Function`、inline script、inline style | 防止 XSS；CSP 也會擋 |
| 為了新功能隨意把 CSP 放寬 | 要開放新網址時，只加必要的那一個，並在 commit 說明 |
| 把印章圖檔放進 `img/` 或 GitHub | 印章只存在 Firestore 的 `settings/seal` |
| 修改 `js/vendor/firebase.js` | 這是打包好的 SDK，要更新請照第 6 節重新打包 |

## 2. 資料與財務規則

- **金額**：一律用整數「元」，不用小數。外幣金額與匯率另存，台幣金額仍是整數。
- **日期**：資料一律存 `2027-01-05` 格式；畫面與列印一律顯示民國年（`116/01/05` 或「中華民國 116 年 1 月 5 日」）。不要再加西元選項。
- **編號**：
  - 收支憑證編號（收／支／轉／調 + 民國年 + 流水號）連續，作廢不重用。
  - 電子收據號 `E116-0001` 連續，作廢不重用，補發用原號碼。文件 ID 必須是 `R` + 收據號（規則有檢查）。
  - 科目代碼、會員系統編號（M0001）建立後不能改。
- **每次寫入**：經過 `store.js` 的 `saveDocument`，同時檢查 `rev`、版本號 +1、寫一筆 `audit`。不要繞過它直接寫 Firestore。
- **鎖定**：期初日之前的收支不計入；補助案「已送件」、年度「已結帳」後相關收支鎖定，解鎖要填原因。
- **收據**：
  - 一定要對應已登記的收入，金額不能超過那些收入還沒開收據的部分。
  - 開立後只能改 `status`、`voidReason`、`reissues`、`reissueLog`、`driveId`、`sentAt`、`sentTo`、`email`、`outputs`（`receipts.js` 的 `MUTABLE_FIELDS` 和 `firestore.rules` 要一致）。
  - 每張收據保存開立當時的學會資料（`org`），之後改設定不影響舊收據。
- **管理者 email**：`firestore.rules` 和 `js/firebase-config.js` 的 `ADMIN_EMAIL` 必須一致。
- **補助案**：116 年度國科會只核定「業務費—學術推廣活動」，學報出版支出不能列在補助案下。
- **預收**：收支的 `deferrals`（`[{year, amount}]`）是這筆收入中屬於以後年度的金額；`subjectTotals` 會扣掉並在該年度加回，`balanceSheet` 列為負債。由會員「預繳」自動產生，不要手動算在別的科目。
- **手續費**：支出的 `feeType`（付款／收款／國外）；手續費一律列「學會事務運作」，不要列在補助案。
- **會員大會報表**：說明欄自動產生（`meeting.js`），手動修改存在 `settings.reportNotes[民國年]`（鍵：`note:科目`、`diff:科目`、`over:科目`、`why:科目`、`bnote:科目`、`prevBalance`）。報表、摘要、明細表**不可出現個人姓名**：收入只寫人數，扣繳所得寫「（N 位）」。
- **文件櫃、對外補助**：存在 `settings.documents`、`settings.subsidies`（只存名稱、連結與狀態，檔案在雲端硬碟）。連結一律用 `isSafeUrl` 檢查只接受 https。Word 檔用 HTML 格式的 `.doc` 產生，所有文字都要經過 `escapeHtml`。
- **活動紀錄**：存在補助案文件的 `activities`，照片縮圖很小（160px），每場最多 8 張，避免 Firestore 單一文件超過 1 MB。參與者只記人數，不存名單。
- **登入**：記在裝置（`browserLocalPersistence`），閒置登出用 `localStorage` 的 `memberInfo.lastActive` 判斷，不能拿掉。localStorage 只能放排序、上次用的帳戶等偏好，**不能放會員或財務資料**。

## 3. 程式規範

- **檔案分工**
  - `index.html`、`html/`：只放頁面骨架（每頁相同的 CSP、header、main、footer，只換標題和 script）。
  - `css/style.css`：全部樣式；顏色、間距用 CSS 變數；手機版放在 `@media screen and (max-width: 760px)`，列印放在 `@media print`。
  - `js/`：
    - 計算（不碰畫面與資料庫，方便測試）：`logic.js`、`finance.js`、`receipts.js`、`remind.js`、`meeting.js`、`grantwork.js`、`dates.js`、`pdf.js`
    - 資料存取：`store.js`（Firestore）、`drive.js`（雲端硬碟）
    - 畫面：`app.js`（共用外框、搜尋框、手機快速列）、`ui.js`、`forms.js`、`sort.js`（排序、快速篩選）、`receipt-render.js`、`receipt-ui.js`、`pages/*.js`
    - 手機 App：`manifest.webmanifest`、`sw.js`。service worker 只能快取本網站的靜態檔，**不能快取 Firebase／Google 的回應或任何資料**；改了外框要把 `sw.js` 的 `CACHE` 版本號 +1。
- **寫法**
  - ES modules，不用建置工具，不加外部套件或 CDN（Google 登入元件除外）。
  - 每個函式寫 JSDoc 型別；要能通過 `tsc --checkJs --strict`。
  - 畫面元素用 `ui.js` 的 `el()` 建立，文字一律走 `text`（`textContent`）；表單用 `forms.js` 的元件。
  - 介面文字用繁體中文、白話；錯誤訊息要說清楚怎麼修正。
  - 新頁面要顧手機版和列印版。
- **新增欄位時**
  - `store.js` 的 `normalize…` 要補預設值（舊資料沒有這個欄位也要能讀）。
  - 用到這個型別的物件常數（例如新增收支的空白資料）都要補上，`tsc` 會提醒。
  - 會改到 Firestore 結構時，同步更新 `firestore.rules`、`README.md` 的資料結構表、備份與還原（`reports.js` 的 `backupJson`、設定頁的匯入）。

## 4. 修改流程

1. 先討論要改什麼，確認後才動程式。
2. 改之前到「設定 → 備份」下載一份 JSON 備份。
3. 本機測試：
   ```
   python3 -m http.server 8000      # 開 http://localhost:8000
   node tests/run-tests.mjs         # 計算邏輯測試
   ```
   新增計算功能時，在 `tests/run-tests.mjs` 補測試。
4. 手動測試清單：
   - 登入、登出、閒置登出
   - 新增、修改、作廢收支；上傳憑證照片
   - 開立收據（單張、批次）、下載 PDF／JPG、補發、作廢
   - 匯入明細、報表、列印、移交匯出
   - 手機版畫面（瀏覽器開發者工具切到 390px 寬）
5. 更新 `js/firebase-config.js` 的 `APP_VERSION`。
6. commit 訊息寫清楚改了什麼；push 前跑 `git status` 確認沒有個資檔案。
7. 改了 `firestore.rules`，記得貼到 Firebase 主控台並「發布」。

## 5. 常見風險與對策

| 風險 | 對策 |
| --- | --- |
| 程式寫錯，在迴圈裡一直讀資料庫，吃光每天 5 萬次的免費讀取額度 | 一律透過 `loadAll()` 的快取讀資料；不在迴圈裡呼叫 `getDoc`／`getDocs` |
| 手機和電腦同時編輯同一筆 | 存檔時檢查 `rev`，衝突會提示重新整理 |
| 雲端硬碟授權過期（約 1 小時） | 再按一次上傳，會重新跳出授權 |
| 照片已上傳，但收支沒存 | 雲端硬碟會留下沒有連結的檔案，可手動刪除；不影響帳 |
| 收據存根沒上傳成功 | 收據頁有「存根聯存到雲端硬碟」可重試 |
| 新功能被 CSP 擋住 | 看瀏覽器主控台錯誤，只加必要的網址 |
| GitHub Pages 還在顯示舊版 | 等幾分鐘，或強制重新整理（Cmd + Shift + R） |
| 郵局網頁改版，明細解析失敗 | 修改 `finance.js` 的 `parsePassbook`／`parseGiro`，並在測試補上新格式 |
| 收據在不同電腦字型略有不同 | 用 Mac 或 iPhone 開立最穩定；內容不受影響 |
| 重複匯入同一份明細 | 系統用 `importKey` 自動跳過 |
| 收據重複核銷 | 同號碼印幾次都一樣；浮水印寫明抬頭；補發不換號 |
| 誤刪會員或資料錯亂 | 從 JSON 備份還原（第 7 節） |
| 稅法、補助規定改變 | 扣繳類別、期限、宣告文字都只是提醒，以主管機關當年公告為準，必要時修改 `finance.js`、`receipts.js` |

## 6. 更新 Firebase SDK

在專案以外的資料夾操作（不要把 `node_modules` 放進 repo）：

```
mkdir fb-build && cd fb-build
npm init -y
npm install firebase esbuild
cat > entry.js <<'EOF'
export { initializeApp } from 'firebase/app';
export {
  getAuth, setPersistence, browserSessionPersistence, browserLocalPersistence, GoogleAuthProvider,
  signInWithPopup, signOut, onAuthStateChanged
} from 'firebase/auth';
export {
  getFirestore, doc, collection, getDoc, getDocs, writeBatch, increment, serverTimestamp,
  runTransaction, query, where
} from 'firebase/firestore';
EOF
npx esbuild entry.js --bundle --format=esm --minify --outfile=firebase.js
```

把產生的 `firebase.js` 覆蓋 `js/vendor/firebase.js`，本機測試登入與讀寫都正常再 push。

## 7. 資料救援

- **從備份還原**：設定 → 匯入／還原 → 選 JSON 備份檔（要連設定一起還原就勾選「同時還原設定」）。同編號資料會被覆蓋，其他不受影響。
- **雲端硬碟的檔案**：在雲端硬碟對檔案按右鍵 →「檔案資訊 → 管理版本」可找回舊版；誤刪的檔案在垃圾桶保留 30 天。
- **印章圖檔**：不在備份檔裡，遺失時重新上傳即可。
- **操作紀錄**：設定 → 操作紀錄，可查每次修改前後的值，用來手動復原。
