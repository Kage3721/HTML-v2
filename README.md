# 光影調色實驗室（第二版）

一個專注做一件事的網站：**上傳照片 → 先判斷原圖光線 → 自動分析色票 → 拖時間滑桿相對轉換到清晨到夜晚的光線 → 登入帳號把作品存起來**。

> **第二版與第一版的差異**：第一版假設原圖是中午白光，再套上目標時間的光線，本來就是黃昏的照片再調黃昏會「橘上加橘」。第二版先判斷照片本身的光線（JPEG 優先讀 EXIF 拍攝時間，沒有就用影像色溫與亮度推估，並顯示信心程度、可手動修正），預覽改用相對轉換「原圖 ÷ 原圖光線 × 目標光線」：黃昏原圖調黃昏幾乎不變、調中午能扣掉橘光還原白天感、中午原圖調黃昏與第一版效果相近。第一版保留在另一個專案（HTML）不動，兩版攜帶版資料夾與資料庫分開、可以並存。

打開網站就是工具本身：上傳一張圖（或用範例風景圖），系統分析出 5–8 個主要顏色與佔比；拖時間滑桿（清晨 05:30、早晨 08:00、中午 12:00、午後 15:30、夕陽 17:45、夜晚 20:30），原圖與調色後預覽圖並排對照，圖片和色票同步換上該時間的光。註冊／登入後，原圖縮圖、調色後預覽圖與色票會存進**你自己的帳號**（「我的作品」），每個帳號只看得到自己的作品，之後隨時重新開啟、繼續調、更新預覽圖或刪除。

> 舊版的球體調色工具、材質、漸層、混色、情境、公開作品牆等功能已依需求移除，只保留照片調色＋帳號＋資料庫。`standalone.html` 已同步改為新版照片調色單機版（見下方「單機版」），雙擊就能離線使用，但沒有帳號與資料庫保存。

## 核心功能：照片色票分析 × 時間光線預覽

- 上傳圖片：點擊或拖放，JPG／PNG／WebP、10 MB 以內，格式或大小不對會有清楚的繁中錯誤訊息；沒帶圖可按「用範例風景圖試試」。
- 自動分析色票：5–8 個主要顏色，含色塊、目前光線下色碼、原色碼、佔比與比例條，點色票複製色碼。
- 時間光線預覽：滑桿連續拖動（六個時間點之間內插），也可點時間按鈕跳轉；原圖與預覽圖並排對照（手機上下堆疊），圖片與色票同步變色。
- 下載目前預覽圖 PNG、複製目前色票 CSS 變數。
- 滾輪改時間（老師回饋）：把滑鼠放在原圖/預覽對照圖片上滾動滾輪，時間光線連續移動（GSAP 平滑過渡），圖片與色票同步變色；滾輪只在圖片區攔截，離開圖片區頁面正常捲動，手機用滑桿。滾輪只改畫面、不自動保存。
- 資料庫動態內容（老師回饋）：首頁「資料庫動態內容（VueJS 連結 MongoDB）」區塊即時顯示資料庫連接狀態、帳號總數與作品總數（公開唯讀 API `/api/stats`，只回總數不洩漏個人資料），登入後自己的作品卡片即時從資料庫載入；保存成功會自動捲到該區塊，卡片不重新整理即時新增。
- 儲存到我的作品：**不會自動保存**。分析完成、拖滑桿、修正原圖光線、登入都不寫入資料庫；只有按「儲存到我的作品」才保存（新作品建立、已保存作品更新目前時間的調色後預覽圖）。未保存或有未保存變更時，畫面會顯示提示。

**分析方法（可向老師說明）**：不串接外部 AI 服務，全部在瀏覽器本機運算。先用 Canvas 把圖片縮小取樣（最多約 2 萬個像素、略過透明像素），再用影像處理常見的**中位切分（median cut）分群演算法**：反覆把顏色分布最廣的一群像素，沿差異最大的 RGB 頻道從中位數切成兩群，直到分成 8 群；每群的平均色就是色票顏色，該群像素數除以總像素就是佔比，太接近或佔比太小的群會再合併。時間預覽用相對光線模型計算：先推估原圖光線，再以「原圖 ÷ 原圖光線 × 目標光線」轉換（每頻道增益 = 光色 × 強度，另混入少量環境色，增益比值取 0.75 次方緩和避免爆色）。判斷的是光線顏色的推估，不是真的知道拍攝時刻；相機自動白平衡會削弱色偏、室內燈光與修圖也會影響推估，所以介面提供手動修正。這是光線模型近似，不是 AI 預測真實結果。

**結合資料庫**：登入後按「儲存到我的作品」，分析結果才經 RESTful API 存入 MongoDB，保存內容包含圖片名稱／格式／大小／尺寸、**原圖縮圖**、**調色後預覽圖縮圖**（目前時間光線下的成品圖）、原始色票、每個色票在六個時間點的預覽色、分析方法、最後停留的目標時間、**原圖光線時間與判斷方式／信心程度**與建立時間。「我的作品」卡片同時顯示調色後預覽圖與原圖，點「重新開啟」回到上次的時間與畫面，拖滑桿後按儲存會更新預覽圖。所有查詢都限定 owner，不同帳號互看不到、也刪不掉彼此的作品。未登入或資料庫未連接時照片調色照常可用，頁面顯示未保存提示；登入後也不自動保存，要再按一次「儲存到我的作品」。原圖本體不上傳外部服務，只把縮圖與分析結果存進自己的資料庫。

## 技術規格對照

| 類別 | 本專案作法 |
| --- | --- |
| 網頁結構 | HTML5（`public/index.html`） |
| 網頁樣式 | CSS3（`public/css/style.css`，與 HTML 分開，無內嵌樣式） |
| 網頁互動 | JavaScript ES6+（`public/js/app.js`、`public/js/photo-lab.js`，與 HTML 分開，無內嵌 JS、無 `onclick`） |
| 動態內容 | **VueJS 3.5.13**（本機載入 `public/vendor/vue.global.prod.js`，不用 CDN）：「我的作品」列表與色票列由 Vue app 渲染（`public/js/vue-dynamic.js`），作品資料經 RESTful API 連結伺服器端 MongoDB，重新開啟／刪除／保存後列表更新都走 Vue 資料流。用 render 函式而非模板編譯，維持 CSP `script-src 'self'` 不需 unsafe-eval |
| 響應式設計 | Bootstrap 5.3.9（本機載入 `public/vendor/`，不用 CDN）與自訂 RWD 斷點 |
| 動畫 | GSAP 3.15.1 與 ScrollTrigger 3.15.1（本機載入），進場／捲動／視差動畫，支援減少動態 |
| 後端 | Node.js LTS + Express（`server.js`、`src/`） |
| API | RESTful API（見下方 API 表），前端所有正式資料操作皆經後端 |
| 資料庫 | MongoDB + Mongoose（不使用 localStorage 模擬資料庫） |
| 資訊安全 | Session（httpOnly Cookie）、bcrypt 密碼雜湊、CSRF Token、Helmet（含 CSP）、Rate Limit、作品 owner 權限檢查 |
| 設計工具 | FigCraft、Mango（介面規劃） |
| 開發與版本控制 | VS Code、Git、GitHub |

動態內容使用 VueJS 連結伺服器端資料庫（老師基本要求）；不使用 React／Next.js。管理員介面為原生 JavaScript 渲染。所有按鈕皆有實際功能。`standalone.html` 單機版沒有資料庫，維持原生 JavaScript，不載入 VueJS。

## 攜帶版：一個資料夾帶著走（推薦，學校示範用）

網站、Node.js、MongoDB、帳號與作品資料全部放在同一個資料夾裡，**不用安裝任何東西、不用系統管理員權限、不用打指令**，解壓縮後雙擊就能用；離開時重新壓縮整個資料夾，帳號與作品就跟著帶回家。

### 第一次使用（在家先跑一次）

1. 解壓縮攜帶版 zip。
2. 雙擊 **`start-website.bat`**。第一次會自動下載官方免安裝版 Node.js LTS 與 MongoDB Community 到資料夾內的 `tools`（MongoDB 約 990 MB，需要網路與幾分鐘），建立資料庫資料夾 `data`、自動產生 `.env`、安裝網站套件、啟動資料庫與網站，最後自動開瀏覽器到 http://localhost:3000。黑色視窗開著就是運作中。
3. 在網站**註冊第一個帳號（只需要使用者名稱＋密碼，不需要電子郵件）——第一個註冊的帳號自動成為管理員**，之後登入也是使用者名稱＋密碼（不分大小寫）。上傳照片、拖時間滑桿、按「儲存到我的作品」，確認保存成功。
4. 關閉網站視窗，再雙擊 **`stop-website.bat`** 乾淨關閉資料庫（不要直接強制結束 mongod）。
5. 把**整個資料夾**壓成 zip（裡面已有 `tools`、`data`、`node_modules`，檔案會比較大，建議放 USB 隨身碟）。

### 帶去學校

1. 解壓縮 zip（放在桌面或文件夾都可以，不要放在需要管理員權限的位置）。
2. 雙擊 **`start-website.bat`**。`tools` 已在資料夾裡就不用再下載、不用安裝，資料庫會用資料夾內的 `data` 啟動，帳號與作品和在家裡一模一樣。
3. 在學校註冊的新帳號、保存的作品都寫進資料夾內的資料庫；管理員登入後可從導覽「🛡️ 管理員」看所有帳號與作品、刪除帳號或作品（見下方管理員章節）。
4. 離開前：關閉網站視窗 → 雙擊 **`stop-website.bat`** → 重新壓縮整個資料夾帶回家。回家解壓縮雙擊啟動，學校註冊的帳號與作品都在。

注意事項：

- 資料庫 port 優先用 27017，被占用時自動改 27018／27019 並同步更新 `.env`；網站 port 預設 3000，被占用時視窗會提示。
- 資料只在這個資料夾的 `data` 裡。**壓縮前一定要先跑 `stop-website.bat`**，資料庫沒乾淨關閉就複製，資料可能損壞。
- 同一份資料不要在兩台電腦同時開啟使用；以最後壓縮帶走的那份為準。
- MongoDB 只綁定 127.0.0.1（本機），不會對外開放。

## 管理員（中文資料庫管理介面）

管理資料庫不用裝英文的 MongoDB Compass，也不用打指令：用管理員帳號登入網站，點導覽的「🛡️ 管理員」，就是全中文的管理介面，類似 XAMPP 的 phpMyAdmin，但只管這個網站的帳號與作品，操作也簡單很多。上面有總覽（帳號總數、作品總數、資料庫連接狀態），下面是帳號管理（可搜尋、刪除）和作品管理（看調色後成品圖與原圖、屬於誰、可搜尋、刪除），每個操作都有中文提示。


- **第一個註冊的帳號自動成為管理員**（舊資料庫若還沒有管理員，最早建立的帳號在登入時自動升為管理員），之後註冊的都是一般使用者。
- 管理員登入後導覽會出現「🛡️ 管理員」：可看所有帳號（使用者名稱、身分、建立時間、作品數）、刪除帳號（連同其全部作品，需二次確認）、看所有作品並刪除單件作品。不能刪除自己，也不能刪到沒有管理員。
- 一般使用者看不到管理員入口，手動打管理員 API 也會收到 403。
- **密碼只儲存 bcrypt 雜湊，管理員也看不到任何人的原密碼**，這是安全設計；忘記密碼只能由管理員刪除帳號後重新註冊。

## 單機版 standalone.html（不用安裝、不用網路）

`standalone.html` 是新版照片調色的單一檔案版：雙擊用瀏覽器開啟（`file://`）就能離線使用，範例風景圖、上傳分析色票、清晨到夜晚時間滑桿、原圖/預覽對照、下載預覽圖都在，分析全部在本機運算、圖片不上傳。差別只有：**單機版沒有帳號與資料庫保存**，想把作品存進自己的帳號請用完整版（上方雙擊 `start-website.bat` 啟動）。

## 雲端部署：Render + MongoDB Atlas（期末繳交用）

攜帶版是本機示範與備案；期末繳交需要一個老師點開就能用的網址，用 Render（網站主機）+ MongoDB Atlas（雲端資料庫）部署，兩者都有免費方案。專案根目錄已有 `render.yaml`，Render 連接 GitHub 專案後會自動讀取設定部署。

步驟：

1. **MongoDB Atlas**：註冊後建立免費叢集（M0）、建立資料庫使用者（帳號密碼自己設定並記好）、Network Access 允許 `0.0.0.0/0`（讓 Render 連得進來；資料庫仍有帳號密碼保護）、複製連線字串 `mongodb+srv://...`。連線字串含密碼，**只貼進 Render 環境變數，不要貼在聊天或寫進程式碼**。
2. **Render**：註冊後 New → Web Service → 連接本 GitHub 專案，Render 會讀 `render.yaml`（Node、build/start 指令、health check `/api/health`、free plan）。在 Environment 填入 `MONGODB_URI`（Atlas 連線字串）；`NODE_ENV=production` 與 `SESSION_SECRET`（自動產生）已在 `render.yaml` 宣告。`PORT` 由 Render 自動注入，程式會自動讀取。
3. 部署完成後打開 Render 給的網址，**註冊第一個帳號（自動成為管理員）**，上傳照片、保存作品、開管理員介面各測試一次。
4. 之後每次 push 到 GitHub，Render 會自動重新部署。

注意事項：

- Render free plan 閒置約 15 分鐘會休眠，下一個訪客開啟需約 30–60 秒喚醒，屬正常現象；示範或繳交前先自己開一次喚醒。
- 免費方案沒有持久硬碟，所以雲端版資料庫一定要用 Atlas；攜帶版的 `data` 資料夾與 Atlas 是兩份獨立資料，帳號不互通。
- production 模式 Session Cookie 只走 HTTPS，程式已設定信任 Render 反向代理（trust proxy），登入狀態可正常保持。
- 資料庫未連接時網站不會崩潰：照片調色照常可用，頁面顯示軟提示，登入與保存回傳 503；`/api/health` 會回報 `database: disconnected` 方便檢查。

**向老師說明部署的講法**：「網站部署在 Render，資料庫是 MongoDB Atlas，兩者分開：Render 跑 Node/Express 後端並提供前端頁面，帳號與作品存在 Atlas，老師用任何裝置開網址、註冊帳號就能保存作品；同時我也準備了攜帶版，沒網路時雙擊就能在本機示範同一套程式。」

## 啟動方式二：Docker 一鍵啟動

陌生電腦只需要 Docker Desktop，不必安裝 Node.js 與 MongoDB。

```bash
git clone https://github.com/Kage3721/HTML.git
cd HTML
docker compose up --build
```

開啟 http://localhost:3000 即可註冊使用。停止：`Ctrl+C` 或 `docker compose down`（資料保留在 Docker volume）；`docker compose down -v` 會刪除資料，慎用。

正式分享前請改 `SESSION_SECRET`：在專案資料夾建立 `.env`，寫入一組長隨機字串。

## 啟動方式三：PowerShell 指令（備用）

平常雙擊 `start-website.bat` 就夠了；想手動控制時才用指令。需求：Node.js LTS（20 以上）與 MongoDB（本機安裝、Docker 只跑 mongo、或 MongoDB Atlas）。

```bash
npm install
cp .env.example .env   # Windows PowerShell: Copy-Item .env.example .env
# 編輯 .env：設定 MONGODB_URI 與 SESSION_SECRET
npm start
```

開啟 http://localhost:3000。MongoDB 未連線時前端與照片調色仍可正常使用，頁面會顯示可關閉的提示，登入與保存作品 API 會回傳 503。Windows PowerShell 若因執行原則擋住 `npm.ps1`，改用 `npm.cmd install`、`npm.cmd start` 即可，不必改系統設定。

### 資料庫尚未連接時怎麼接

- **MongoDB Atlas（免費）**：註冊 Atlas、建立免費叢集與資料庫使用者、把目前 IP 加入 Network Access，複製連線字串貼進專案 `.env` 的 `MONGODB_URI=`（不要貼在聊天裡），重新啟動網站。好處是換電腦登入仍是同一份資料。
- **本機 MongoDB**：在這台電腦安裝 MongoDB Community Server 並啟動服務，`.env` 使用 `MONGODB_URI=mongodb://127.0.0.1:27017/light_shadow_palette_lab`，重新啟動網站。資料只在這台電腦。
- **先不接**：照片調色、色票分析、時間預覽、下載預覽圖都能用，只有登入與保存作品暫時不能用；提示可按「知道了」關閉。

## 安裝到手機主畫面（PWA）

- **Android／電腦 Chrome**：開啟網站後，導覽列會出現「安裝到主畫面」按鈕（瀏覽器支援時），點下去即可像 App 一樣開啟。
- **iPhone Safari**：點分享按鈕 →「加入主畫面」。
- 主站以相對路徑載入 `public/vendor/` 下的 Bootstrap 5、GSAP 與 ScrollTrigger，無需 CDN。首次從本機伺服器開啟後，Service Worker 將這些檔案與主站介面一併快取。
- 安裝後介面（HTML/CSS/JS/圖示）可離線開啟；登入與我的作品資料仍需連網，經後端 RESTful API 讀寫，Service Worker 不快取任何 API 回應。程式外殼採 network-first，更新後一般重新整理（F5）即套用新版，不需 Ctrl+F5，也不會新舊版本混雜。

## API 表

| 方法 | 路徑 | 說明 | 需登入 | CSRF |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | 伺服器與資料庫狀態 | 否 | 否 |
| GET | `/api/csrf-token` | 取得 CSRF Token | 否 | 否 |
| POST | `/api/auth/register` | 註冊（username、password，不需要電子郵件） | 否 | 是 |
| POST | `/api/auth/login` | 登入 | 否 | 是 |
| POST | `/api/auth/logout` | 登出 | 是 | 是 |
| GET | `/api/auth/me` | 目前登入使用者 | 否 | 否 |
| GET | `/api/stats` | 公開統計：資料庫狀態、帳號總數、作品總數（只回總數，不洩漏個人資料） | 否 | 否 |
| GET | `/api/photo-analyses` | 我的作品清單（最近 50 筆，只看自己的） | 是 | 否 |
| POST | `/api/photo-analyses` | 保存作品（原圖縮圖、調色後預覽圖、色票） | 是 | 是 |
| GET | `/api/photo-analyses/:id` | 讀取單件作品（重新開啟） | 是 | 否 |
| PATCH | `/api/photo-analyses/:id/time` | 更新時間滑桿位置與調色後預覽圖 | 是 | 是 |
| DELETE | `/api/photo-analyses/:id` | 刪除作品 | 是 | 是 |
| GET | `/api/admin/users` | 所有帳號清單（含作品數，不含密碼雜湊） | 管理員 | 否 |
| DELETE | `/api/admin/users/:id` | 刪除帳號（連同其作品） | 管理員 | 是 |
| GET | `/api/admin/works` | 所有作品清單（含擁有者） | 管理員 | 否 |
| DELETE | `/api/admin/works/:id` | 刪除單件作品 | 管理員 | 是 |

作品資料欄位：`imageName`、`imageType`、`imageSize`、`imageWidth`、`imageHeight`、`thumbnail`（原圖縮圖 data URL）、`previewThumbnail`（調色後預覽圖縮圖 data URL）、`palette`（每色 `hex`、`ratio`、`byTime` 六個時間點預覽色）、`method`、`lastTimeIndex`、`owner`（帳號隔離）。

## 老師 Demo 講稿（約 3 分鐘）

1. **註冊／登入**：先註冊一個帳號，說明作品會存進自己的帳號、別人看不到。
2. **上傳圖片分析色票**：上傳一張照片（或按範例風景圖），指著色票說明中位切分分析出的主要顏色與佔比，點色票複製色碼。
3. **時間光線預覽**：拖時間滑桿從中午到夕陽再到夜晚，圖片與色票同步變色，原圖在旁邊對照；說明光線模型（原色 × 光色 × 強度 + 環境色）與「模擬不是真實還原」。
4. **存入我的作品**：停在夕陽，按「儲存到我的作品」，捲到下方卡片——同時看得到調色後預覽圖與原圖，證明成品已存進 MongoDB。
5. **重新開啟**：點「重新開啟」回到上次的時間與畫面，再拖到夜晚按儲存更新預覽圖；也可下載預覽圖 PNG、複製色票 CSS 變數。
6. **管理員**：用第一個註冊的管理員帳號登入，開「🛡️ 管理員」看所有帳號與作品數，說明密碼只有 bcrypt 雜湊、管理員也看不到原密碼。
7. **帳號與安全**：登出後作品清單消失、重新登入又回來；說明 RESTful API、Session、bcrypt 密碼雜湊、CSRF、Helmet、Rate Limit 與 owner 隔離。
8. **收尾**：手機打開展示 RWD 與加入主畫面（PWA）；說明限制：sRGB 近似、時間預覽為模型模擬。

## 專案結構

```text
.
├─ public/
│  ├─ index.html        # HTML5 結構（無內嵌 CSS/JS）
│  ├─ css/style.css     # CSS3 樣式與 RWD
│  ├─ js/app.js         # 導覽、會員、動畫、PWA（ES6+）
│  ├─ js/admin.js       # 管理員面板（帳號/作品管理）
│  ├─ js/photo-lab.js   # 照片色票分析（中位切分）+ 時間光線預覽 + 我的作品
│  ├─ manifest.webmanifest  # PWA 安裝資訊
│  ├─ vendor/           # Bootstrap CSS/JS、GSAP、ScrollTrigger 與授權文件
│  ├─ sw.js             # Service Worker（只快取靜態介面）
│  └─ icons/            # PWA 圖示（192/512 PNG + SVG）
├─ src/
│  ├─ app.js            # Express 設定、Helmet、Session、Rate Limit
│  ├─ middleware/security.js  # CSRF、登入與資料庫檢查
│  ├─ models/           # User、PhotoAnalysis（Mongoose）
│  └─ routes/           # auth、photoAnalyses、admin RESTful API
├─ tests/               # API 與 Service Worker 自動化測試
├─ standalone.html      # 照片調色單機版（雙擊離線可開，無帳號/資料庫）
├─ start-website.bat    # 攜帶版一鍵啟動（自動下載 Node/MongoDB 到 tools、啟動資料庫與網站）
├─ stop-website.bat     # 攜帶版乾淨關閉資料庫（壓縮帶走前先跑）
├─ scripts/             # 攜帶版輔助（ensure-env、port-check、stop-mongodb）
├─ tools/               # 攜帶版 Node.js 與 MongoDB（第一次啟動自動下載，不進 Git）
├─ data/                # 攜帶版資料庫資料（帳號與作品，隨資料夾移動）
├─ server.js            # 啟動與 MongoDB 連線重試
├─ render.yaml          # Render 雲端部署設定（期末繳交網址）
├─ Dockerfile
├─ docker-compose.yml   # app + mongo 一鍵啟動
└─ .env.example
```

## 測試

```bash
npm test
```

使用 dev-only 的 `mongodb-memory-server` 啟動暫時 MongoDB，驗證中位切分色票分析、時間光線模型（中午等於原色、夕陽更暖、夜晚更暗）、上傳檔案檢查、註冊／登入／登出、CSRF、作品保存（原圖縮圖＋調色後預覽圖＋色票）、更新時間與預覽圖、owner 隔離（別的帳號看不到也刪不掉）、第一個帳號自動管理員、一般使用者打管理員 API 回 403、管理員列帳號/刪帳號連作品/刪作品、刪除，以及舊版專案／作品牆 API 已移除；另有 Service Worker 更新流程與主站精簡（無球體區塊、無 inline 處理器）測試。正式執行只使用 `.env` 的 `MONGODB_URI`。

## 限制與後續

- 色彩計算為 sRGB 螢幕近似；時間光線預覽是模型模擬，實際拍攝受天氣、季節、方向與相機白平衡影響。
- 保存的是原圖與預覽圖的縮圖（最長邊 480px JPEG），不是原圖本體，控制資料庫體積；需要高解析成品時用「下載目前預覽圖 PNG」。
- Session 目前使用 express-session 預設 MemoryStore，適合課堂與本機 Demo；正式部署建議改用 connect-mongo 或 Redis 並啟用 HTTPS。
