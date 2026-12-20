# chibi-tts-mimi（ロボみみ 3.1MB ブラウザ完結 日本語TTS）

サーバー不要・ブラウザ内の WebAssembly だけで動く超軽量日本語 TTS **[chibi-tts](https://github.com/simulacra-inc/chibi-tts)**（Apache-2.0）に、オリジナルキャラクター「みみ」の声を `add-voice` で追加学習（1,000ステップ）した **`chibi-tts-mimi`** のモデル配布 & GitHub Pages ライブデモです。

> **English Summary:** `chibi-tts-mimi` is an Apache-2.0 fine-tuned checkpoint of `simulacra-inc/chibi-tts` adding the `"mimi"` Japanese voice (3.10 MB int4 / 5.05 MB int8 GGUF). It ships with a 100% self-contained GitHub Pages WebAssembly demo (`index.html`) powered by `chibi-runtime` and `chibi-yomi` with zero external servers or CDNs.

---

## ライブデモ（GitHub Pages）

以下の URL でそのままブラウザ上でお試しいただけます（サーバー不要・WebAssembly 完結）。

- デモ URL：[https://imaminet.github.io/chibi-tts-mimi/](https://imaminet.github.io/chibi-tts-mimi/)
- モデル配布（Hugging Face）：[https://huggingface.co/imaminet/chibi-tts-mimi](https://huggingface.co/imaminet/chibi-tts-mimi)
- X（よみ×みみ）：[https://x.com/yomimimicf](https://x.com/yomimimicf)
- 対応機能：
  - テキスト入力 & サンプル文ボタン（分数「1/4」・難読語「目論見書」のテスト付き）
  - 読みエンジン切替：`chibi-yomi`（デフォルト・ローカル約 7 MB・外部通信なし） / **`Mecari`**（任意・初回のみ Hugging Face から約 29 MB を取得・キャッシュ）
  - 話者切替：`mimi`（デフォルト） / `mio` / `yamato`
  - 量子化切替：`int4`（**3.10 MB**） / `int8`（**5.05 MB**）
  - 話速スライダー（`0.7x` 〜 `1.4x`）
  - Web Audio API リアルタイム波形 & 生成時間 / RTFx 表示
  - 生成音声の WAV ダウンロード（24 kHz / 16-bit PCM mono）

---

## 特徴・実測スペック

| 項目 | 値 |
|---|---|
| 本体モデルサイズ | `int4`: **3.10 MB** / `int8`: **5.05 MB**（`chibi-yomi-int4`: 6.76 MB + `words.tsv`: 0.19 MB） |
| 収録話者 | `yamato`, `mio`, **`mimi`**（追加学習） |
| サンプリングレート | 24,000 Hz（モノラル） |
| 実測速度（Node.js WASM 1スレッド） | `int4`: **RTFx 29.0x**（単発：5文 33.15秒を 1.15秒）／**27.0x**（連続3回中央値、`chibi-runtime 0.2.0`） |
| 追加学習前との比較（4文平均ピッチ） | 元モデル `mio`: 429.1 Hz → **`mimi`**: **380.8 Hz**（教師音声 377.2 Hz との差 **+3.6 Hz**） |

※ 既知の制限：既定の `chibi-yomi` では `1/4` のような分数や一部の漢字（例：「目論見書」「市場」）を誤読する場合があります。必要に応じてデモ内の読みエンジンを **Mecari** に切り替えてお試しください（初回のみ Hugging Face `simulacra-inc/mecari-web` から約 29 MB を取得・キャッシュします）。

---

## フォルダ構成

```text
chibi-tts-mimi/
├── index.html                  # GitHub Pages ライブデモ
├── app.js                      # WASM ロード・音声合成・波形描画
├── style.css                   # デモUIスタイル
├── assets/
│   └── robo_mimi.png           # ロボみみアイコン (512x512)
├── models/
│   ├── chibi-tts-mimi-int4.gguf  (3.10 MB)
│   ├── chibi-tts-mimi-int8.gguf  (5.05 MB)
│   ├── chibi-yomi-int4.gguf      (6.76 MB)
│   └── words.tsv                 (0.19 MB)
├── runtime/                    # chibi-runtime ブラウザ用最小セット (tts/yomi WASM + js)
├── .nojekyll                   # GitHub Pages 静的配信設定
├── LICENSE                     # Apache-2.0
├── NOTICE                      # 帰属表記・派生情報
└── README.md
```

---

## 使い方

### ブラウザ（静的サイトに組み込む場合）

```js
import { runtime as yomiRuntime } from "./runtime/js/yomi.mjs";
import { runtime as ttsRuntime, Speaker } from "./runtime/js/tts.mjs";
import { place } from "./runtime/js/load.mjs";

const [yomiMod, ttsMod, yomiBytes, ttsBytes, wordsText] = await Promise.all([
  yomiRuntime(),
  ttsRuntime(),
  fetch("./models/chibi-yomi-int4.gguf").then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
  fetch("./models/chibi-tts-mimi-int4.gguf").then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
  fetch("./models/words.tsv").then((r) => r.text()),
]);

place(yomiMod, yomiBytes);
const reader = yomiMod.Reader.from_reserved();
reader.set_dictionary(wordsText);

place(ttsMod, ttsBytes);
const speaker = new Speaker(ttsMod.Synthesizer.from_reserved(), reader);

const { audio, sampleRate } = speaker.speak("こんにちは。ロボみみだよっ！", {
  voice: "mimi",
  speed: 1.0,
});
```

### Node.js（ローカルファイルから使う場合）

```js
import fs from "node:fs/promises";
import { runtime as yomiRuntime } from "chibi-runtime/yomi";
import { runtime as ttsRuntime, Speaker } from "chibi-runtime/tts";
import { place } from "chibi-runtime/js/load.mjs";

const yomiMod = await yomiRuntime();
place(yomiMod, new Uint8Array(await fs.readFile("./models/chibi-yomi-int4.gguf")));
const reader = yomiMod.Reader.from_reserved();
reader.set_dictionary(await fs.readFile("./models/words.tsv", "utf-8"));

const ttsMod = await ttsRuntime();
place(ttsMod, new Uint8Array(await fs.readFile("./models/chibi-tts-mimi-int4.gguf")));
const speaker = new Speaker(ttsMod.Synthesizer.from_reserved(), reader);

const result = speaker.speak("サーバーなしで動いています！", { voice: "mimi", speed: 1.0 });
console.log(result.sampleRate, result.audio.length);
```

---

## 追加学習の条件（再現メモ）

- ベースモデル：`simulacra-inc/chibi-tts`（step `110000`, 話者 `yamato` / `mio`）
- 教師音声：`speech.cpp`（`irodori-tts-v5-pdd4` + `w384-48k`）で手本音声から合成
- 採用クリップ数：train `mimi` 678件（＋base replay: `yamato` 339件, `mio` 331件）/ val 63件 / test 64件
- 学習環境：Google Colab T4 GPU / **1,000ステップ**（`110000 → 111000`、約 17.6 分）
- 最終指標：total loss `13.63 → 10.03` / mel `0.733 → 0.470` / pitch error `3.73 → 1.25 st`
- 位相ノイズ設定：`yamato=1.2, mio=0.0, mimi=0.0`

---

## ライセンス・帰属表記

本リポジトリのモデル重み・デモコードは **[Apache-2.0 License](./LICENSE)** の下で公開しています。詳細な著作権表示・派生関係は **[NOTICE](./NOTICE)** をご覧ください。

- `simulacra-inc/chibi-tts` / `chibi-yomi` / `chibi-runtime`（Apache-2.0）
- `speech.cpp`（MIT）
- `dena-ai/Irodori-TTS-v5-Small-PDD-4step`（`irodori-tts-v5-pdd4`, MIT）
- `dena-ai/Semantic-DACVAE-Japanese-32dim-Distilled-Decoder`（`w384-48k`, MIT）
- `phasefield-audio/Irodori-TTS-v4.1-Anime`（MIT）

---

## 声の利用ガイドライン

本モデルおよびデモを利用する際は、以下のルールを守ってください。

- **なりすましの禁止**：実在の人物・団体になりすましたり、本人の発言と誤認させる用途で使用しないでください。
- **公序良俗に反する利用の禁止**：詐欺・誹謗中傷・ヘイトスピーチ・わいせつ表現・違法行為などへの利用を禁止します。
- **権利侵害の禁止**：第三者の著作権・肖像権・パブリシティ権その他の権利を侵害する用途で使用しないでください。
- **上流モデルの倫理指針の遵守**：Irodori-TTS 系モデルが掲げる倫理的利用制限（No Impersonation 等）を尊重してください。
