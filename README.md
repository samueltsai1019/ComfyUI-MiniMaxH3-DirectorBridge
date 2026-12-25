# MiniMax H3 Director Bridge（v0.4.7）

把 **TimelineDirector** 的素材規劃、Drift-Control、SelfLift 二採與 Tela 取樣，
接到 **PrefixStream** 的 Clip Bin / Tree Picker / Deck / 全鏈連續解碼上。

這個插件不改動兩個既有插件，只提供新的橋接節點：

| 節點 | 功能 |
| :--- | :--- |
| `MiniMax H3 Branch Shot Sampler (Director x Clip Bin)` | 一次生成 Material Planner 選定的一個鏡頭：自動編碼素材、讀取 Tree Picker 選定的父段 latent、呼叫 Director 的續接與取樣路徑（Tela／SelfLift 二採），並回傳可直接交給 ContextDecode／ClipBin Saver 的 sampled latent |

## 必要前置節點（Required）

DirectorBridge 本身只是橋接層，**不能單獨運作**，安裝前必須先有下面兩個插件：

| 必要性 | 插件 | 本插件用到的功能 |
| :--- | :--- | :--- |
| **必要** | [ComfyUI-MiniMaxH3-TimelineDirector](https://github.com/Songssx/ComfyUI-MiniMaxH3-TimelineDirector) | Material Planner（BranchDirector 範例）、Plan Encoder、Drift-Control 續接、SelfLift 二採、Internal Sampler 與 Tela handoff；Bridge 直接呼叫它的 Python 內部模組 |
| **必要** | [ComfyUI-MiniMaxH3-PrefixStream](https://github.com/knoic/ComfyUI-MiniMaxH3-PrefixStream) | Clip Bin Tree Picker／Deck、ClipBin Saver、Context AV VAE Decode、Lineage Decode 與 Clip Bin 專案管理 |
| **範例工作流必要** | [ComfyUI-VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) | 範例中的 `VHS_VideoCombine` 單段 MP4 儲存與整鏈匯出；若不執行範例的 VHS 節點，Bridge 核心 Python 本身不直接 import VHS |

另外需要：

- ComfyUI 0.48.0+（測試環境為 0.49.0），包含原生 MiniMax H3 節點與對應模型／CLIP／VAE
- 若要使用 **Tela 加速**：TimelineDirector 需有相容的 Linux `libtela.so`（v0.5.22）或舊 `libh3.so`；沒有時 Director 會自動回退 ComfyUI 原生取樣，Bridge 仍可運作
- **KJNodes 不是必要**：範例工作流已不依賴 KJNodes；Shot Planner 內建解析度選擇器，不需要另接 `ResolutionSelector`

## v0.2.0 新增：獨立鏡頭企劃台（Shot Planner）

- **`MiniMax H3 Shot Planner (Independent Shots)`**：不再共用一條全局時間線。左側是獨立鏡頭企劃卡，可「新增鏡頭／複製／刪除／切換」；每張卡各自保存提示詞、寬高、生成秒數、二採設定、參考圖片／音訊／影片。切到別張卡時原本的企劃不會被覆蓋；「新增鏡頭」只建立新的空白企劃，不計算與上一段的時間重疊。
- **內建解析度選擇器**：每張卡的寬高不再一定要手動算。可選「比例預設」：`1:1`、`2:3`、`3:2`、`3:4`、`4:3`、`9:16`、`16:9`、`21:9`，設定目標百萬像素（0.1–16 MP）與對齊倍數（8–128，預設 32），即時顯示例如 `16:9 × 1 MP × 倍數 32 → 1376 × 768 px`。公式與 ComfyUI 核心 `ResolutionSelector` 相同；也可切「自訂寬高」保留精確像素。舊的 EP3 `1088×1920` 會以自訂模式原樣保留。
- 面板中 **青色實線框**＝目前編輯／下次要生成的企劃；若 Tree 目前選中的父段能對應到某張企劃（Tagger metadata 已寫入），該卡會顯示橘色 **「目前 Tree 接力源」** 徽章，上方也會顯示 `父段：G01（clip…）`。
- **`MiniMax H3 Clip Plan Tagger`**：放在 ClipBin Saver 之後，把 `source_plan_id`、`source_plan_name` 寫進該 Clip 的 `meta.json` 與 `.bin_index.json`，供之後 Tree/Deck 上色與跨節點連動使用；舊片段沒有這些欄位也能照常匯出。
- v0.2 是企劃台資料結構與 UI 的第一版；後續 v0.3 已補共用素材庫／每鏡本地影片時間軸，v0.4 已補 Tree/Deck 彩色外框、影片縮圖／波形／scrub 與獨立音訊 locked。

對應的 EP3 獨立企劃工作流：
[`example_workflows/MiniMaxH3_ShotPlanner_EP3_G01-G03_TEST.json`](example_workflows/MiniMaxH3_ShotPlanner_EP3_G01-G03_TEST.json)。
它把舊 G01/G02/G03 轉成三張獨立卡（209／175／209 幀，8／9／9 張圖，G02 有 1 個參考音訊，二採與原模型設定保留）；使用新專案 `EP3_ShotPlanner_TEST`。操作時選 G01 卡按 Queue；再選 G02 卡、Tree 點 G01 當父段按 Queue；G03 同理；不需要再手動清空或覆蓋前一張企劃的提示詞。

v0.3 共用素材庫與本地影片時間軸的逐步操作見 [`docs/USAGE_SHOT_PLANNER_V03_ZH.md`](docs/USAGE_SHOT_PLANNER_V03_ZH.md)。

**v0.2.1：由已驗證 MVP 原樣改出的工作流**：
[`example_workflows/MiniMaxH3_ShotPlanner_MVP.json`](example_workflows/MiniMaxH3_ShotPlanner_MVP.json)。
這份保留 MVP 的全部模型／CLIP／VAE／Scheduler／Tree／Bridge／VHS／Saver／Lineage 設定與版面，只把 Material Planner 換成 Shot Planner，並在 Saver 後面加 Clip Plan Tagger。若你已經跑通 MVP，請改用這份；`MiniMaxH3_BranchDirector_MVP` 的 `overlap_frames=39`、seed 42、專案 `Default_Project`、768×768 5 秒測試設定都在。

> 生成仍維持「每按一次 Queue 生成一個鏡頭並存進 Clip Bin」的樹狀互動模式，不恢復 Director 的全域批次時間線。

## v0.3.0：共用素材庫＋每鏡本地參考影片時間軸＋音訊政策

> v0.3.1 版面修正：DOM 面板預設高度提高至 1000 px、節點預設 1200×1080，並隨節點高度調整；企劃卡清單與編輯區各自捲動，標題列固定在上方。「＋ 新增鏡頭企劃」按鈕不會被多張企劃卡遮住，左側欄也新增了固定的「＋ 新增」備用按鈕。

## v0.4.0：Tree/Deck 彩色外框＋影片縮圖／波形／scrub＋獨立音訊 locked

> v0.4.1 版面修正：加強隱藏原生 `planner_state` textarea 的外層 DOM/widget 容器（包含 ComfyUI 0.49 Vue/native widget 包裝），移除企劃台與節點標題之間的大塊空白；企劃台現在緊貼節點頂部，生成後會定期重新套用避免 Vue 重建 wrapper 後又出現空白。

> v0.4.2 Tree Picker 高度修正：companion script 為 `clip_bin_gallery` DOM widget 補上 `computeSize`（最小 1080×760）並把 panel height 與節點外框高度同步；container／tree container 加上 `max-height:100%; min-height:0; overflow:hidden`。手動拉高 Tree Picker 時內部面板會跟著拉高且有界，不再無限往下長；預設高度不足時也會自動提升到最小高度，下方 Deck／rail 控制項不再被裁掉。

> v0.4.3 空白頂部修正：ComfyUI 0.49 的 LiteGraph 使用 `widget.hidden` 可見性欄位，不只舊版 `type="hidden"`。v0.4.3 對 Shot Planner 的原生 `planner_state` 與 Tree Picker 的原生控制 widgets 明確設 `hidden=true`、`computedHeight=0`、重新 `node.arrange()`，讓正確的 DOM widget 重新貼齊節點頂部；拉動外框後不再把 DOM widget 推到底部留下大片空白，'高度無限延伸' 也會被 panel height 上限綁定。此修正同時影響 Shot Planner 與 Tree Picker 兩個節點。

> v0.4.4 迴圈修正：v0.4.3 的 DOM widget `computeSize()` 仍從 `node.size[1]` 回推高度，ComfyUI 把回傳高度加回外框後造成拉動時高度自我放大。v0.4.4 改用固定 panel height（Shot Planner 1000px、Tree Picker 760px），不再依外框高度回推；外框可自由拖動但不會膨脹，內容區內部自行捲動。Top 對齊仍由 v0.4.3 的 `hidden=true` + `arrange()` 處理。

> v0.4.5 專案庫刪除：PrefixStream 原本只有新建／切換，沒有刪除專案功能。Bridge 新增 `POST /h3_shot_planner/clip_bin_projects/delete`，companion 在 Tree Picker 的專案下拉清單每個專案 pill 右側加 `×`。點擊會顯示該專案 Clip 數量並要求確認，永久刪除 `output/minimax_h3_bins/<project>`；若刪的是目前專案，UI 自動切換到剩餘專案（或 Default_Project）並重新載入。後端會拒絕 `..`、斜線、隱藏目錄與 symlink，刪除範圍只允許 Clip Bin 根目錄下的直接子資料夾。此刪除只動 Clip Bin 專案（latent／mp4／縮圖／meta），不會刪上傳到 input 的原始素材，也不會刪 Material Planner／Shot Planner 的企劃卡。

> v0.4.6 拖曳排序：Shot Planner 左側鏡頭企劃卡可拖曳重排（不影響目前 active 卡）；本鏡圖片／音訊卡片左上加入 `⠿` 把手，拖曳可重排 `<Picture N>`/`<Audio N>`；本鏡參考影片列表加入 `⠿` 拖曳把手，拖動影片列會重排 `<Video N>` 並同步交換它們在時間軸上的 start 位置（因為 Director 的 `<Video N>` 順序等於時間軸起點排序）。所有排序即時寫回 planner_state，images/audio 由後端按 image_ids/audio_ids 原順序輸出，videoClips 由後端依 start 排序輸出。

> v0.4.7 企劃卡快捷操作：每張左側鏡頭企劃卡右上新增 `⧉`（複製）與 `🗑`（刪除）兩個小按鈕。點非目前編輯卡片的按鈕只會操作該卡，不會先切換 active 卡；複製後新副本插在原卡後方並自動成為 active，名稱自動避開重複（`_copy`、`_copy2`…）；刪除非 active 卡不影響目前編輯卡，刪除 active 卡會自動選隔壁卡。刪除仍只刪規劃卡，不動素材庫與 Clip Bin 已生成鏡頭。

- **Tree / Deck 實際彩色外框**：新增 companion `web/clip_bin_plan_highlight.js`，不需修改 PrefixStream 原始碼。它透過 observation + Tree canvas camera hook 在 Tree 畫布上畫 pointer-transparent 外框，並在 Deck 卡片加 CSS 外框：
  - 青色實框＋`企劃 G02` 標籤 = 由目前 Shot Planner active 企劃生成的 Clip 版本（重抽多版本全部框起）
  - 橘色虛框＋`父段` = Tree 目前選取的接力來源
  - 點企劃卡或 Tree/Deck 鏡頭後 180ms 內更新；舊 Clip 無 `source_plan_id` 時只顯示既有狀態，不亂框
- **影片時間軸預覽**：
  - 每支影片第一次用於時間軸時，瀏覽器背景擷取 12 張來源縮圖；block 內顯示 filmstrip，裁切範圍只會顯示對應片段
  - 有音軌時以 Web Audio 解碼並計算 160 段波形峰值；block 底部畫 wave，裁切範圍會同步改變
  - 滑鼠移到時間軸或拖曳 block / 邊緣時顯示 scrub preview（最近縮圖＋時間線／素材時間）；波形／縮圖非同步載入，不拖慢取樣
- **獨立參考音訊 locked**：本鏡參考音訊卡片新增模式選單 `reference 音色參考` / `locked 鎖定原音軌`（每張企劃卡各自設定，同一素材可被 A 鏡當 reference、B 鏡 locked）。後端輸出 `audioMode`；Bridge 的 fixed-audio 路徑已在 v0.3 接好：locked 音軌走 `LockedAudioSlice → VAEEncodeAudio → LockAudioLatent`；無參考影片/非 locked 仍走 soft continue。

- **專案素材庫（全域、共用）**：頂部 `📦 專案素材庫` 有「參考圖片／參考音訊／參考影片」三個分頁。每種素材只上傳一次，可被任意多張企劃卡重複引用；素材庫卡片顯示目前被幾張鏡頭使用。
- **每張企劃卡的引用**：
  - `本鏡參考圖片`：從素材庫拖入（或按＋），順序即 `<Picture 1>`、`<Picture 2>`…；可拖曳排序。從本鏡移除不會刪素材庫或其他鏡頭。
  - `本鏡參考音訊`：同樣從素材庫拖入，順序即 `<Audio 1>`…，使用 reference（音色／參考）。
  - `本鏡參考影片`：新增**本鏡本地參考影片時間軸**，長度是這張企劃卡自己的目標秒數（例如 G02 7.292s），**不是**舊導演台的全局 G01→G02→G03 時間線。
- **影片時間軸操作**：
  - 從素材庫把影片拖到時間軸（或按＋），可放多支影片、也可重複引用同素材的不同片段（各自是 placement）
  - 拖動 block 移動時間線起點；拖左右邊緣裁切素材入點與使用長度；下方可精確輸入 `時間線起點 / 素材入點 / 使用長度`
  - 每個 placement 可設 `可編輯參考 / 固定 Guide / 僅固定邊界`，也可設參考寬高（0＝沿用目標尺寸）
  - 若有 Tree 父段，Bridge `overlap_frames` 對應的前綴秒數會在時間軸以斜線橘框標示；放在該區的參考影片不會取代父段固定 latent，UI 會提醒把要影響新內容的影片放到界線後
- **參考影片聲音政策已接上 Director 路徑**：
  - `參考影片原聲` 開啟且有音軌 → 用 Director 的 LockedAudioSlice → VAEEncodeAudio → LockAudioLatent 鎖住原聲
  - 關閉 → 用 SilentAudioSlice 鎖成靜音
  - 沒有參考影片／原聲需求 → 維持一般 soft audio 續接；`status` 會顯示 `audio_policy=locked / muted / continue-soft`
- **舊 v1 企劃自動遷移**：MVP／EP3 Shot Planner 的 per-shot 圖片／音訊／影片會自動彙整進全域素材庫，各卡保留原本的引用順序與設定，不需重匯入工作流。`MiniMaxH3_ShotPlanner_MVP.json` 與 `MiniMaxH3_ShotPlanner_EP3_G01-G03_TEST.json` 已轉成 v2 state。

提示詞規範見 [`docs/UNIFIED_PROMPT_SPEC.md`](docs/UNIFIED_PROMPT_SPEC.md)：以導演台 skill 為續接主規範、官方 Ref2VA 六欄位為骨架；`MiniMax_H3_Ref2VA_CN.pdf` 與配套教學是 PrefixStream 樹狀續寫的「狀態連續式」實測語料（仍由 latent 前綴承接，不是無重疊獨立生成）。

MVP 逐步操作教學（Material Planner 與 Tree Picker 各管什麼、第一段／續寫／分叉／Scene Cut／Independent Root／整鏈匯出）見 [`docs/USAGE_MVP_ZH.md`](docs/USAGE_MVP_ZH.md)。

## 安裝（Unraid / mmartial image）

先在 Unraid 主機把資料夾複製到：

```text
/mnt/user/appdata/comfyui-nvidia/basedir/custom_nodes/ComfyUI-MiniMaxH3-DirectorBridge
```

若資料夾是由 root 複製，修正擁有者後重啟容器：

```bash
target_owner=$(stat -c '%u:%g' /mnt/user/appdata/comfyui-nvidia/basedir/custom_nodes)
chown -R "$target_owner" /mnt/user/appdata/comfyui-nvidia/basedir/custom_nodes/ComfyUI-MiniMaxH3-DirectorBridge
docker restart ComfyUI-Nvidia-Docker
```

需求與必要前置節點見上方「必要前置節點」；本插件本身沒有額外 Python 依賴。

安裝後在節點搜尋 `Branch Shot Sampler`，分類是 `MiniMaxH3/DirectorBridge`。

## 已附範例工作流（MVP 單段樹狀分支）

[`example_workflows/MiniMaxH3_BranchDirector_MVP.json`](example_workflows/MiniMaxH3_BranchDirector_MVP.json)

匯入後包含：

- Material Planner（預設 768×768、5 秒／124 幀、二採開啟，內含一段可替換的純文字測試提示詞）
- UNET／CLIP／Video VAE／Audio VAE、euler、simple 8 steps
- Clip Bin Tree Picker（Default_Project、Auto、Tree 視圖；可在同節點切到卡片流）
- `MiniMax H3 Branch Shot Sampler (Director x Clip Bin)`
- Context AV VAE Decode → VHS 單段 MP4 → Clip Bin Saver
- 已 bypass 的 Lineage Decode + VHS 整鏈匯出，由 Tree 的「🎬 僅匯出」按鈕觸發

第一次測試建議先不要拖入參考影片／原音鎖定，先改 Material Planner 的提示詞，按 Queue 生成一段新鏡頭；成功後在 Tree Picker 選剛生成的鏡頭或讓 Auto/latest 接手，再生成第二段，最後按「🎬 僅匯出」檢查結果。範例省略了 `BlockSparseAttention`／`PathchSageAttentionKJ` 這類 model patch，避免它們讓 Tela 資格檢查回退；如果你要用，請先對照日誌確認是否仍走 Tela。

## 最小串接方式

```text
Material Planner ── Material Plan（目前選取的鏡頭）──┐
                                                     ▼
                                           Branch Shot Sampler
模型 / CLIP / 影片 VAE / 音訊 VAE / Sampler / Sigmas / Seed ─┘
                                                     │
Tree Picker.latent ── context_latent ────────────────┤
                                                     ├─ sampled_latent
                                                     ├─ resolved_prompt
                                                     └─ status
sampled_latent ──► ContextDecode.curr_latent
Tree Picker.clip_context ──► ContextDecode.clip_context / ClipBin Saver.clip_context
ContextDecode.images ──► VHS_VideoCombine ──► ClipBin Saver
                              └ Filenames ───────┘
sampled_latent ──► ClipBin Saver.latent
resolved_prompt ──► ClipBin Saver.prompt
```

`Branch Shot Sampler` 的輸入：

| 輸入 | 說明 |
| :--- | :--- |
| `plan` | 接 Material Planner 的 **Material Plan**（目前選取的那一段），也可接 **Segment Plan**（會依 `activeIndex` 選目前分段） |
| `context_latent` | 接 Tree Picker 的 `latent`。**空的時候**＝建立新首段／Scene Cut／Independent Root；**有值**＝從該父段續寫或分叉 |
| `overlap_frames` | 有父段時要搬運的前綴幀數，預設 39；會依 H3 合法幀格對齊（5、22、39、56…） |
| `continue_audio_latent` | 續接時是否一起延續音訊 latent，預設開 |
| `ref_image_size` | 沿用 Director：`match` 或 `max` |
| `prompt_override` | 留空＝自動取目前分段的提示詞；若該分段沒填就取 Global Prompt |

輸出：

- `sampled_latent`：Director 取樣後的聯合 AV latent，會附上 `minimax_prefix_frames` 方便 ContextDecode、Saver、LineageDecode 判斷重疊。
- `resolved_prompt`：實際送進 H3 的提示詞，接給 ClipBin Saver 存檔。
- `status`：記錄這次是 fresh root 還是 continued、使用的後端（Tela／原生／SelfLift 兩段）與實際重疊幀數，方便排查。

## Tree Picker 的續寫模式怎麼作用

因為 `context_latent` 直接來自 Tree Picker：

- **自動續寫**：Tree Picker 輸出選定父段 latent → Bridge 用 Director 續接取樣 → Saver 以 `clip_context` 記成子節點。
- **嚴格接力**：Tree Picker 在沒有合法父段時先報錯 → 不會進 Bridge。
- **切換新場景 / 獨立新片頭**：Tree Picker 輸出 `latent=None` → Bridge 走全新根生成（不搬前綴）；Saver 會分別寫成 Scene Cut 或獨立根。
- **中段分叉**：Tree Picker 先按 H3 網格截斷父段並輸出截斷後 latent → Bridge 用它作上次內容，Saver 收到 `parent_end_*` metadata。
- **卡片流 / 關係樹**：完全是同一個 Tree Picker 前端，不需修改。

## MVP 的重要語意與限制

1. **計畫長度＝含前綴的總長**  
   沿用 PrefixStream 的定義：有父段時，Material Planner 這一鏡規劃的總幀數包含前綴重疊。例如規劃 124 幀、重疊 39 幀 → 實際新增內容是 85 幀。建立新首段、Scene Cut、Independent Root 沒有前綴，124 幀全部都是新內容。因此續寫鏡頭的提示詞與時間線要描述「包含開頭重疊段」的整段內容，和 PrefixStream 相同。

2. **聲音政策**：v0.4 已支援參考影片原聲鎖定／靜音，以及每張企劃卡獨立的 `reference`／`locked` 音訊模式。影片時間軸已有 filmstrip、waveform、scrub preview；仍沒有 Material Planner 的拖曳播放頭即時解碼預覽與多軌音訊排列，屬於後續進階功能。

3. **單段生成，尚未有批次 Loop**  
   一次 Queue 生成一個新鏡頭並存檔，便於在 Tree/Deck 上選擇分支。批次多段、把四種模式套在批次入口、以及批次中每段的存檔／Tela 連續生成，是下一階段。

4. **Tela 的生效條件不變**  
   一採走 Director 的 `MiniMaxH3InternalSampler`（Tela 不符合條件時自動回退 ComfyUI 原生）；二採走 Director 的 SelfLift sampler，於符合條件時走 Tela。實際結果以 ComfyUI 日誌的 `[TimelineDirector Tela]` 為準；Bridge 的 `status` 會標示本次走哪條路徑。

## 本地測試

在插件資料夾執行（不需要 ComfyUI、GPU 或 torch）：

```bash
python3 -m unittest discover -s tests -v
```

測試涵蓋：Material Plan／Segment Plan 解析、分段提示詞選擇、fresh root、父段注入、重疊幀對齊、prefix metadata、Tela／原生／SelfLift 分支、鎖音／靜音 fixed-audio、v1→v2 素材庫遷移、每鏡引用順序、影片 placement 排序／裁切／多影片。
