# drive_coding1_claude
ドライブコーディングできるかな

ドライブするたびに、そのドライブ中に設計した機能を1つずつ付け足していくサイトです。

公開URL（GitHub Pages）：https://wagomuchan.github.io/drive_coding1_claude/

## これまでの回

| 回 | 作ったもの | フォルダ |
|---|---|---|
| 第4回 | ソフトクリーム | [drives/04-softcream/](drives/04-softcream/)（公開手順：[SETUP.md](drives/04-softcream/SETUP.md)、設計書：[DESIGN.md](drives/04-softcream/DESIGN.md)） |
| 第3回 | 豆苗 | [drives/03-toumyou/](drives/03-toumyou/)（公開手順：[SETUP.md](drives/03-toumyou/SETUP.md)） |
| 第2回 | 支離滅裂おみくじ | [drives/02-omikuji/](drives/02-omikuji/)（公開手順：[SETUP.md](drives/02-omikuji/SETUP.md)） |
| 第1回 | ドライブの思い出マップ | [drives/01-memory-map/](drives/01-memory-map/)（公開手順：[SETUP.md](drives/01-memory-map/SETUP.md)） |

## フォルダ構成

```
index.html            トップページ（各回へのリンク一覧）
assets/common.css     サイト共通の見た目
drives/
  01-memory-map/      第1回：ドライブの思い出マップ
    index.html        ページ本体
    app.js            タブ・地図・記録フォーム・一覧・バックアップの動き
    location.js       現在地の取得（GPS → だめならIPから大まかに）
    storage.js        データの保存・読み込み（自分の記録＝ブラウザ内、みんなのマップ＝Apps Script）
    manifest.webmanifest, icon-*.png  「ホーム画面に追加」用のアプリ情報とアイコン
    style.css         このページの見た目
    gas/Code.gs       Google Apps Script に貼り付けるサーバー側のコード
    SETUP.md          スプレッドシートと Apps Script の設定、公開の手順
  02-omikuji/         第2回：支離滅裂おみくじ
    index.html        ページ本体
    app.js            おみくじを引く・結果・シェア・パーツ追加の動き
    omikuji.js        運勢19個・最初のパーツ・確率の計算
    weather.js        東京の今日の天気（Open-Meteo）
    storage.js        保存・読み込み（今日の結果＝ブラウザ内、パーツ＝Apps Script）
    style.css         このページの見た目
    gas/Code.gs       Google Apps Script に貼り付けるサーバー側のコード
    SETUP.md          スプレッドシートと Apps Script の設定、公開の手順
  03-toumyou/         第3回：豆苗
    index.html        ページ本体
    app.js            なぞって収穫・まとめて送る・10秒ごとの読み直し・ランキング・ニックネーム・シェア
    pack.js           豆苗パックの絵、なぞった線の当たり判定、収穫の演出
    sound.js          ブチッという音（Web Audio で作る）
    vault.js          先月のチャンピオンだけに見える宝物庫の飾り（SVG）
    speed.json        育つ速さの設定（Apps Script が読みにいく。Claude Code が書き換える）
    storage.js        保存・読み込み（畑とランキング＝Apps Script、名前と消音＝ブラウザ内）
    manifest.webmanifest, icon-*.png  「ホーム画面に追加」用のアプリ情報とアイコン
    style.css         このページの見た目
    gas/Code.gs       Google Apps Script に貼り付けるサーバー側のコード
    SETUP.md          スプレッドシートと Apps Script の設定、公開の手順
  04-softcream/       第4回：ソフトクリーム
    DESIGN.md         設計書（ドライブ中に決めたこと）
    index.html        ページ本体
    app.js            スタート・操作・ランキング・ニックネーム・シェア
    tower.js          クリームの塔の動きと絵（canvas）
    sound.js          間抜けなBGMと崩れる音（Web Audio で作る）
    storage.js        保存・読み込み（ランキング＝Apps Script、名前・自己ベスト・消音＝ブラウザ内）
    manifest.webmanifest, icon-*.png  「ホーム画面に追加」用のアプリ情報とアイコン
    style.css         このページの見た目
    gas/Code.gs       Google Apps Script に貼り付けるサーバー側のコード
    SETUP.md          スプレッドシートと Apps Script の設定、公開の手順
```

## 新しい回を追加するとき

1. `drives/02-なにか/` のようにフォルダを作って、その回のページを入れる
2. トップの `index.html` にある `<li>` を1つコピーして、内容を書き換える
3. この README の「これまでの回」に1行足す
