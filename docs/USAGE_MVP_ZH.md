# 合體工作流 MVP 使用教學（單段互動式樹狀分支）

適用檔案：`example_workflows/MiniMaxH3_BranchDirector_MVP.json`

## 先記住一句話

> **Material Planner 決定「這一鏡要演什麼」；Tree Picker 決定「這一鏡從哪個鏡頭接出來、叫什麼、存到哪裡」。**

兩者不是二選一，也不是各自都會生成。MVP 每次按 Queue 只生成 **Material Planner 目前選取的那一個鏡頭**，生成完就變成 Clip Bin 樹上的一個節點；要生成下一段，再改 Material Planner 內容並在 Tree Picker 選父段，然後再 Queue 一次。

| 想控制的事情 | 在哪裡操作 |
| :--- | :--- |
| 這一鏡的提示詞（Global／逐段） | Material Planner |
| 這一鏡用哪些角色圖／參考影片／音訊、拖放位置與作用 | Material Planner |
| 畫幅、解析度、時長（5+17n 幀）、二採開關／升頻器／高清步數 | Material Planner |
| 這一鏡是全新開頭、接某個父段、中段分叉、Scene Cut 還是獨立根 | Tree Picker |
| 這條故事的歷史鏡頭、評分、搜尋、刪除、分叉、匯出範圍 | Tree Picker |
| 要生成幾秒、用什麼種子、重疊幀（只有接到父段時才生效） | Branch Shot Sampler |
| 參考圖縮放方式、prompt override（通常留空） | Branch Shot Sampler |

Clip Bin 裡保存的 prompt 是生成當下 `resolved_prompt` 的副本；之後改 Material Planner 不會改動舊鏡頭的紀錄。

## MVP 支援的兩種工作習慣

### 習慣 A：一鏡一鏡寫（推薦新手先用這個）

- Material Planner 保持單段（`segmentConfig.count = 0`／目前的 GEN 範圍即可，範例就是這個設定）
- 每一鏡都把 Material Planner 的 Global Prompt 和素材盒改成這一鏡的內容
- Tree Picker 每輪只負責選父段／模式
- 最大彈性、最容易對應樹狀分支；缺點是提示詞沒有預先做完整長片分段表

### 習慣 B：先在 Material Planner 把所有分段排好

- 在 Material Planner 裡用多個 GEN 時間框／逐段提示詞，先把整支長片的故事段落與素材分配規劃好
- **MVP 不會一次跑完所有段**。每輪 Queue 只會使用 Material Planner 目前 `activeIndex` 的那一段；跑完後切到下一個分段，再到 Tree Picker 選新生成的鏡頭當父段，再 Queue
- 好處是整份分段規劃先想清楚；壞處是 Material Planner 捲動與 Tree Picker 選父段都要手動同步，還不是全自動批次

> 若你選習慣 B，請確認 Material Planner 裡「目前選取的分段」是你這次要生成的段落；忘記切段會用同一段提示詞再長出一個新的分叉。

## 逐步操作

### 1. 匯入並建立乾淨測試專案

1. 匯入 `MiniMaxH3_BranchDirector_MVP.json`，重新整理頁面。
2. 在 Tree Picker 左側的「專案庫」按 `+ 新建`，建立例如 `Unified_MVP_Test`。
3. 為避免第一輪不小心接到舊專案的最新鏡頭，先選 **✦ 獨立新片頭**；或確保新專案是空的，在 Auto 下空專案會自動當第一段。
4. 先在 Tree 視圖操作；熟了可按同一節點的「卡片流 Deck」切換，兩者是同一批鏡頭的不同顯示方式，選取結果共用。

### 2. 第一鏡（根鏡頭）：全新開頭

1. 打開 Material Planner：
   - 設定寬高、秒數。5 秒會對齊成 124 幀；合法段長是 `5 + 17n` 幀。
   - 在 Text prompt／Global Prompt 貼上這一鏡的提示詞。純文字可用 T2VA 三欄位；有拖入參考素材用 Ref2VA 六欄位。
   - 拖入這一鏡的角色／場景圖等素材，確認有指派到目前分段（介面會顯示 `<Picture N>`／`<Video N>`／`<Audio N>` 的編號）。
   - 二採開關、升頻器與高步數都在 Material Planner 內；MVP 目前會擋下鎖定原音／關閉影片原聲的素材。
2. 看 Branch Shot Sampler 的 `overlap_frames`：第一鏡沒有父段，這個值會被忽略，不需要改。
3. 按 **Queue** 一次。等待後查看：
   - `H3_branch_shot_*.mp4` 是否寫入 output
   - Tree Picker 是否多出第一個鏡頭
   - 日誌出現 `mode=fresh-root`、`backend=Tela single-stage` 或 `SelfLift two-stage`、`actual_overlap=0`

### 3. 第二鏡：從第一鏡自動續寫

1. 在 Tree Picker 或 Deck 上點選剛才的第一個鏡頭（有些情況 widget 是 `latest`，會自動選最新；但點一下最清楚）。確認左側顯示的「選中鏡頭」是它。
2. 回到 Material Planner，把提示詞和參考素材改成第二鏡要生成的內容；若是多段規劃，切到第二個 GEN 分段。
3. 續寫段請用「子鏡頭」理念撰寫：子鏡頭實際新增長度是 `總長 − 重疊幀`。可採嚴格前綴式（`[Shot 1]` 只重現父段尾幀）或教學的狀態連續式（開頭描述父段結局已達到的狀態）。詳見 `UNIFIED_PROMPT_SPEC.md`。
4. 按 **Queue** 一次。這次日誌應出現 `mode=continued`、`actual_overlap=39`（或你設定的合法幀數），Tree Picker 會在父鏡頭下多出新的子節點。
5. **生成後要繼續同一條線時，記得選新子節點**。若你原本點的是某個具體鏡頭（widget 變成 clip_id），Queue 後它仍是同一父鏡頭；不重選就再 Queue 會從同一個父鏡頭生成另一個兄弟分叉。要保持一路接最新，可把 widget 設回 `latest／Auto`。

### 4. 從某一鏡分叉

1. 在 Tree/Deck 點歷史父鏡頭。
2. 在卡片或詳情中使用「從目前畫面續寫」／拖拉決定從父段第幾秒截斷；Tree Picker 會按 H3 網格截斷父段 latent。
3. 改 Material Planner 為新支線內容，Queue。
4. 原本父鏡頭的後續主線不變；新子節點從截斷點長出另一條分支。

### 5. 切換新場景（零繼承）

1. 先點選新場景要接在誰後面（剪輯順序的父鏡頭）。
2. 在 Tree Picker 模式選 **✂️ 切換新場景**。
3. Material Planner 寫新場景的提示詞／素材，像第一段一樣直接開始新動作；不要寫上一場景的尾幀。
4. Queue 後：新鏡頭沒有畫面繼承，但 Saver 會記成 `scene_cut` 接在所選鏡頭後；前端自動把這個切鏡鏡頭選為來源並切回 Auto，下一輪可以自然從新場景繼續。

### 6. 建立獨立的新片頭

1. Tree Picker 模式選 **✦ 獨立新片頭**；不選父鏡頭。
2. Material Planner 寫一套全新的開頭與素材，Queue。
3. 它會成為樹上的另一個獨立根，不與舊故事相連。要沿這條新主線續寫，生成後點它或把 widget 切到 `latest`，再 Queue。

### 7. 嚴格接力

- Tree Picker 模式選 **⛓ 嚴格接力**。
- 它和自動續寫一樣使用所選／最新父段；差別是專案為空或沒有有效父段時會直接報錯，不允許默默生成新首段。
- 正式長片量產時建議用這個模式，避免忘記選父段時混入孤兒鏡頭。

### 8. 收工：整鏈無縫匯出

1. 確認所有要保留的鏡頭已生成、不滿意的可在 Tree/Deck 刪除或重生成。
2. 在 Tree 上確認目前選中的是你要匯出的終點；要從中間開始可設匯出起點。
3. 直接按 Tree Picker 的 **🎬 僅匯出**。它會只提交 `Tree Picker → Lineage Decode → VHS 匯出`，不會重新跑取樣。
4. 成片在 output 的 `H3_seamless_export_*.mp4`；Lineage Decode 會依血緣自動合併 latent、偵測重疊並去重，Scene Cut 會分段解碼後硬切拼接。
5. 若你的前端版本沒有自動只提交匯出分支，再手動把取樣輸出群組 bypass，並取消 bypass 第 6 組（Lineage Decode + VHS export），Queue 後再恢復。

## 日常最短流程

```text
改 Material Planner（提示詞、素材、分段）
        ↓
Tree Picker 點父段／選模式（或維持 latest）
        ↓
Queue 一次 → 只生成一段 → Clip Bin 新增節點
        ↓
滿意？ 是 → 點新節點繼續下一段
       否 → 刪掉重生成，或從其他父節點分叉
        ↓
全部完成 → Tree 的「🎬 僅匯出」→ H3_seamless_export_*.mp4
```

## 常見問題

- **生成的是哪一段？** Material Planner 目前選取／active 的那一段；MVP 不是一次跑完所有分段。
- **為什麼新鏡頭變成另一個兄弟分叉？** 上一個 Queue 前點的是具體父鏡頭，生成後沒有點新的子鏡頭；重選新子鏡頭或維持 `latest`。
- **為什麼提示詞有寫但生成像上一個鏡頭？** 前 39 幀是父段被固定的 latent，屬正常；新內容在重疊後展開。請確認提示詞的開頭狀態與父段結尾一致。
- **為什麼換了提示詞但沒生效？** 檢查 Material Planner 的 active 分段是否正確、Global Prompt 是否被你某段局部 Prompt 覆蓋、以及 Tree Picker 選的是哪個節點。
- **Tela 有沒有生效？** 看容器日誌 `[TimelineDirector Tela] ... complete`；若看到 `fallback to ComfyUI (原因)` 就是沒走到 Tela。MVP 範例已移除 Spark/Sage attention patch，讓 Tela 較容易符合條件。
- **參考影片帶有原聲、或要鎖定獨立音軌？** MVP 會直接報 `NotImplementedError`，這是刻意避免靜默生成錯誤音訊；先使用無鎖音需求的素材。
- **相機／素材拖不動？** Material Planner 的操作沿用導演台；若欄位被遮住，把節點拉大或重新整理頁面。素材要拖進 Material Planner，不是拖到 Tree Picker。

## 與後續批次版的差別

MVP 讓你現在就能擁有「導演台素材規劃＋Tela/二採＋Clip Bin 樹狀分支」，所以每一步都手動 Queue、手動切段。下一階段會把「一次多段批次」做成 Bridge 的批次模式：在 Material Planner 排好多段後按一次 Queue，由控制器依序生成、自動選上一段新子節點當父段並逐段存進 Clip Bin；那時才需要決定批次入口用 Auto／Strict／Scene Cut／Independent Root 的哪個模式。

## 附錄：用 EP3 G01–G03 舊片做回歸測試

使用 `example_workflows/MiniMaxH3_BranchDirector_EP3_G01-G03_TEST.json`：

1. 匯入後確認 Tree Picker／Saver 專案是新的 `EP3_G01_G03_Unified_TEST`，不要跟舊 Prefix 片段混在一起。
2. Bridge 已把 `overlap_frames` 設為 **22**，種子沿用舊值 `361898023549`。舊模型、CLIP（heretic）、VAE、euler、simple 8 steps、二採設定都保留；`PathchSageAttentionKJ` 跟舊檔一樣是 bypass。
3. Material Planner 初始 activeIndex 是 **G01（第 1 段，0–209 幀）**。Tree Picker 保持 `Independent Root`，Queue 一次 → 得到第一個 Clip。
4. 在 Material Planner 切到 **G02（第 2 段，187–362 幀）**。在 Tree Picker 點剛生成的第一段（或維持 `latest`），模式改 Auto／Strict，Queue → Bridge 從第一段承接 22 幀。
5. Material Planner 切到 **G03（第 3 段，340–549 幀）**；Tree Picker 選剛生成的第二段（或 latest），Queue → 承接 22 幀。
6. 三段原提示詞都不用改：G02、G03 的 `[Shot 1]` 已描述 carried opening 0.917 秒，且新鏡頭在 `At 00:00.917` 才切；它們就是嚴格前綴式。G01 的 root 提示詞以新的門市場景開始，不需要承接。
7. 全部成功後按 Tree 的「🎬 僅匯出」；預期總長 **549 幀 ≈ 22.875 秒**，與舊工作流 `H3_finite_segments` 的設計總長一致。`H3_EP3_branch_shot_*.mp4` 是三段分段輸出，`H3_EP3_seamless_export_*.mp4` 是最終合併片。

注意：舊提示詞的 `[Shot 1] At 00:00.0`、`non_diegetic_music: none — …` 等細節不是最新 skill 的最純格式，但既有工作流已驗證能跑，**回歸測試先不要重寫它**；先確認新引擎能重現舊結果，之後要優化提示詞再改格式。另請確認舊 `input/minimax_h3_timeline_director/` 的 18 張圖與 `03045.m4a` 仍在原位，否則 Material Planner 會找不到素材；`03045.m4a` 是 `audioMode=reference`，MVP 可正常使用，不是被擋下的 locked audio。
