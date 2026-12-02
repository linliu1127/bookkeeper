# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 專案性質

手機優先的記帳網頁（PWA），UI 與 commit 訊息皆為繁體中文。**純靜態 HTML/CSS/vanilla JS：無框架、無建置步驟、無外部 CDN**，必須能離線運作（離線優先）；所有帳目只存在使用者手機瀏覽器本機，不得把帳目上傳到任何雲端服務。**唯一的連網例外**：債券區與股票區使用者手動按「刷新價格」時，只把股票／ETF 代號與日期（美股另查美元匯率）送到 FinMind（唯讀），不送任何持股數量或金額；失敗只提示並保留舊價，不影響其他功能。不得新增其他連網行為。部署在 GitHub Pages（`main` 分支根目錄，repo：`linliu1127/bookkeeper`）。

## 指令

- 本機預覽：`python3 -m http.server 8000`，開 `http://localhost:8000`（service worker 只在 HTTPS 或 localhost 註冊）。
- 沒有 package.json、linter 或測試框架，repo 內也沒有測試檔。`calc.js` 與各 `*-core.js` 是不碰 DOM 的 UMD 純函式模組，可直接 `require()` 用 node 寫臨時測試；語法檢查用 `node --check <file>.js`。
- 部署即 `git push`，Pages 約 1 分鐘後更新。

## 架構

載入順序固定（`index.html`）：`calc.js` → `store.js` → `categories.js` → `backup.js` → `report-core.js` → `budget-core.js` → `invest-core.js` → `bond-core.js` → `stock-core.js` → `app.js` → `report.js` → `catedit.js` → `budget.js` → `invest.js` → `bond.js` → `stock.js`。模組靠全域變數互相呼叫（`Calc`、`Store`、`Categories`、`Backup`、`ReportCore`、`Report`、`CatEditor`、`InvestCore`、`Invest`、`BondCore`、`Bond`、`StockCore`、`Stock`），沒有 import。

- **`store.js`**：資料唯一來源。`Store.entries` 是**單一陣列物件，全程原地修改**（`length = 0` + `push`），其他模組都持有它的參照，不要重新賦值。主存 IndexedDB，同步寫 localStorage 當保險，啟動時要求 `navigator.storage.persist()`。修改後須呼叫 `Store.save()`。
- **`app.js`**（一個大 IIFE）：流水帳列表、新增／編輯表單與計算機、復原／重做、月份／整年篩選、側邊抽屜、設定頁與還原流程。透過 `window.BK = {CATS, entries, fmt, h, iconOf, toast, openOverlay, closeOverlay, catData, catsChanged, reportCats}` 把共用工具交給 `report.js`／`catedit.js`；類別資料見下方「類別」一條。DOM 一律用 `h()` 建立並用 `textContent`，不要用 innerHTML 拼接資料。
- **全螢幕頁面**（新增表單、設定、報表）都走 `openOverlay()/closeOverlay()`，它會 `history.pushState`，讓 Android 返回鍵先關頁面。側邊抽屜刻意**不**進歷史紀錄（避免與 `history.back()` 競態）。
- **復原／重做**記錄的是操作（add/edit/del），只存在記憶體，關閉 App 即清空；「從備份還原」整批匯入不納入並會清空歷史。
- **`backup.js`**：用 File System Access API（`showSaveFilePicker`）寫入使用者選定的固定 JSON 檔。**實測只有 Chrome Android 有此 API，Brave 沒有**；不支援時設定頁不會出現「設定自動備份檔」，退回手動匯出（檔名帶日期時間，避免 `(1)` 堆積）與「未備份變更」計數提醒。檔案授權的 `requestPermission` 必須在使用者點擊中呼叫，所以綁在「儲存」按鈕的同一次點擊（`onSave` 內須先於任何 `await`）。備份檔格式 `{version:2, exportedAt, entries, categories}`，還原以 `id` 合併帳目、類別以名稱聯集合併（再補上帳目用到但清單沒有的名稱），並逐筆驗證；缺 `categories` 的檔案照常還原。
- **類別（`categories.js` / `catedit.js`）**：類別不再寫死。`categories.js` 是不碰 DOM 的 UMD 模組，集中所有規則（新增／刪除／改名、重複與長度檢查、合併、`normalize` 清理壞資料、`withUsed`）。清單 `catData = {expense:[{name,icon,subs[]}], income:[…]}` 存在 `Store.kvSet('categories')`，內建預設在 `Categories.defaults()`（改預設只影響新安裝；既有清單要另做一次性升級，如 `upgradeInvest`）。收入與支出的「股票」「債券」都預設子類別「價差」（獲利記收入、虧損記支出；投資區只補不刪），買賣本金不進流水帳。`app.js` 的 `CATS`（`[名稱, 圖示]` 視圖）由 `syncCats()` **就地重建**，其餘程式照舊讀 `CATS`；報表改用 `BK.reportCats()`（清單 ∪ 帳目實際用到的名稱）。帳目以**名稱字串**記類別，另有選填 `sub`（子類別，沒有就不寫）；因此刪除類別不改帳目，同名重建會自然對回舊帳目，改名則批次替換帳目並須清空復原紀錄（`BK.catsChanged({entriesChanged:true})`）。`catedit.js` 只管編輯器畫面。
- **`report-core.js` / `report.js`**：報表運算與繪圖分離。core 負責彙總、月份範圍、月序列、圓餅圖角度、座標刻度；`report.js` 用手寫 inline SVG 畫圓餅圖與折線圖。`monthlySeries(..., until)` 對「未來且無資料」的月份回傳 `null`（圖上斷線，不補 0）。圖表配色是 `style.css` 內 `--c1..--c8`／`--c-other`（已用 dataviz 技能的 validate_palette 驗證，順序固定）；超過 8 類時圓餅圖合併尾端成灰色，但下方表格仍逐一列出。
- **預算（`budget-core.js` / `budget.js`）**：`budgets = {year, month, cats:{類別名稱:月預算}}`（只含支出，年度／月總預算為固定金額），存 `Store.kvSet('budgets')` + localStorage 保險副本，備份檔新增選填 `budgets` 欄位（還原只補本機沒有的欄位）。`budget-core.js` 是純函式（已支出彙總、進度、改名、合併）；`budget.js` 是設定頁，入口為流水帳頂端 `#budget-bar` 與抽屜「預算」；新增／編輯表單的 `#f-budget` 由 `app.js` 的 `paintFormBudget()` 顯示該類別當月已支出與預算（編輯時扣掉自己）。類別改名時 `catedit.js` 會同步搬移預算 key，刪除類別則保留預算。
- **投資理財（`invest-core.js` / `invest.js`）**：入口為抽屜「投資理財」，分定存／債券／股票三分頁：定存（定期儲蓄存款・整存整付・**按月複利**：年利率÷12 逐月滾入本金）在 `invest.js`，債券與股票見下方各條。資料 `invest = {version, deposits:[{id, name?, label, principal, startDate, months, rate(%), done, createdAt}]}`，存 `Store.kvSet('invest')` + localStorage 保險副本，備份檔新增選填 `invest` 欄位（還原以 id 合併、本機優先）。`invest-core.js` 是純函式（到期日、預期／應計利息、`cashflows()`、`xirr()`、統計）；`cashflows()` 每筆帶 `ref`＝定存 id，為日後整合股票／債券的總報酬率與 XIRR 預留。
  - **與流水帳的連動靠「推導」，不另存同步欄位**：某定存的已領利息 = 流水帳中 `收入 › 定存利息 › label` 的帳目加總（`InvestCore.payoutOf`）。`label` 在建立時產生並儲存（名稱，沒填則「10萬・開始日」，須在所有定存、流水帳已用 sub、手動子類別中唯一，重名加 ` #2`）。因此在流水帳選該子類別記一筆收入就等於登記領息，反向亦然。
  - `app.js` 的 `syncManagedSubs()` 讓「定存利息」的子類別 = 手動子類別 ∪ 進行中定存 label − 已完結定存 label（完結後子類別自動消失但舊帳目的 `sub` 保留），並讓「債券」的子類別 = 所有 ETF 代號（刪除 ETF 才移除）、「股息」的子類別含所有股票代號、有股票價差獲利時在「股票」補上「價差」（只補不刪）。**啟動、定存異動、`doRestore`（須在 `Categories.ensureUsed` 之後，否則已完結的 sub 會被補回）、`catsChanged` 都要呼叫**。
  - 定存改名須同步替換帳目的 `sub`（`BK.relabelEntries`，會清空復原紀錄）並自己移除舊 label 子類別；刪除定存可選擇保留或一併刪除利息帳目（一併刪除走逐筆 `del` 復原操作）。`catedit.js` 對自動產生的子類別停用改名／刪除，「定存利息」類別不可改名。
- **債券（`bond-core.js` / `bond.js`）**：投資理財的「債券」分頁，台股債券 ETF（例如 00679B），可多檔、定期定額分批買、可賣出。資料 `bonds = {version, funds:[{id, code, name?, url?, price?, priceDate?, priceAt?, duration?:{value,date}}], trades:[{id, fundId, date, type:'buy'|'sell', shares, price, amount, ytm?}]}`，存 `Store.kvSet('bonds')` + localStorage 保險副本，備份檔新增選填 `bonds`（還原以 id 合併；代號相同的 ETF 視為同一檔，交易改掛本機那檔）。買賣只記成交價、股數、**實際總金額**（買＝實付、賣＝實收，手續費自然含在成本內，畫面只顯示推算值不另存）；成本採**平均成本法**，賣超過當時持股會被拒絕（新增、編輯、刪除交易都先用 `BondCore.validate` 檢查）。`bond-core.js` 是純函式（`position`、`fundStats`、`summary`、`cashflows`、`parseFinMind`），XIRR 重用 `InvestCore.xirr`；沒有價格且仍有持股時，市值／損益／XIRR 為 `null`（畫面顯示「請先刷新價格」）。
  - **配息同樣靠推導**：某檔配息 = 流水帳 `收入 › 債券 › 代號` 的帳目加總；投資區「登記配息」走 `BK.addEntry()`，在流水帳選該子類別記帳也等於登記配息。代號建立後不可改（改要刪除重建）；刪除 ETF 時可選擇保留或一併刪除配息帳目。
  - **價格刷新**（連同股票區的刷新）是專案唯一的連網行為（見上方「專案性質」）：`bond.js` 的 `refresh()` 逐檔呼叫 FinMind `TaiwanStockPrice`（已實測有 CORS、不需金鑰；官方 TWSE／TPEx API 沒有 CORS，瀏覽器不能直接用），只更新價格，用 `BK.saveBonds(true)` 存檔（不算「未備份變更」）。`sw.js` 只攔截同源請求，跨網域不會被快取。
  - 買入可選填「買入時 YTM」（用來算加權平均買入 YTM）；每檔手動填「目前存續期間」，超過 90 天沒更新會提醒。YTM／存續期間網路上查得到但投信官網沒有 CORS，自動抓需另架轉送服務，目前刻意不做。
- **股票（`stock-core.js` / `stock.js`）**：投資理財的「股票」分頁，台股與美股（台灣券商複委託、台幣扣款）。美股 `market:'us'`：成交價／現價是美元、股數可到小數 5 位，金額與損益一律台幣；市值用共用匯率 `stocks.fx`（`USStockPrice` + `TaiwanExchangeRate` 即期買入），不算兩平價，今日漲跌台美分開。資料 `stocks = {version, settings:{feeDiscount, minFee}, stocks:[{id, code, name?, etf, price?, change?, priceDate?, priceAt?}], trades:[{id, stockId, date, type:'buy'|'sell'|'grant'|'reduce', shares, price?, amount?}]}`，存 `Store.kvSet('stocks')` + localStorage 保險副本，備份檔選填 `stocks`（還原以 id 合併、代號相同視為同一檔、費率保留本機）。
  - `grant`＝配股或分割（只填增加的股數、無現金流）；`reduce`＝減資（減少的股數須小於持股；退款扣持有成本，超出成本的部分才算已實現獲利）。平均成本法，同日順序 買→配股→減資→賣。
  - 現金股利靠推導：`收入 › 股息 › 代號`。已實現損益自動記帳：獲利 `收入 › 股票 › 價差`、虧損 `支出 › 股票 › 價差`，帳目帶 **`stockTradeId`**（不可與債券的 `tradeId` 混用，否則會被對方的同步刪掉）。
  - 漲跌用 FinMind 的 `spread`；損益兩平價含賣出手續費與證交稅（股票 0.3%、ETF 0.1%），不含股利、不套升降單位。不做殖利率指標（使用者決定）。欄位驗證與 FinMind 網址重用 `BondCore`。
- **投資帳目單一入口**：收支的「股票」「債券」、收入「股息」「定存利息」只從投資區設定。流水帳新增表單不列出（`Categories.isInvestCategory`）；屬於現有投資項目的帳目唯讀（`Categories.isLinkedEntry`），對應不到的舊帳目仍可編輯刪除；類別編輯器鎖定這些類別。利息／配息／股利列表共用 `Invest.payoutList`（`BK.updateEntry`／`removeEntries`，可復原）。上面各條提到「在流水帳記帳也等於登記」已不適用於新帳目。
- **`sw.js`**：快取優先（離線、弱網秒開）。更新靠遞增 `CACHE`：新版整批抓進新快取後進入等待，`app.js` 偵測到就顯示「有新版可用」，使用者點「立即更新」才 `SKIP_WAITING` 並重載（避免新舊檔混用）。**新增或改名任何要離線使用的檔案、或改了任何已快取的檔案，都必須同步更新 `ASSETS` 並遞增 `CACHE`**，否則使用者永遠停在舊版。本機開發看不到變更時請遞增 CACHE 或在 DevTools 勾 Update on reload。

## 注意事項

- 資料模型：`{id, date:'YYYY-MM-DD', type:'expense'|'income', category, sub?, amount(正數), note, createdAt}`。日期一律用本地時區組字串，不要用 `toISOString()`。
- 計算機（`calc.js`）刻意不使用 `eval`，結果四捨五入到小數 2 位。
- GitHub Pages 站台是公開的：**不得把備份 JSON 或任何使用者資料放進 repo**（`.gitignore` 已擋 `bookkeeper-*.json`）。
- 本機用無頭 Firefox 截圖驗證時：Firefox 是 snap 版，`--profile` 與輸出檔必須放在 home 目錄底下；App 啟動要等 IndexedDB，截圖前需延後 `load` 事件才看得到列表內容。
- 只在使用者要求時才 commit / push。
