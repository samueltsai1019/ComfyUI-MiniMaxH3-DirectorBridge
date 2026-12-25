# v0.3 Shot Planner：共用素材庫＋本地影片時間軸

## 更新

用 v0.3.0 完整 ZIP 覆蓋插件資料夾，重啟容器之後 `Ctrl+F5`／`Cmd+Shift+R`。既有 `MiniMaxH3_ShotPlanner_MVP.json`、`MiniMaxH3_ShotPlanner_EP3_G01-G03_TEST.json` 已轉成 v2 狀態；舊版 per-shot 欄位若被打開會自動遷移到共用素材庫，不需重建工作流。

## 新的操作流程

1. 面板上方是 **📦 專案素材庫**，分頁：`參考圖片`／`參考音訊`／`參考影片`。
2. 在素材庫分頁按「＋ 上傳…」或直接把檔案拖到企劃台，素材只存到素材庫一份；卡片會顯示目前被幾張企劃卡引用。
3. 點左側要編輯的鏡頭企劃卡（例如 G02，青色外框）。
4. 從素材庫：
   - 把圖片拖到下面的「本鏡參考圖片」區，或按圖片右上角 `＋`；順序就是 `<Picture 1>`、`<Picture 2>`…。已加入的圖片可在本鏡區拖曳排序。
   - 把音訊拖到「本鏡參考音訊」區，或按 `＋`；固定為 reference（音色參考）。
   - 把影片拖到「本鏡參考影片時間軸」，或按 `＋`；可在同一鏡放多支影片。
5. 時間軸操作：
   - 拖 block 本體：移動這支影片在本鏡出現的起點
   - 拖 block 左右邊緣：裁切素材入點／可用長度
   - 點 block 或列表列：在下方 inspector 精確輸入時間線起點、素材入點、使用長度、用途（可編輯參考／固定 Guide／僅固定邊界）、參考寬高（0=自動）
   - 所有時間皆為本鏡卡的本地時間；G01 的時間軸和 G02 的時間軸互不相干
6. 若 Tree Picker 目前有選定父段，時間軸前面會畫橘色斜線的「父段承接」區（幀數讀自 Bridge `overlap_frames`）；放在該區的參考影片不會取代父段固定 latent，UI 會顯示提醒。要影響新畫面，把影片移到承接秒數之後；新根／Scene Cut 沒有承接區。
7. 參考影片原聲：勾選「參考影片原聲」→ Bridge 走 Director 的 LockedAudioSlice/LockAudioLatent 鎖原聲；取消且存在參考影片 → SilentAudioSlice 靜音鎖；無參考影片 → 一般 soft audio。`status` 會顯示 `audio_policy`。
8. 新增／複製／刪除鏡頭企劃卡的行為不變：新增是空白獨立卡，不會更動任何其他卡；刪除企劃卡不會刪素材庫與 Clip Bin 已生成鏡頭。素材庫刪除素材時若被引用會先確認，並從所有企劃卡移除引用。

## 已保留的 v0.2 功能

- 每張企劃卡的獨立提示詞、生成秒數、二採、解析度選擇器（ComfyUI ResolutionSelector 同公式 / 自訂寬高）
- 生成後 Clip Plan Tagger 寫入 `source_plan_id` / `source_plan_name`，Shot Planner 卡片顯示 `Tree ×N` 與橘色「目前 Tree 接力源」徽章
- Tela／SelfLift／overlap 由 Branch Shot Sampler 控制，不在 Shot Planner 裡改成批次

## v0.4 已補上（本文件其餘為 v0.3 基礎）

- Tree canvas / Deck cards 的實際彩色外框已由 companion `clip_bin_plan_highlight.js` 完成（青色＝active 企劃的已生成鏡頭；橘色虛框＝目前父段）
- 影片時間軸已加入 filmstrip 縮圖、Web Audio 波形、scrub preview（最近縮圖＋時間線／素材時間）
- 本鏡參考音訊可逐鏡切換 `reference`／`locked`；locked 走 Director 原音鎖定路徑
- 尚未做：影片多軌音訊排列、拖曳播放頭即時影音解析、波形放大／縮放
