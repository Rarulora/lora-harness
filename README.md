# Lora Harness

A desktop terminal for running Claude Code on Windows: the real Claude Code on the right, all your sessions from all your accounts on the left.

**Lora Harness is an independent project. It has no official connection to Anthropic.**

![Lora Harness with two sessions side by side. The accounts and sessions shown are made up.](docs/screenshot.png)

## What it does

- Keeps each account in its own Claude Code config folder, so you need no shell shortcuts.
- Shows the 5-hour and weekly limits of every account, and suggests another account when one is full.
- Lists sessions by account and folder with their branch, last activity and status, and searches inside conversations.
- Resumes a session in a tab, or two side by side. Sessions can be renamed, pinned, archived and deleted (to the Recycle Bin).
- Marks sessions and notifies you when they finish or need approval.
- Starts sessions with Remote Control. You can turn this off in Settings.
- English and Turkish.

| Shortcut | Action |
| --- | --- |
| Ctrl+T | New session |
| Ctrl+K | Quick switch |
| Ctrl+Tab | Next tab |
| Ctrl+\\ | Split view |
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

## Build

```
npm install
npm run check
npm run e2e
npm run dist
```

## Türkçe

Lora Harness, Windows'ta Claude Code kullanmak için bir masaüstü terminalidir: sağda gerçek Claude Code, solda bütün hesaplarındaki oturumlar. **Bağımsız bir projedir, Anthropic ile resmi bir bağı yoktur.**

**Kurulum:** Önce [Claude Code](https://code.claude.com/docs)'u kur. Sonra kurulum dosyasını [Releases](../../releases/latest) sayfasından indirip çalıştır. Dosya imzalı olmadığı için Windows uyarı gösterebilir.

**Hesap ekleme:** **Hesap ekle**'ye basıp bir ad ver. Claude Code bir sekmede açılır ve kendi giriş akışını çalıştırır. Uygulama şifreni görmez ve saklamaz. Hesabı kaldırmak dosyalarını silmez. İlk açılışta bilgisayardaki mevcut hesaplar kendiliğinden eklenir.

**Limitler nereden okunur:** Açık oturumlarda Claude Code'un durum satırına verdiği `rate_limits` bilgisinden, diğer hesaplarda yaklaşık beş dakikada bir çalışan ve token harcamayan `/usage` komutundan. Tahmin yapılmaz; okunamayan değer "bilinmiyor" görünür.

**Verilerin:** Her şey bilgisayarında kalır. Arama için konuşmaların metin kopyası uygulamanın kendi klasöründe tutulur. Dili Ayarlar'dan değiştirebilirsin.

## License

[MIT](LICENSE)
