# v0.2 獨立鏡頭企劃台使用方式

適用工作流：`example_workflows/MiniMaxH3_ShotPlanner_EP3_G01-G03_TEST.json`

## 它和舊 Material Planner 的差別

Material Planner 的「更新分段」會把 G01、G02、G03 排在同一條全局時間線（0–209、187–362、340–549），由 sampler 一次處理完。Shot Planner 改成獨立的鏡頭企劃卡：

| 企劃卡 | 自己的提示詞／素材 | 自己目標長度 | Tree 關係由誰決定 |
| :--- | :--- | :--- | :--- |
| G01 | 舊 G01 的 8 張圖＋prompt | 209 幀／8.708 秒 | 新根（Independent Root 或空專案 Auto） |
| G02 | 舊 G02 的 9 張圖＋03045.m4a＋prompt | 175 幀／7.292 秒 | 在 Tree 點 G01 當父段，Bridge overlap 22 |
| G03 | 舊 G03 的 9 張圖＋prompt | 209 幀／8.708 秒 | 在 Tree 點 G02 當父段，Bridge overlap 22 |

三張卡不共享 startFrame/endFrame，不會因為按了「新增鏡頭」而改動上一張卡。切換卡片只是切換目前要編輯／生成的內容。

## 操作步驟

1. 匯入上述工作流；在 ComfyUI 節點應看到新的 **MiniMax H3 Shot Planner (Independent Shots)** 面板（左側三張卡：G01/G02/G03）。若沒出現，請確認插件資料夾有 `web/shot_planner.js`、`web/shot_planner.css` 且已重啟／強制刷新。
2. 初始 active 是 **G01（08.708s · 209 frames · 二採）**。Tree Picker 用新專案 `EP3_ShotPlanner_TEST`、Independent Root（或讓它維持 latest 但確認專案為空），Queue 一次。
3. 完成後左下／側邊應出現「Tree ×1」在 G01 卡上；表示 Clip Plan Tagger 已把 `source_plan_id=ep3_g01` 寫進該 Clip。
4. 點左側 **G02 企劃卡**（青色框移到 G02；G01 內容不受影響）。Tree Picker 點已生成的 G01 當父段（橘色「目前 Tree 接力源」徽章會出現在 G01 卡），確認 Bridge overlap_frames=22，Queue 一次。
5. 成功後 G02 卡顯示 `Tree ×1`，Tree 上 G01 下面多出子節點。點 **G03 卡**、Tree 選 G02 當父段，再 Queue。
6. 三段完成後按 Tree 的「🎬 僅匯出」；預期 549 幀／22.875 秒，輸出前綴 `H3_SP_EP3_seamless_export_*.mp4`。

## v0.2 目前已做到的連動／視覺提示

- Shot Planner 的**青色實線框**：目前編輯／下一次 Queue 要生成的鏡頭企劃
- **橘色「目前 Tree 接力源」徽章**：Tree Picker 目前選中的已生成父鏡頭，依 `source_plan_id` 對回它的來源企劃卡
- 面板右上：`✎ 編輯中：G0x` 與 `父段：G0y · clip 末八碼`
- 卡片右上 `Tree ×N`：此企劃已生成多少個 Clip 版本（重抽／分叉會累計）
- Clip Bin metadata 已保存 `source_plan_id`、`source_plan_name`；重新整理頁面或重開工作流仍可重建對應

**下一步（尚未在這版完成）**：在 Tree 畫布與 Deck 卡片上直接畫出相同青色／橘色外框、並在 Tree 上雙擊或按鈕跳回對應企劃卡。這需要一個 companion frontend script 去擴充 PrefixStream 既有的 clip_bin_picker DOM/canvas；後端 ID 與 metadata 已就位，不會再改資料格式。

## 新增／複製／刪除企劃

- **＋ 新增鏡頭**：新增空白鏡頭企劃卡（繼承上一張卡的寬高作為起始值，但提示詞／素材／秒數各自獨立）。新增後其他卡完全不動。
- **⧉ 複製企劃**：複製目前 card 的提示詞、素材、設定為新 card；生成時會得到新的 `plan_id`，Tree 可獨立對應。
- **🗑 刪除此企劃**：只刪規劃卡，不會刪除 Clip Bin 已生成的鏡頭。
- **素材**：可上傳／拖放圖片、音訊、影片到整個規劃台；圖片與音訊可拖曳排序，順序就是 `<Picture N>`／`<Audio N>`。參考影片 v0.2 為整段加入、可切換可編輯參考／Guide／僅固定邊界，尚未提供 Material Planner 那種精細時間線裁切。
- 音訊說明仍是 `reference`；MVP Bridge 尚未支援 locked 原音／關閉影片原聲，遇到會明確報錯。

## 提示詞

每張企劃卡各自保存一份 prompt；`[Shot 1]` 仍依該卡在 Tree 的續接方式撰寫：

- G01 新根：可直接開始新內容
- G02／G03 有父段且 overlap 22：前 0.917 秒由父段 latent 接手，提示詞用嚴格前綴式或教學的狀態連續式。無續接實驗版（`EP3_G02_no_continuation_7.292s.txt`）不要接到 G01 下，選 Independent Root／Scene Cut。
