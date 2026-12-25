# MiniMax H3 導演台 × Clip Bin 合體工作流：提示詞規範 v1

本規範用來統一兩種原本不同的寫法：

1. **TimelineDirector 的長片分段提示詞**：依 `minimax-h3-timeline-prompts`（以下簡稱「導演台 skill」）與官方 Ref2VA 規則，處理手動 GEN 時間框、重疊接縫、二採與長片。
2. **PrefixStream 的單段續寫提示詞**：一段一個鏡頭、Tree/Deck 逐段生成、以父段 latent 續接。

結論：**不另創新的欄位格式。以官方 Ref2VA 六欄位為共同骨架，以導演台 skill 作為續接與長片的主規範，以 `minimax-h3-video-prompt` 的官方 Ref2VA 細則作為語言格式依據；PDF 只當成獨立的 Ref2VA 範例語料。**

## 1. 三份參考資料的角色

| 參考 | 採用什麼 | 不採用什麼 |
| :--- | :--- | :--- |
| **導演台 skill：`minimax-h3-timeline-prompts`** | 主規範。GEN 時間框、H3 幀格、重疊接縫、`[Shot 1]` 承接規則、逐段素材重新編號、六欄位順序、交付前自檢 | 它的時間規劃預設用於 Material Planner 手動多段時間線；單段互動式分支時，改由 Tree Picker 的 `overlap_frames` 決定前綴 |
| **`minimax-h3-video-prompt`／官方 `ref-en.txt`** | Ref2VA 六欄位的正式語法：`<Subject N>`、`<Picture N>`、`<Video N>`、`<Audio N>`、`retention_analysis`、鏡頭運動、對白 `<d>`、畫外音、音景與配樂 | 它是「單次生成一個目標影片」的格式，不會知道 Clip Bin 的父段與自動重疊 |
| **`MiniMax_H3_Ref2VA_CN.pdf` 與配套 YouTube 教學** | 真實的 PrefixStream 樹狀續寫範例語料：動作編排、運鏡、燈光、服裝材質、角色左右位置、`<Subject>`／`<Picture>` 定義、現場聲與 `N/A` 配樂。它是「狀態連續型 Ref2VA」：開頭直接寫與父段結尾一致的狀態，靠 latent 前綴承接，沒有另寫固定前綴的 `[Shot 1]` 段落 | PDF 頁面寫的 6×5s／12×5s 是名目故事長度，不是成片長度。教學影片說明 39 幀重疊由 PrefixStream 自動搬運，A 組名目 30 秒實際約 22 秒、B 組名目 60 秒實際約 44 秒。不要把它誤讀成無重疊的獨立片段剪接 |

### PDF 的格式細節仍不要照抄

- 我們的工作流是 H3 的 **24fps**、合法幀數 **`5 + 17n`**（例如 5 秒通常規畫為 124 幀，約 5.167 秒），不是 30fps。
- B12 的原始提示詞結尾寫 `30fps`、`[Shot 1] 00:00–00:00.800`；B 系列原始教學影片確實是 30fps 專案。我們合體工作流是 24fps，因此沿用它的英文描述法，但時間與幀數要改成 Material Planner 的實際值。PDF 有些頁用 `[Shot 1] 00:00–00:01.600` 的區間格式，有些頁用 `0.00–2.07 | ...`；本插件交付若照導演台 skill，優先用：
  - `[Shot 1]` 不帶時間戳。
  - 後續鏡頭用 `[Shot 2] At 00:03.250, the shot cuts to ...`。
- PDF 可以學它的英文描述密度與動作、光影、聲音寫法，但不要把「每段 5 秒獨立生成後剪接」的內容安排，貼進需要重疊續接的子鏡頭。

## 2. 所有提示詞共用的固定骨架（先選 T2VA 或 Ref2VA）

先看 Material Planner 這一段有沒有實際提供參考素材：

- **有參考圖片／影片／音訊**：用 Ref2VA 六欄位（下列格式）。
- **完全沒有參考素材的純文字段，或只靠父段 latent 續接而沒有新參考素材**：用 T2VA 三欄位 `integrated_multimodal_description` → `overall_soundscape` → `non_diegetic_music`；`[Shot 1]`、鏡頭時間與續接規則完全相同。導演台附的純文字工作流也是用 T2VA 三欄位。

送進 ComfyUI 的是英文版，中文只供人工對照。Ref2VA 欄位名稱、順序不可改、不可翻譯：

```text
subject_definitions:
summary:
retention_analysis:
detailed_description:
overall_soundscape:
non_diegetic_music:
```

兩種模式都必須遵守：

- `<Subject N>` 是人物、場景、道具等可重用內容；由參考圖定義時，在 `<Subject N>` 內註明來自 `<Picture N>`。只有當圖片本身是某鏡的首幀／關鍵幀／尾幀／構圖錨點，才單獨列 `<Picture N>` 的條目。
- 每段自己的素材重新從 1 編號。不要虛構介面裡沒有的 `<Picture N>`、`<Video N>`、`<Audio N>`；**自動承接的父段前綴不是新的 `<Video N>`**。
- `summary` 開頭使用任務類型前綴，例如 `[reference generation]`、`[video continuation]`、`[reference generation + audio reference]`。
- `retention_analysis` 逐項寫出每個引用的保留方式與出現位置，不能只寫一句「全部保留」。
- `detailed_description` 依播放順序寫：整體風格 → 場景／燈光 → 逐鏡構圖、人物位置、外觀、動作、表情、運鏡、參考內容何時生效、對白。不要只寫劇情摘要。
- 運鏡寫成自然英文：類型＋幅度＋速度，例如 `the camera pushes in with small amplitude at slow speed`。
- 對白只寫在 `detailed_description` 的 `<d>[Language] 原文</d>`；原文逐字保留、不翻譯。畫外音用 `says in an off-screen voiceover`，並註明畫面人物嘴唇未動。
- `overall_soundscape`：1–4 句環境聲、動作聲、非語言人聲；不重複對白與畫內音樂。`non_diegetic_music`：只寫配器、速度、節奏、動態；無配樂寫 `N/A`。

## 3. 合體工作流：先看 Tree Picker 是哪一種模式

### A. 全新根鏡頭：自動續寫的第一段（空專案）、切換新場景、獨立新片頭

這三種在 Bridge 內都是 `context_latent = None`，**沒有父段前綴**，整段都是新內容。提示詞照「第 1 段」寫：

- `[Shot 1]` 不帶時間戳，可以從動作開頭直接開始。
- 後續切鏡用 `[Shot 2] At 00:SS.mmm, ...`。
- **切換新場景**與**獨立新片頭**在提示詞上規則相同，差別只在 Clip Bin 的剪輯血緣：Scene Cut 會記成接在所選鏡頭之後，Independent Root 不掛父節點。兩種都不要寫上一段的畫面，因為沒有 latent 前綴。
- 即使選的是 Scene Cut，也不要在 `[Shot 1]` 描述上一個場景的尾幀，否則模型沒有被強制承接的畫面卻被文字要求重現，容易生成錯亂。

### B. 有父段：自動續寫、嚴格接力、中段分叉

這三種都有 `context_latent`，實際重疊 `O` 幀是 Tree Picker 的 `branch_cut_frames`／Bridge 的 `overlap_frames` 對齊後的實際值。計畫總長 `N` 幀包含前綴；**真正的新內容是後 `N - O` 幀**。

導演台 skill 的嚴格前綴規則（第 2 段起）如下；後面再補充教學影片實測可行的狀態連續式：

1. `[Shot 1]` **只負責重現承接的 `O` 幀**：景別、機位、人物左右位置、姿態、視線、動作相位、道具位置、光線色溫、當下環境聲／對白進度。不可在重疊區直接開始新劇情或新鏡頭。
2. 重疊界線是 `B = O / 24` 秒，時間戳格式為 `MM:SS.mmm`。以實際 `O` 為準：39 → `00:01.625`、22 → `00:00.917`、5 → `00:00.208`。不要自行沿用其他設定的秒數。
3. 重疊結束後：
   - **同一個連續鏡頭**：`After 00:01.625, the same uninterrupted shot continues as ...`（把 `00:01.625` 換成實際的 `B`）
   - **要切到新鏡頭**：`[Shot 2] At 00:01.625, the shot cuts to ...`（把 `00:01.625` 換成實際的 `B`）
4. 段內時間戳一律從本段 `00:00.000` 起算，嚴格遞增，不得超過 `N / 24` 秒。
5. 中段分叉的 `[Shot 1]` 要重現**父段被截斷位置的尾幀狀態**，不是父段原本的結尾；例如從父段 2.5 秒處分叉，就接該處的姿勢、表情、場景狀態。

#### 兩種子鏡頭寫法（A 為導演台 skill 標準；B 有教學實測案例）

- **A. 嚴格前綴式（推薦，尤其正式量產與復現困難時）**：下面模板，明確把 `[Shot 1]` 限定在前 `O` 幀，`B` 秒後才開始新動作。這能讓提示詞與被固定住的 latent 前綴對齊。
- **B. 教學的狀態連續式**：照普通完整 Ref2VA 寫法，從 `00:00` 起算，但開頭只描述父段結尾已達到的狀態（例如 B12 的「金色神鳥已消失，只剩金色瞳孔」承接 B11），再往下發展新動作。39 幀前綴仍由模型固定，提示詞不會改寫它；教學影片證明可得到 22 秒／44 秒的成片，但前 1.625 秒的提示詞與實際固定畫面可能只是語意一致而非逐幀一致，較吃提示詞撰寫與抽卡。**不要把需要在 00:00–00:01.625 發生的新切鏡或關鍵動作只寫在這段時間內**。

兩種都不是「無重疊」：B 組提示詞的最終 B12 本身沒有寫 `[Shot 1]` 的固定前綴聲明，是因為作者用狀態一致性讓模型自然銜接；這不是因為 Auto／Strict 沒有帶入父段 latent。

#### 子鏡頭模板（重疊後切新鏡頭）

```text
subject_definitions:
<Subject 1> is ... defined by <Picture 1>.
...

summary:
[reference generation] The target clip continues from the preserved tail of its parent shot, then ...

retention_analysis:
<Subject 1> (appears in [Shot 1], [Shot 2]): fully_preserved - ...
...

detailed_description:
<overall style, environment, lighting and continuity notes>
[Shot 1] The shot opens on the exact continuation state of the preceding clip: <composition, camera, subject positions, pose, gaze, action phase, props, lighting, ongoing sound>. During the fixed first 1.625 seconds, <continue the same action with no new story or cut>.
[Shot 2] At 00:01.625, the shot cuts to <new shot, camera, action, position, lighting...>.
...

overall_soundscape:
...

non_diegetic_music:
...
```

#### 子鏡頭模板（重疊後同一鏡頭繼續）

```text
[Shot 1] The shot opens on the exact continuation state of the preceding clip: <same state>. During the fixed first 1.625 seconds, <continue the existing action>. After 00:01.625, the same uninterrupted shot continues as <new action direction>.
```

上面模板以 39 幀重疊（1.625 秒）為例；請把 `1.625` 與 `00:01.625` 一起換成實際 `B = actual_overlap / 24` 的數值。英文提示詞中不要留下 `# 註解` 或中文占位文字。

`summary` 的任務類型可依實際素材調整：導演台 skill 的交付預設用 `[reference generation]`；若你有明確提供參考影片或參考音訊，可再依官方 `ref-en.txt` 加 `audio reference`、`video continuation` 等前綴。不要把沒有實際提供的素材寫成有對應參考標籤。

## 4. 參考素材、時間與配樂的實務規則

- **素材重新編號**：每一段提示詞的 `Material Plan` 只看該段被指派的圖片、影片、音訊。上一段用過的 `<Picture 1>` 不會自動在下一段存在，需由你在 Material Planner 把素材分配到該段，再依介面顯示的順序重寫標籤。
- **角色一致性**：以 PDF 的寫法為例，A01–A06 都把 `<Subject 1>` 綁到 `<Picture 1>`、`<Subject 2>` 綁到 `<Picture 2>`；我們照這個精神，用 `<Subject N>` 穩定描述人物，並在 `retention_analysis` 指明完整保留的服裝／外觀。差別是續接段多了父段尾幀的狀態要延續。
- **時長要跟目前 Material Planner 鏡頭一致**：提示詞內若寫「5 seconds」「5.17 seconds」「24fps」，要和實際計畫 `N` 幀相符。不要直接照抄 PDF B 系列的 `30 fps`。
- **音效**：PDF 使用 `N/A` 表示未指定聲音；在導演台可用 1–4 句明確寫環境聲與動作聲。若未來接上鎖定原始音軌，仍不要讓提示詞重複要求同一段台詞或畫內音樂，避免與原聲重疊。

## 5. 導演台批次長片模式（後續整合時）

當合體流程新增「一次生成多段」的批次模式時：

- 一般新開的長片：第 1 段吃「全新根鏡頭」模板，第 2 段起全部吃「子鏡頭」模板。
- 從 Clip Bin 某個父鏡頭開始批次：**本批次第一個新鏡頭**就吃「子鏡頭」模板；後續新鏡頭以它為父段往下接。
- GEN 時間框、接縫位置、長度、幀數仍完全依導演台 skill 的 `h3_timeline_plan.py` 流程與 `check`；Scene Cut 屬於新場景，應作為新場景鏈的第 1 段，不要把切鏡放在重疊前綴中。

## 6. 交付前自檢

- [ ] 六欄位名稱、順序正確；全英文（對白／畫內文字原文除外）。
- [ ] Root／Scene Cut／Independent Root 的 `[Shot 1]` 可以直接開始新動作，沒有偷寫父段尾幀。
- [ ] 採 A 嚴格前綴式時：Continue／Strict／Branch 的 `[Shot 1]` 只描述承接的前綴，且與 Tree Picker 目前選取（或被截斷）的父段尾幀一致；新劇情或切鏡發生在實際時間戳 `B`（`MM:SS.mmm`）之後。
- [ ] 採 B 狀態連續式時：開頭描述與父段結尾狀態一致；沒有把必須發生的新切鏡或關鍵動作只安排在承重的 `O` 幀內。
- [ ] 所有時間戳遞增、在 `N / 24` 秒內；`B` 是用實際重疊幀數算出來的。
- [ ] 參考標籤只用本段 Material Planner 實際有提供的素材，重疊父段沒有被虛構為 `<Video N>`。
- [ ] 對白原文在 `<d>` 內，畫外音有嘴唇未動描述；`overall_soundscape` 與 `non_diegetic_music` 不重複對白／配樂分工清楚。
- [ ] 執行後核對 `Branch Shot Sampler.status` 的 `actual_overlap`；若因 H3 幀格對齊而改變，提示詞中的 `B` 要跟著更新。
