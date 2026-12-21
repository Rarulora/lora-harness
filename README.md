# Lora Harness

A desktop terminal for running Claude Code on Windows: the real Claude Code on the right, all your sessions from all your accounts on the left.

**Lora Harness is an independent project. It has no official connection to Anthropic.**

![Lora Harness with two sessions side by side. The accounts and sessions shown are made up.](docs/screenshot.png)

## What it does

- Keeps each account in its own Claude Code config folder, so you need no shell shortcuts.
- Shows the 5-hour and weekly limits of every account, and suggests another account when one is full.
- Shows how full the context window of each open terminal is, as Claude Code reports it after every answer. It turns yellow at 75% and red at 90%.
- Lists the sessions of all accounts by folder with their account, branch, last activity and status, and searches inside conversations. Click an account to see only its sessions.
- Shows as many terminals at once as you like. Drag a title to arrange them, drag the lines to resize them, double-click a title to fill the window and again to go back. The arrangement returns after a restart.
- Sessions can be renamed, pinned, archived and deleted (to the Recycle Bin).
- Has a switch for [Code Mode](https://code.claude.com/docs/en/code-mode), an experimental feature of Claude Code. While it is on, the list shows only Code Mode sessions and new sessions start in Code Mode.
- Marks sessions and notifies you when they finish or need approval.
- Starts sessions with Remote Control. You can turn this off in Settings, for example if Claude Code says that it does not work together with Code Mode.
- Asks for approvals in one place: a button in the tab bar lists every session that waits for you, with the command, and lets you allow or deny it.
- A control tower shows all sessions as live cards, a mini mode keeps a small panel on top, and a day strip shows when each session worked or waited over the last 7 days.
- Continues a conversation in another account with one click when an account reaches its limit.
- Shows pictures and videos: point at a file name or at `[Image #1]` in the terminal for a preview, click it for the full size. Videos play there too.
- Finds text in the terminal, and finds sessions, commands, folders and words in conversations from one palette.
- Four themes: Night, Light, High contrast and Warm.
- Tells you about new versions, updates itself with one click and then shows what is new.
- English and Turkish.

| Shortcut | Action |
| --- | --- |
| Ctrl+T | New session |
| Ctrl+K | Sessions, commands and search |
| Ctrl+F | Find in the terminal |
| Ctrl+Shift+A | Approvals |
| Ctrl+Shift+Space | Control tower |
| Ctrl+Shift+U | Mini mode |
| Ctrl+Shift+D | Day strip |
| Ctrl+Tab | Next tab |
| Ctrl+\\ | Split, or fill the window |
| Ctrl+Shift+\\ | Show all tabs |
| Ctrl+Alt+Arrows | Go to the next pane |
| Ctrl+Shift+M | Code Mode on or off |
| Ctrl+Shift+W | Close tab |

## Install

1. Install [Claude Code](https://code.claude.com/docs).
2. Download the setup file from [Releases](../../releases/latest) and run it. It is not signed, so Windows may show a warning.

## Add an account

Choose **Add account** and give it a name. Claude Code opens in a tab and runs its own sign-in. Lora Harness never sees or stores your password. Removing an account only takes it off the list; its files stay.

On first launch, the app adds config folders that already have a login: the default one, those your shell shortcuts point to, and other `.claude*` folders in your home folder.

## Where the limits come from

- Open sessions: the `rate_limits` data Claude Code passes to its status line.
- Other accounts: Claude Code's own `/usage` command, about every five minutes. It uses no tokens. The app reads the result Claude Code saves in `.claude.json`.

Nothing is estimated. What Claude Code does not report is shown as "unknown".

## Your data

Everything stays on your computer. For search, the app keeps a text copy of your conversations in its own data folder. Hooks are passed to each session when it starts, so your Claude Code settings files are not changed.

To look for new versions, the app asks GitHub when it starts and every four hours. You can turn this off in Settings. An update is checked against the SHA-512 sum published with it, but it is not signed. Version 0.1.0 cannot update itself: install the next version by hand once.

## Build

```
npm install
npm run check
npm run e2e
npm run dist
```

`npm run release` checks and packages a pushed commit and uploads it as a draft release.

## Türkçe

Lora Harness, Windows'ta Claude Code kullanmak için bir masaüstü terminalidir: sağda gerçek Claude Code, solda bütün hesaplarındaki oturumlar. **Bağımsız bir projedir, Anthropic ile resmi bir bağı yoktur.**

**Kurulum:** Önce [Claude Code](https://code.claude.com/docs)'u kur. Sonra kurulum dosyasını [Releases](../../releases/latest) sayfasından indirip çalıştır. Dosya imzalı olmadığı için Windows uyarı gösterebilir.

**Hesap ekleme:** **Hesap ekle**'ye basıp bir ad ver. Claude Code bir sekmede açılır ve kendi giriş akışını çalıştırır. Uygulama şifreni görmez ve saklamaz. Hesabı kaldırmak dosyalarını silmez. İlk açılışta bilgisayardaki mevcut hesaplar kendiliğinden eklenir.

**Limitler nereden okunur:** Açık oturumlarda Claude Code'un durum satırına verdiği `rate_limits` bilgisinden, diğer hesaplarda yaklaşık beş dakikada bir çalışan ve token harcamayan `/usage` komutundan. Tahmin yapılmaz; okunamayan değer "bilinmiyor" görünür.

**Context window:** Açık her terminalin sekmesinde ve başlığında context doluluğu görünür. Değer Claude Code'dan gelir ve her yanıttan sonra güncellenir.

**Code mode:** Anahtar açıkken yalnızca code mode oturumları listelenir ve yeni oturumlar code mode ile açılır. Claude Code'un deneysel bir özelliğidir.

**Terminal düzeni:** İstediğin kadar terminali birlikte göster. Başlığından sürükleyip yerleştir, çizgilerden boyutlandır, çift tıklayıp tam alan yap.

**Resimler ve videolar:** Terminalde bir dosya adının ya da `[Image #1]` yazısının üzerine gelince önizleme açılır, tıklayınca büyük görünür.

**Güncelleme:** Uygulama açılınca ve dört saatte bir GitHub'a yeni sürüm sorar, Ayarlar'dan kapatabilirsin. Sen tıklamadan hiçbir şey kurulmaz. 0.1.0 kendini güncelleyemez, sonraki sürümü bir kez elle kur.

**Verilerin:** Her şey bilgisayarında kalır. Arama için konuşmaların metin kopyası uygulamanın kendi klasöründe tutulur. Dili Ayarlar'dan değiştirebilirsin.

## License

[MIT](LICENSE)
