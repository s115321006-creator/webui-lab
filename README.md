# WebUI Lab

Web Programming 課程實作專案。

## 本機啟動

1. 安裝 Python 依賴：`python -m pip install -r requirements.txt`
2. 複製 `.env.example` 為 `.env`，填入 Google Places API Key。`PLACES_PROVIDER` 設為 `google` 或 `osm`，切換餐廳資料來源。
3. 若使用 Google Places，請在 Google Cloud Console 啟用 Places API (New)，並設定 API Key 的使用限制。
4. 啟動服務：`python -m uvicorn server:app --host 127.0.0.1 --port 7777 --reload`
5. 瀏覽 `http://127.0.0.1:7777/`。

餐廳搜尋由瀏覽器呼叫本站 `/api/restaurants`，再由後端依 `PLACES_PROVIDER` 查詢 Google Places API (New) 或 OpenStreetMap Overpass。Google Places API Key 只能設定在後端 `.env`，不可放進前端檔案。評論、營業狀態、店家屬性與簡介依 Google 實際回傳顯示；請在 Google Cloud Console 確認這些欄位的計費層級。

素食篩選預設包含有素食選項的餐廳；也可切換成只看素食專門店。Places 未提供素食資訊時仍會列出，並標示需要先向店家確認。

自動定位會使用裝置座標；手動選擇行政區時，若該區沒有獨立中心座標，搜尋會以縣市中心近似並在結果頁提示。

口袋名單、黑名單與自訂轉盤資料儲存在目前瀏覽器的 `localStorage`；清除瀏覽資料或更換瀏覽器、裝置時不會同步。

自製轉盤可建立多組清單、套用模板及新增選項。自訂餐廳可複選轉盤分類，也可選「其他」自行輸入；素食標記支援五辛素。Google 店家詳情會顯示結構化服務資訊、評分、最多五則附作者署名的評論，以及店家簡介；沒有 Google 簡介時，使用已取得欄位組成描述。去過日期、私人標籤與筆記保存在目前瀏覽器，並可在首頁「我的店家」查看，不會傳給其他使用者。私人標籤提供常用快捷選項，也可輸入餐點名稱建立「必點」標籤。

站內星等與短評會匿名儲存在後端 SQLite 資料庫 `community_reviews.sqlite3`，同一網站的訪客都能看到；這些內容與 Google 評論分開。評論作者可在首頁「我的評論」編輯或刪除，變更會同步到店家詳情；管理憑證以瀏覽器產生的隨機權杖驗證，資料庫只儲存其 SHA-256 雜湊。權杖只存在瀏覽器；清除瀏覽資料或更換裝置會失去管理權限。開發時 `localhost` 與 `127.0.0.1` 是不同瀏覽器來源，管理憑證各自獨立。舊版建立、沒有作者憑證的評論無法由此功能管理。請勿在公開評論填寫個人資料或發布不當內容。部署時請使用共用且具持久性的資料庫路徑（可用 `COMMUNITY_REVIEWS_DB` 設定），並定期備份。

## 學號

s115321006