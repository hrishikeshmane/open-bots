# On Windows, through WSL 2

OpenBots runs on Windows inside WSL 2, Windows' built-in Linux. There it is the Linux version with the same sandbox around every Bot, and you use it in your usual Windows browser.

## Install

1. Open **PowerShell as administrator**, run `wsl --install`, then restart Windows when it asks you to. This installs Ubuntu. If you already have WSL, check the VERSION column of `wsl -l -v` reads 2.
2. Open **Ubuntu** from the Start menu and pick a user name and password.
3. In that Ubuntu window, run `curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh`. OpenBots has no published release yet, and until the first one this stops with "there is no OpenBots release yet": run it from a clone inside Ubuntu instead ([From a checkout](install.md#from-a-checkout)).
4. OpenBots opens in your Windows browser, signed in. If it doesn't, open the link the installer prints.
5. Later, from any Ubuntu window: `openbots open`.

## What is different from Linux

- **It runs while WSL runs.** Windows stops WSL a while after you close the last Ubuntu window, and OpenBots stops with it. Keep an Ubuntu window open, even minimised, while your Bots work. Routines that were due while it was stopped show as missed, as on a laptop that was asleep.
- **Always on needs systemd.** Ubuntu from `wsl --install` has it on. If setup says "WSL has systemd off", add these two lines to `/etc/wsl.conf` (`sudo nano /etc/wsl.conf`), run `wsl --shutdown` in PowerShell, then open Ubuntu and run the installer again:

  ```ini
  [boot]
  systemd=true
  ```

  Until then, `openbots start` starts it by hand.
- **Your Windows browser reaches it at 127.0.0.1.** WSL forwards Windows' 127.0.0.1 to Ubuntu (its `localhostForwarding`, on by default). If the page won't load in Windows, check that `%UserProfile%\.wslconfig` doesn't set `localhostForwarding=false`, or set `networkingMode=mirrored` under `[wsl2]`, then run `wsl --shutdown`. OpenBots only ever listens on 127.0.0.1, so nothing on your network can reach it.
- **Keep OpenBots on the Linux side.** Its folder is `~/.openbots` inside Ubuntu. In Explorer it is at `\\wsl.localhost\Ubuntu\home\<you>\.openbots`. OpenBots won't put its state on a Windows drive (`/mnt/c`): files there are slow, and from WSL every file there looks open to everyone, so OpenBots can't keep your keys private. A file a Bot needs from Windows can go in through the chat's attach button.
- **The sandbox tools come with OpenBots.** A fresh Ubuntu has no `bubblewrap` or `socat`. Setup installs its own copies (`openbots tools install`). Don't install Ubuntu's `bubblewrap` package: it is too old, and with it there your Bots' commands are refused ([why](troubleshooting.md#the-sandbox-tool-claude-code-runs-has-a-known-flaw)).
- **A Bot's own browser** downloads the first time a Bot needs one, as on Linux (`openbots tools install` fetches it at once). A fresh Ubuntu lacks two of the libraries it needs, so run `sudo apt install libnss3 libasound2t64` once. `openbots tools install` tells you if any are missing, and so does the Computer tab when a Bot's browser can't start for want of one.
- **The clock after sleep.** If times look wrong after Windows wakes from sleep, run `wsl --shutdown` in PowerShell and open Ubuntu again.

## Not there yet

- WSL 1. OpenBots refuses to run there (`NEEDS_WSL_TWO`), because WSL 1 can't sandbox a Bot's commands. To move to WSL 2, run `wsl --set-version Ubuntu 2` in PowerShell.
- A Windows app, a tray icon, and a native install without WSL. The desktop app's Windows build is not made.
- Starting by itself when you sign in to Windows. That would take a shortcut in your Windows Startup folder running `wsl.exe -d Ubuntu --exec openbots run`. OpenBots doesn't write one yet.
- Apps on this computer (desktop control) for Windows programs: WSL can't see them.

## Where this was tried

On GitHub's Windows runner (Windows Server 2025, WSL 2 with Ubuntu 24.04, systemd on), on every change to this part of OpenBots (the `windows-wsl` workflow). Each run packs that change's release package, installs it with the one-line installer against a local copy of the release site, gets a reply from the test Bot inside WSL, then fetches the web app from the Windows side in PowerShell and opens it in Windows' own Edge. It installs no always-on service. Not yet tried by a person on Windows 10 or 11, or across a Windows restart or sleep.
