# Lora Harness

A desktop terminal for running Claude Code on Windows: the real Claude Code in the middle, all your sessions from all your accounts beside it, and the limits of every account below.

**Lora Harness is an independent project. It has no official connection to Anthropic.**

![Lora Harness with two sessions side by side. The accounts and sessions shown are made up.](docs/screenshot.png)

## What it does

- Keeps each account in its own Claude Code config folder, so you need no shell shortcuts.
- Shows the 5-hour and weekly limits of every account, and suggests another account when one is full.
- Shows how full the context window of each open terminal is, as Claude Code reports it after every answer. It turns yellow at 75% and red at 90%.
- Lists the sessions of all accounts by folder with their account, branch, last activity and status, and searches inside conversations. Click an account to see only its sessions.
- Watches sessions that run in another terminal: click one and choose “Watch here” to read the whole conversation live. No second copy is started and nothing is written to it.
- Shows as many terminals at once as you like. Drag a title to arrange them, drag the lines to resize them, double-click a title to fill the window and again to go back. The arrangement returns after a restart.
- Sessions can be renamed, pinned, archived and deleted (to the Recycle Bin).
- Has a switch for [Code Mode](https://code.claude.com/docs/en/code-mode), an experimental feature of Claude Code. While it is on, the list shows only Code Mode sessions and new sessions start in Code Mode.
- Marks sessions and notifies you when they finish or need approval.
- Starts sessions with Remote Control. You can turn this off in Settings, for example if Claude Code says that it does not work together with Code Mode.
- Asks for approvals in one place: a button in the tool rail lists every session that waits for you, with the command, and lets you allow or deny it.
- An orchestra: describe the work once, and one session splits it up, hands it to a team of other sessions, also in other accounts, and comes back with plans, choices with previews and results as cards. You read and write to every session of the team without its terminal, and you set how freely the lead may work. Requests to delete, push or install always come to you.
- A control tower shows all sessions as live cards, a mini mode keeps a small panel on top, and a day strip shows when each session worked or waited over the last 7 days.
- Continues a conversation in another account with one click when an account reaches its limit, or in the same account by itself as soon as the limit has reset.
- Shows what changed in the folder of a session since the last commit, line by line, and puts a file into the prompt with one click.
- Starts a session in a folder of its own (git worktree) when you want several to work on one project at the same time.
- Saves a conversation as Markdown, or copies it.
- Keeps your sessions running next to the clock when you close the window, if you like, and comes back with a shortcut from any program.
- Is yours to arrange: order or hide the parts of the sidebar and the tool rail, pick the accent color, font and spacing, change every shortcut, and take the settings to another computer.
- Shows pictures and videos: point at a file name or at `[Image #1]` in the terminal for a preview, click it for the full size. Videos play there too.
- Finds text in the terminal, and finds sessions, commands, folders and words in conversations from one palette.
- Four themes, and your own: a few sliders set the colors of the window and the terminal, text stays readable, and a theme can be passed on as a file.
- An activity map shows a year of your work day by day, with your busiest projects. It is counted on your computer.
- Moves: tabs and lists glide, a light circles the sessions that are working, and a light on dark legs follows the mouse over the home screen. Showy or Calm, as you like, and still when Windows has animations turned off.
- Tells you about new versions, updates itself with one click and then shows what is new.
- English and Turkish.

| Shortcut | Action |
| --- | --- |
| Ctrl+T | New session |
| Ctrl+K | Sessions, commands and search |
| Ctrl+F | Find in the terminal |
| Ctrl+Shift+O | Orchestra |
| Ctrl+Shift+A | Approvals |
| Ctrl+Shift+Space | Control tower |
| Ctrl+Shift+U | Mini mode |
| Ctrl+Shift+D | Day strip |
| Ctrl+Shift+Y | Activity map |
| Ctrl+Shift+G | Changes |
| Ctrl+Shift+B | Show or hide the sidebar |
| Ctrl+Tab | Next tab |
| Ctrl+\\ | Split, or fill the window |
| Ctrl+Shift+\\ | Show all tabs |
| Ctrl+Alt+Arrows | Go to the next pane |
| Ctrl+Shift+M | Code Mode on or off |
| Ctrl+Shift+E | Showy or calm motion |
| Ctrl+Shift+W | Close tab |
| Ctrl+Shift+T | Reopen closed tab |
| F1 | All shortcuts, and a place to change them |

## Install

1. Install [Claude Code](https://code.claude.com/docs). The list of changes and worktrees also need [Git](https://git-scm.com/download/win).
2. Download the setup file from [Releases](../../releases/latest) and run it. It is not signed, so Windows may show a warning.

## Add an account

Choose **Add account** and give it a name. Claude Code opens in a tab and runs its own sign-in. Lora Harness never sees or stores your password. Removing an account only takes it off the list; its files stay.

On first launch, the app adds config folders that already have a login: the default one, those your shell shortcuts point to, and other `.claude*` folders in your home folder.

## Where the limits come from

- Open sessions: the `rate_limits` data Claude Code passes to its status line.
- Other accounts: Claude Code's own `/usage` command, about every five minutes. It uses no tokens. The app reads the result Claude Code saves in `.claude.json`.

Nothing is estimated. What Claude Code does not report is shown as "unknown".

## Your data

Everything stays on your computer. For search, the app keeps a text copy of your conversations in its own data folder, and for the activity map the times of your messages. Hooks are passed to each session when it starts, so your Claude Code settings files are not changed.

Errors of the app itself go into a log file in its data folder. It is never sent anywhere. You can open it in Settings, Advanced.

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

**Başka penceredeki oturumlar:** Uygulama dışında çalışan bir oturuma tıklayıp "Buradan izle"yi seç; bütün sohbeti canlı okursun. İkinci bir kopya açılmaz, sohbete bir şey yazılmaz.

**Code mode:** Anahtar açıkken yalnızca code mode oturumları listelenir ve yeni oturumlar code mode ile açılır. Claude Code'un deneysel bir özelliğidir.

**Terminal düzeni:** İstediğin kadar terminali birlikte göster. Başlığından sürükleyip yerleştir, çizgilerden boyutlandır, çift tıklayıp tam alan yap.

**Düzenleme:** Ayarlar'ın Görünüm bölümünde kenar çubuğunun ve araç rayının parçalarını sırala ya da gizle, vurgu rengini, yazıyı ve sıklığı seç. Bütün kısayollar değiştirilebilir (F1).

**Orkestra:** İşi bir kez anlatırsın, bir oturum onu bölüp ekibindeki oturumlara dağıtır (Ctrl+Shift+O). Sana yalnızca plan, önizlemeli seçenek, karar ve sonuç kartlarıyla döner. Ekipteki her oturumun sohbetini terminale gitmeden okuyup yazabilirsin. Silme, push ve paket kurma istekleri her zaman sana sorulur. Her oturum kendi hesabının limitini harcar.

**Kendi teman:** Ayarlar'ın Görünüm bölümünde birkaç kaydırıcıyla pencerenin ve terminalin renklerini seç, temanı dosya olarak paylaş. Yazılar her seçimde okunur kalır.

**Hareket:** Çalışan oturumların çevresinde ışık döner, ana ekranda koyu bacaklı bir ışık fareyi izler. Gösterişli ve Sakin düzeyleri arasında Ayarlar'dan ya da Ctrl+Shift+E ile geç. Windows'ta animasyonlar kapalıysa hiçbir şey hareket etmez.

**Etkinlik haritası:** Son bir yılda hangi gün ne kadar yazdığını ve en yoğun projelerini gösterir (Ctrl+Shift+Y). Bilgisayarındaki sohbetlerden sayılır, hiçbir yere gönderilmez.

**Değişiklikler:** Oturumun klasöründe son commit'ten beri değişen dosyaları ve satırları gösterir (Ctrl+Shift+G). Git kurulu olmalı.

**Worktree:** Yeni oturumu kendine ait bir klasörde başlatır, böylece aynı projede çalışan oturumlar birbirinin dosyalarına dokunmaz.

**Limit açılınca devam:** Limiti dolan oturumda bunu seçersen uygulama, limit sıfırlanınca devam mesajını kendisi yazar. O zamana kadar açık kalmalıdır.

**Resimler ve videolar:** Terminalde bir dosya adının ya da `[Image #1]` yazısının üzerine gelince önizleme açılır, tıklayınca büyük görünür.

**Güncelleme:** Uygulama açılınca ve dört saatte bir GitHub'a yeni sürüm sorar, Ayarlar'dan kapatabilirsin. Sen tıklamadan hiçbir şey kurulmaz. 0.1.0 kendini güncelleyemez, sonraki sürümü bir kez elle kur.

**Verilerin:** Her şey bilgisayarında kalır. Arama için konuşmaların metin kopyası uygulamanın kendi klasöründe tutulur. Dili Ayarlar'dan değiştirebilirsin.

## License

[MIT](LICENSE)
