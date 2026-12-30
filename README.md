# MiniMax H3 Director Bridge

ComfyUI 橋接插件，將 **TimelineDirector** 的 Tela／SelfLift 取樣能力與 **PrefixStream** 的 Clip Bin 樹狀工作流整合，並提供獨立的 **Shot Planner（鏡頭企劃台）** 介面。

## 功能特色

- **Independent Shot Planner**：每張鏡頭企劃卡各自保存提示詞、解析度、生成秒數、二採設定與參考素材；可新增、複製、刪除、拖曳排序。
- **共用素材庫**：圖片、音訊、影片只上傳一次，可被多張企劃卡重複引用，各自保留引用順序。
- **每鏡本地影片時間軸**：支援多支參考影片、拖曳位置、裁切入點／長度、固定 Guide／可編輯參考／僅固定邊界，以及縮圖條、波形與 scrub preview。
- **Tree／Deck 整合**：Tree Picker 決定父段、分岔、Scene Cut、Independent Root 與 Strict Chaining；已生成鏡頭以青色（企劃）／橘色（父段）外框標示。
- **Director 取樣引擎**：使用 TimelineDirector 的 Plan Encoder、Drift-Control 續接、SelfLift 二採與 Tela 加速（不符合資格時自動回退原生取樣）。
- **Clip Bin 強化**：Context AV VAE Decode、Lineage Decode 無縫匯出、企劃 ID metadata、專案庫刪除、參考影片原聲鎖定／靜音、獨立音訊 `reference`／`locked`。
- **內建解析度選擇器**：與 ComfyUI 核心 `ResolutionSelector` 相同公式，支援比例、百萬像素與對齊倍數，也可自訂寬高。

## 必要前置節點

DirectorBridge 是橋接層，不能單獨運作：

| 必要性 | 插件 | 用途 |
| :--- | :--- | :--- |
| 必要 | [ComfyUI-MiniMaxH3-TimelineDirector](https://github.com/Songssx/ComfyUI-MiniMaxH3-TimelineDirector) | Material Planner、Plan Encoder、Drift-Control、SelfLift、Tela handoff |
| 必要 | [ComfyUI-MiniMaxH3-PrefixStream](https://github.com/knoic/ComfyUI-MiniMaxH3-PrefixStream) | Clip Bin Tree Picker／Deck、ClipBin Saver、Context Decode、Lineage Decode |
| 執行範例工作流必要 | [ComfyUI-VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) | 範例中的 `VHS_VideoCombine` 單段 MP4 與整鏈匯出 |

另外：

- ComfyUI 0.48.0+（已於 0.49.0 測試），需有原生 MiniMax H3 節點與對應模型、CLIP、VAE；模型不包含在本插件中。
- 本插件沒有額外 Python 依賴，不需要安裝 KJNodes 或另接 `ResolutionSelector`。
- Tela 是選用加速：TimelineDirector 會自動偵測可用的 Linux `libtela.so`（v0.5.22）或舊 `libh3.so`；找不到時回退 ComfyUI 原生取樣。

## 安裝

一般 ComfyUI：

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/samueltsai1019/ComfyUI-MiniMaxH3-DirectorBridge.git
```

Unraid `mmartial/comfyui-nvidia-docker`：

```bash
cd /mnt/user/appdata/comfyui-nvidia/basedir/custom_nodes
git clone https://github.com/samueltsai1019/ComfyUI-MiniMaxH3-DirectorBridge.git
chown -R 99:100 ComfyUI-MiniMaxH3-DirectorBridge
docker restart ComfyUI-Nvidia-Docker
```

重新啟動 ComfyUI 後，在瀏覽器用 `Ctrl + F5`／`Cmd + Shift + R` 強制刷新。節點位於 `MiniMaxH3/DirectorBridge` 分類。

## 快速使用

1. 匯入 `example_workflows/MiniMaxH3_ShotPlanner_MVP.json`。
2. 在 Shot Planner 左側選擇或新增一張鏡頭企劃卡，填寫提示詞、解析度與二採設定。
3. 從共用素材庫拖入此鏡需要的圖片／音訊／影片；影片可拖到本鏡時間軸裁切。
4. 在 Tree Picker 選擇父段或模式（Auto Continue／Strict／Scene Cut／Independent Root）。
5. 按一次 Queue 生成一個鏡頭；Clip Bin Saver 存檔後，Tagger 會把企劃 ID 寫入 metadata。
6. 全部片段完成後，按 Tree Picker 的「僅匯出」執行 Lineage Decode 整鏈匯出。

## 範例工作流

- `example_workflows/MiniMaxH3_ShotPlanner_MVP.json`：推薦，使用獨立 Shot Planner 的通用純文字測試。
- `example_workflows/MiniMaxH3_BranchDirector_MVP.json`：使用 Material Planner 的基礎 Bridge 版本。

## 節點

| 節點 | 分類 | 功能 |
| :--- | :--- | :--- |
| `MiniMax H3 Shot Planner (Independent Shots)` | MiniMaxH3/DirectorBridge | 獨立鏡頭企劃卡、素材引用、影片時間軸、解析度與二採設定 |
| `MiniMax H3 Branch Shot Sampler (Director x Clip Bin)` | MiniMaxH3/DirectorBridge | 單鏡編碼、續接、Tela／SelfLift 取樣並輸出 sampled latent |
| `MiniMax H3 Clip Plan Tagger` | MiniMaxH3/DirectorBridge | 將 `source_plan_id`／`source_plan_name` 寫入 Clip Bin metadata |

前端 companion script 會自動提供 Tree／Deck 彩色外框、專案庫刪除按鈕與其他 UI 整合，不需要額外接線。

## Changelog

### v0.4.9

- **Added**：跨單段生成保存 SelfLift low-resolution carry，從 Clip Bin 載入父段後自動還原，讓獨立重抽保有與原始導演台一致的續接狀態。
- **Added**：低解析 carry 快取狀態日誌（`cached`／`restored`／`miss`）。
- **Changed**：二採父段缺少必要 carry 快取時改為明確中止，避免默默以降級路徑生成；可用環境變數 `H3_BRIDGE_ALLOW_MISSING_LOW_RES_CARRY=1` 明確允許降級。

### v0.4.8

- **Public release**：加入 GPL-3.0 授權與公開版文件。
- **Examples**：只保留通用 MVP 範例；範例不再需要 KJNodes。

### v0.4.7

- **Added**：每張鏡頭企劃卡直接提供複製 `⧉` 與刪除 `🗑` 快捷按鈕。
- **Changed**：複製副本自動命名並插入來源卡後方；刪除非 active 卡不影響目前編輯卡。

### v0.4.6

- **Added**：鏡頭企劃卡拖曳排序。
- **Added**：本鏡參考圖片／音訊拖曳排序（同步更新 `<Picture N>`／`<Audio N>`）。
- **Added**：參考影片列表拖曳排序（同步交換時間軸起點以維持 `<Video N>` 順序）。

### v0.4.5

- **Added**：Clip Bin 專案庫刪除功能，含 Clip 數量提示與二次確認。
- **Security**：後端拒絕路徑穿越、隱藏目錄與 symlink。

### v0.4.4

- **Fixed**：修正拖動節點外框時內部 UI 高度不穩定／無限延伸的問題。

### v0.4.3

- **Fixed**：修正 Shot Planner／Tree Picker 面板與節點標題的對齊。

### v0.4.2

- **Fixed**：修正 Tree Picker 預設高度不足與下方控制項被裁切的問題。

### v0.4.1

- **Fixed**：修正 Shot Planner 上方出現多餘空白與高度不足。

### v0.4.0

- **Added**：Tree canvas 與 Deck 卡片的企劃／父段彩色外框與標籤。
- **Added**：影片時間軸縮圖條、波形與 scrub preview。
- **Added**：獨立參考音訊逐鏡選擇 `reference`／`locked`。

### v0.3.1

- **Fixed**：改善 Shot Planner 面板預設高度、內部捲動與「新增鏡頭企劃」按鈕可見性。

### v0.3.0

- **Added**：專案共用素材庫（圖片／音訊／影片）。
- **Added**：每鏡參考圖片／音訊引用清單與本地參考影片時間軸（多影片、拖曳裁切、Guide 模式）。
- **Added**：參考影片原聲鎖定、停用原聲時的靜音 latent，以及每鏡 `locked` 音訊輸出。
- **Changed**：舊版每鏡素材自動遷移到 v2 資料結構。

### v0.2.2

- **Added**：內建解析度選擇器（同 ComfyUI `ResolutionSelector` 公式，另保留自訂寬高）。

### v0.2.1

- **Added**：Shot Planner 版 MVP 範例工作流。

### v0.2.0

- **Added**：獨立鏡頭企劃台 UI、每卡提示詞／素材／時長／二採設定。
- **Added**：`MiniMax H3 Clip Plan Tagger` 與企劃 ID metadata（`source_plan_id`／`source_plan_name`）。
- **Added**：Shot Planner 的企劃與父段徽章。

### v0.1.1

- **Fixed**：修正從 TimelineDirector `NODE_CLASS_MAPPINGS` 取得 SelfLift sampler 的相容性。

### v0.1.0

- **Added**：初版 `MiniMax H3 Branch Shot Sampler (Director x Clip Bin)`，整合 Material Planner、Clip Bin Tree Picker、Context Decode、ClipBin Saver 與 Lineage Decode，支援 Tela 與 SelfLift 二採。

## License

本專案以 [GNU General Public License v3.0](LICENSE) 釋出。TimelineDirector、PrefixStream、VideoHelperSuite 為各自作者的獨立專案，請依其原始授權使用。

第三方專案、授權與致謝詳見 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
