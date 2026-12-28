# Electron for macOS: downloads

Live visuals, a system-wide equalizer and stage lighting for whatever your Mac is playing.

This repository holds the app's downloads and updates. The source code is private.

## Install

1. Download the `.dmg` for your Mac from the [latest release](https://github.com/omkarxpatel/Electron/releases/latest): `arm64` for Apple Silicon, `x64` for Intel.
2. Open it and drag the app into your **Downloads** folder.
3. The app isn't signed with Apple yet, so macOS calls it "damaged". Clear that flag and move the app into place by running this in Terminal:

   ```sh
   xattr -cr ~/Downloads/Electron.app
   mv ~/Downloads/Electron.app /Applications/
   open /Applications/Electron.app
   ```

After that, updates install themselves.

## Problems

[Open an issue](https://github.com/omkarxpatel/Electron/issues) with your macOS version, your Mac's chip, and what you expected to happen.

Copyright © 2026 Omkar Patel. All rights reserved.
