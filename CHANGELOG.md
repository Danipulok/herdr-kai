# Changelog

## [3.0.0](https://github.com/Danipulok/herdr-kai/compare/v2.0.0...v3.0.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* **folders:** move the folders file to `~/.config/herdr-kai/folders.json` and store every key in `snake_case` ([#58](https://github.com/Danipulok/herdr-kai/issues/58))
* **folders:** the folders file and `agents.json` are rewritten with the new keys, which an older version of herdr-kai does not read: it shows no spaces in their folders, no archive, and no title rule for the agent. Update herdr-kai on every machine at once. Any other program that reads these files must use the new keys.
* **folders:** the folders file moves from `~/.config/herdr-space-folders.json` to `~/.config/herdr-kai/folders.json` the first time the mods read it, so the herdr-space-folders mod no longer sees these folders. If the old path is a link, its content is copied and the link is left alone, so point the link at the new path. Update herdr-kai on every machine at once: an older version reads the old path, finds nothing there and shows no folders. Any other program that reads the folders file must read it at the new path.
* **layout:** ship the `herdr-kai` layout on mods of our own, with no herdr-t3 mods to install ([#54](https://github.com/Danipulok/herdr-kai/issues/54))
* **layout:** the layout is now `herdr-kai` and its keys sit in the `layout:herdr-kai` section, with `sidebar-head.sidebar`, `tab-bar.view` and `inbox.settle` in place of the `t3-chrome`, `t3-tabs` and `t3-inbox` commands. The first `just deploy` copies the keys you added to `layout:my-t3`, the sizes, theme and hidden parts set on it and the inbox state, then switches the app once; going back to `my-t3` stays. A hand edit of `layouts/my-t3.json` and keys outside `layout:my-t3` are not carried over. Tabs, pane headers and inbox cards now name an agent the way the agents list does.

### Features

* **agent-list:** group agents by folder ([#9](https://github.com/Danipulok/herdr-kai/issues/9)) ([21076ce](https://github.com/Danipulok/herdr-kai/commit/21076ce0763353934a165265113e0ed1cb07112b))
* **folders:** keep the folders file in `~/.config/herdr-kai/folders.json` ([9837b09](https://github.com/Danipulok/herdr-kai/commit/9837b09ef4274bb88696e8e98deb99bc9696c0a6))
* **folders:** move the folders file to `~/.config/herdr-kai/folders.json` and store every key in `snake_case` ([#58](https://github.com/Danipulok/herdr-kai/issues/58)) ([67ee208](https://github.com/Danipulok/herdr-kai/commit/67ee208276abaf16f22cdc42ab6780d4a0e77b7a))
* **folders:** path variables such as {PROJECTS_DIR} in start folders, rules and a space's folder ([96c694b](https://github.com/Danipulok/herdr-kai/commit/96c694bdc540258672682717baf9be8e3c191831)), closes [#26](https://github.com/Danipulok/herdr-kai/issues/26)
* **folders:** path variables such as {PROJECTS_DIR} in start folders, rules and a space's folder ([#27](https://github.com/Danipulok/herdr-kai/issues/27)) ([4d6beff](https://github.com/Danipulok/herdr-kai/commit/4d6beff4f0e501a9a763bb4fc00c7a240cae482e))
* **folders:** store every key of the folders and agents files in `snake_case` ([1dd0576](https://github.com/Danipulok/herdr-kai/commit/1dd05767306ee153fe5110ba7676a82ff0e98b1e))
* **inbox:** own the inbox, copied from herdr-t3 `t3-inbox`, typed and checked by `check-inbox.cjs` ([ddb82e0](https://github.com/Danipulok/herdr-kai/commit/ddb82e0a09db13ebaaf19e54a01a8bc239c6a155))
* **layout:** ship the `herdr-kai` layout on mods of our own, with no herdr-t3 mods to install ([#54](https://github.com/Danipulok/herdr-kai/issues/54)) ([5659d74](https://github.com/Danipulok/herdr-kai/commit/5659d7480b572fcd91382883194fe2018eaeb7ad))
* **layout:** ship the `herdr-kai` layout on our own mods, and move a `my-t3` install over in `just deploy` ([6fa7dc6](https://github.com/Danipulok/herdr-kai/commit/6fa7dc68aba48f4f3a2d3470aade93b77fb80ec6))
* **new-tab:** own the new tab menu, copied from herdr-t3 `t3-new-menu`, typed and checked by `check-mods.mjs` ([34f1ccb](https://github.com/Danipulok/herdr-kai/commit/34f1ccb036d9a37dcd3ae1a36f079acbdf91fdd0))
* **pane-head:** own the pane header, copied from herdr-t3 `t3-pane`, typed and checked by `check-mods.mjs` ([ca84b8c](https://github.com/Danipulok/herdr-kai/commit/ca84b8c1da728199b32235c2953a94e8e09e7be8))
* **sidebar-head:** own the bar above the sidebar, copied from herdr-t3 `t3-chrome` without its unused footer ([0d1104b](https://github.com/Danipulok/herdr-kai/commit/0d1104bc0d21c577112bcd232812f56d63bf77bf))
* **tab-bar:** own the bar above the work area, copied from herdr-t3 `t3-tabs` and typed ([ab6eb3a](https://github.com/Danipulok/herdr-kai/commit/ab6eb3a04a701efe04ddd07f8c36a2ad96375fb4))


### Bug Fixes

* **folders:** check only rules typed in Edit folder, so stored rules naming a `{name}` folder still save ([b60ec5d](https://github.com/Danipulok/herdr-kai/commit/b60ec5df7840fbbec945329a5b4da841a2561e17))
* **folders:** drop the trailing `/` of a path variable, so `{PROJECTS_DIR}/web` with `~/Projects/` still matches its rules ([0ff08e8](https://github.com/Danipulok/herdr-kai/commit/0ff08e8d87e4c7b66e7c2cfb6bc4c256690aff6c))
* **folders:** keep the `~` examples in Edit folder and name path variables in the help only on a machine that has some ([82afd02](https://github.com/Danipulok/herdr-kai/commit/82afd026f55b67eb665ab2ae2379e911729adb36))
* **folders:** list path variables only once `{` is typed, so Tab in an empty folder field moves on instead of filling `{HOME_DIR}` ([2b12875](https://github.com/Danipulok/herdr-kai/commit/2b12875a4be51afd456145e9eb7878fd53cb6b30))
* **folders:** name a new folder after the directory its start folder variable fills in, not after `{NAME}` ([c97e908](https://github.com/Danipulok/herdr-kai/commit/c97e9085b8edcab6707a6c4f4f14ceb51fd4e6ef))
* **folders:** name the machine whose folders file lacks a path variable, as the other folders file errors do ([3946291](https://github.com/Danipulok/herdr-kai/commit/3946291387aab22d64531c75ea37f070834a5840))
* **folders:** offer only `vars` keys that can be filled in, letters, digits and `_`, and say so in the README ([bd4f800](https://github.com/Danipulok/herdr-kai/commit/bd4f80093129fd5ea28dbbf5074e21741138bc7f))
* **folders:** refuse a folders file whose `vars` is not an object, as for its other keys ([5407a25](https://github.com/Danipulok/herdr-kai/commit/5407a25582d3b87a0ce9bb0d1fd1a9e5bed9966f))
* **folders:** save a folder whose own name holds `{name}`, blaming a variable only when the folder is not there ([2055c7a](https://github.com/Danipulok/herdr-kai/commit/2055c7a9287d64df342cb3f27de60cdc59e35688))
* **folders:** show a space's Folder from `~` in Edit space as it is stored, and say a variable is read once on Save ([8e3dcbc](https://github.com/Danipulok/herdr-kai/commit/8e3dcbc6b52b0c03f18951d5828303542a8659ed))
* **folders:** store path variables under `path_vars`, not `vars`, so they do not read as environment variables ([efad8a6](https://github.com/Danipulok/herdr-kai/commit/efad8a61e56dacde56936948a6b8c500090b7850))
* **folders:** store path variables under `path_vars`, not `vars`, so they do not read as environment variables ([#53](https://github.com/Danipulok/herdr-kai/issues/53)) ([88c7595](https://github.com/Danipulok/herdr-kai/commit/88c759517c884434b27073d0775c153095fd6b8e))

## [2.0.0](https://github.com/Danipulok/herdr-kai/compare/v1.5.0...v2.0.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **release:** the repository, the release URL and every folder the mods keep (`~/.config/herdr-kai`, the notification log under `~/.local/state/herdr-kai`, downloads under `~/.cache/herdr-kai`) take the name herdr-kai. The first start of 2.0.0 moves the old `herdr-mods` folders there, so nothing needs redoing, but a script or backup that reads the old paths must follow. The docs move to https://danipulok.github.io/herdr-kai/, and the old https://danipulok.github.io/herdr-mods/ stops answering, since GitHub does not redirect a Pages site after a rename.
* **folders:** an archived tab in the folders file no longer holds its `terminal`, so anything reading that key gets nothing.
* **keys:** the mods no longer ship the `ctrl-v` and `ctrl-shift-t` keys; add them to your own Herdr keys to keep them.
* **folders:** the folders mod no longer writes the `herdr.folder` label on a terminal, so a script reading it gets nothing.
* **agent-list:** a done agent you look at no longer stays in Done until you leave it; it leaves Done once seen, as Herdr `v0.1.21` marks it.

### Features

* **agents:** add a right-click menu on each agent, and ask before Delete and Back to stock ([a88c1f3](https://github.com/Danipulok/herdr-kai/commit/a88c1f358decf1db28f93b9cee9e9dbc77aed983))
* **agents:** find and restore the chat of a second account started through a shell function, with the agent's own `env` values such as `CLAUDE_CONFIG_DIR` ([2b1f585](https://github.com/Danipulok/herdr-kai/commit/2b1f5858b0fe562173a0064e04f44b7d328b2c10))
* **agents:** list agent commands in three groups with search, a tooltip, a link to the built-in list and Open the folder ([82dea78](https://github.com/Danipulok/herdr-kai/commit/82dea7811d8c051bb9419a19163b831595bd23bb))
* **folders:** add a `version` to every stored file and `MIGRATIONS` in `migrations.js`, moving the folders file's old `restore` into the `restore_chat` setting ([feadf91](https://github.com/Danipulok/herdr-kai/commit/feadf91b0fe10fdb097f9f8f28eab1c2b864ab29))
* **folders:** add icons to the folder menu, make Delete folder red and ask first unless the `folder_delete` setting says to delete at once ([192e230](https://github.com/Danipulok/herdr-kai/commit/192e230914e93bb6b80d434efa3e55b10c797878))
* **folders:** add Qwen Code, Droid, Devin, Kilo, Oh My Pi, Mastra Code, Letta and Aider to the stock agents ([1fd3887](https://github.com/Danipulok/herdr-kai/commit/1fd38871678032e788b59a6fb5300dce067c67a5))
* **folders:** add the `space_git` setting, showing after a space's name its repo, branch and counts, only the counts, or nothing ([d4e08ac](https://github.com/Danipulok/herdr-kai/commit/d4e08acd2ce800508eef83c300df25ebd1e03faf))
* **folders:** ask before deleting an archived space, as `folder_delete` says ([1a5cf59](https://github.com/Danipulok/herdr-kai/commit/1a5cf598bd9dff6abcf33ccac4700204e755e001))
* **folders:** edit an archived space, and keep its color, pin and restore mode through the archive ([32c95fc](https://github.com/Danipulok/herdr-kai/commit/32c95fc36d0584eeb67ac5f0f659069de3f78567))
* **folders:** let an agent entry be an alias of another through `type`, told apart by the program name ([7b40bb4](https://github.com/Danipulok/herdr-kai/commit/7b40bb4d1f2af35439947704c88daf94eb7d67a1))
* **folders:** pick a space's automatic color from its id, and keep an archived space's avatar grey until it is restored ([169eb70](https://github.com/Danipulok/herdr-kai/commit/169eb7041df9d35265dea717a68088882f3ef717))
* **folders:** pin a space to the folder its first agent started in, so a later `cd` or `/clear` never moves it ([349e84e](https://github.com/Danipulok/herdr-kai/commit/349e84ec163eb5c00d2952e31b3a2566248bf817))
* **folders:** read every agent from the stock and the user's `agents.json`, and bring back only a chat known for sure after a recovery ([b3b0ed0](https://github.com/Danipulok/herdr-kai/commit/b3b0ed00544b44994ca7776176b40c1e2b8f9816))
* **folders:** resume archived Claude Code and OpenCode chats from their terminal, without ccgram ([65ea62e](https://github.com/Danipulok/herdr-kai/commit/65ea62e02205e1bd79e139b6b56d9a11e18e241f))
* **folders:** show each space's agent state as a colored bar at its left, or a mark at its right, or nothing, as the `space_status` setting says ([4662716](https://github.com/Danipulok/herdr-kai/commit/4662716e5fff9b438aceda4064dfcd9facd06beb))
* **folders:** type a Claude Code or OpenCode chat back into its terminal after `herdr-core` recovers it ([575ca02](https://github.com/Danipulok/herdr-kai/commit/575ca02ec69676f8a14ff04b3e33ff518a2c07ed))
* **release:** rename the mods to herdr-kai, moving their folders from `herdr-mods` on the first start ([9024eaf](https://github.com/Danipulok/herdr-kai/commit/9024eafff47611206dbd2f8839431f95bd27819a))
* **settings:** add a Settings dialog under the gear with typed numbers, choice settings and an Agents tab, kept in `~/.config/herdr-kai/settings.json` ([5d406a8](https://github.com/Danipulok/herdr-kai/commit/5d406a8142e25fc147dfda9aec5db05d3da27cf1))
* **settings:** group the Settings tab into Agents, Spaces and Updates sections through a `section` on each spec ([da2782a](https://github.com/Danipulok/herdr-kai/commit/da2782a5f59c81a9bbdf024fe17e8f11ed451154))
* **settings:** open the Settings dialog from one Settings row at the bottom of the sidebar, with Herdr sections in its left column, and drop the gear beside Spaces ([5bbd6d3](https://github.com/Danipulok/herdr-kai/commit/5bbd6d3bfc9503cee20146c75abe126c06eac249))
* **settings:** save a typed number half a second after typing stops ([20e3ffd](https://github.com/Danipulok/herdr-kai/commit/20e3ffd07d451333fbe255f5ff14a32650a98367))
* **settings:** show a hand edit of `settings.json` or `agents.json` in Mod settings within a few seconds, and apply each agent save to `agents.json` as read just before the write ([81f43bb](https://github.com/Danipulok/herdr-kai/commit/81f43bb9c0b2ad55a51ec207648219137ef7bf44))
* **settings:** split the footer into Settings, opening Herdr's window, and Mod settings, opening the mods' dialog ([f639272](https://github.com/Danipulok/herdr-kai/commit/f6392728eb432100239bda51355f35ca741e2c2e))


### Bug Fixes

* **agent-list:** carry the fixes of Herdr `v0.1.21` and `t3-agents` `c329f3a`: sub-agent trees and counts, names, times and broken saved values ([b7373a5](https://github.com/Danipulok/herdr-kai/commit/b7373a523070c6aa79526f45eb53e5057a488999))
* **agent-list:** put a share of a theme color through `alpha`, so a `#rrggbbaa` theme's blocked tile stays a valid color, as `herdr-t3` `536ce19` does ([df3db7f](https://github.com/Danipulok/herdr-kai/commit/df3db7f76c5219f6694da574258b24c750006555))
* **agent-list:** read the background footer of Claude Code agents only, so an idle OpenCode never lands under Background ([87abacc](https://github.com/Danipulok/herdr-kai/commit/87abacc5852ec9218435dc1cc5abcd1c01931d94))
* **agent-list:** ring the finish of an agent other than Claude Code without reading its footer, so a `3 files changed` line never drops it ([cc5fdd1](https://github.com/Danipulok/herdr-kai/commit/cc5fdd1428408a7f698d05894ded32d0f5551855))
* **folders:** apply each save to the folders file as read just before the write, show the file whenever no save runs, and write it through `writeTextFile` on this computer, with a toast when a write fails ([e96aa6c](https://github.com/Danipulok/herdr-kai/commit/e96aa6c38a0897614bcb785c000208d1258f141f))
* **folders:** carry the fixes of Herdr `v0.1.21`, `d0d3202`, `37f6c0e` and `7dd8cc2` and `herdr-t3` `f23efd3`: git look-ups, long names, emoji avatars and broken saved values ([8fb07fa](https://github.com/Danipulok/herdr-kai/commit/8fb07fac6b5f9a0b9bbce84d1e53ffc9c407e919))
* **folders:** find each tab's Claude Code and OpenCode chat from the agent's own state, so archive and restore need no hook or Ovis ([ce4548f](https://github.com/Danipulok/herdr-kai/commit/ce4548f3e879e314c9c9b89c9fd50556fd590665))
* **folders:** never write over a folders file that does not parse, say why in a toast, and pin no space before its machine's file is read ([795b2ee](https://github.com/Danipulok/herdr-kai/commit/795b2eebdb5c8ac3fd32cb032194f82fe11b1eaf))
* **folders:** redraw the spaces within 3 seconds of a changed setting instead of at their next change ([612595d](https://github.com/Danipulok/herdr-kai/commit/612595d4ab7886b9a88499530c6fa1feab0bd597))
* **folders:** refuse a folders file whose lists or objects have the wrong shape with a toast naming the key, and report every failed save ([4970d11](https://github.com/Danipulok/herdr-kai/commit/4970d1103ccd16cb47823c98067c3c943e10dd65))
* **folders:** show a folder under the home as `~/...` in Edit space, as Edit folder does, and retake both dialog screenshots ([4dd40fd](https://github.com/Danipulok/herdr-kai/commit/4dd40fdcc1f72b510ef1b5b9258287128012ebb3))
* **handoff:** keep the newest 2000 lines of `notifications.jsonl` instead of letting it grow forever ([5409a34](https://github.com/Danipulok/herdr-kai/commit/5409a345b9cefd65219620760a9c8a0e808ef95f))
* **lint:** fail `just lint` and `just deploy` when any mod fails to load, not only the last one ([b6663f1](https://github.com/Danipulok/herdr-kai/commit/b6663f19cc34d4d869f44b08d6926a7f3faa0d9b))
* **settings:** highlight only the selected mods section, not the Herdr item sharing its name ([4390b8f](https://github.com/Danipulok/herdr-kai/commit/4390b8fc5668f5cab26e3b7f21e422c028b0ee8b))
* **settings:** say why `settings.json` or `agents.json` could not be written, instead of always asking to check the JSON ([0d32ef1](https://github.com/Danipulok/herdr-kai/commit/0d32ef1524e2fc7c122b93cb7bdc2197e3d9b7e8))
* **spaces:** show a space as working while one of its agents runs a shell, monitor or workflow after its turn, as the agent list does ([8a000b8](https://github.com/Danipulok/herdr-kai/commit/8a000b81c9e29da72ff8a6b272f2b76107384e00))
* **ui:** title a new folder "New folder", keep the remote machine buttons off "This computer", open the archive menu only on a folder and drop three stock texts ([0134c01](https://github.com/Danipulok/herdr-kai/commit/0134c01bd11a3749a9bbaf6ac43fc60b42a9d975))


### Code Refactoring

* **folders:** stop storing each archived tab's `terminal`, which no restore reads ([d71f5ec](https://github.com/Danipulok/herdr-kai/commit/d71f5ec2222539df3c6f1901ca406ab876b094d9))
* **folders:** stop writing the `herdr.folder` label, which no tool the mods name reads ([2b4d35b](https://github.com/Danipulok/herdr-kai/commit/2b4d35be6265bc2ca410848bd2f39305bd11c7d8))
* **keys:** stop shipping `ctrl-v` and `ctrl-shift-t`, personal keys no mod needs, so an update no longer puts them back over the user's own ([fe91021](https://github.com/Danipulok/herdr-kai/commit/fe910213d3e4cce03d14980baf89d05e9ad69a6a))

## [1.5.0](https://github.com/Danipulok/herdr-mods/compare/v1.4.0...v1.5.0) (2026-11-23)


### Features

* **agent-list:** log whether each held finish alert rang, and why not ([13b830c](https://github.com/Danipulok/herdr-mods/commit/13b830cd28d3cfb2265715fcf83e6f0ee168eabc))
* **folders:** check for a newer release every 6 hours and install it from the toast, with an agent prompt as the fallback ([c8dc7f8](https://github.com/Danipulok/herdr-mods/commit/c8dc7f868daaaddc9dae199bcd739fb7d6866818))
* **folders:** choose per folder and for all whether restore resumes the chat or starts a new one ([4230850](https://github.com/Danipulok/herdr-mods/commit/4230850f397a30473084bf23e5b7282875b24c23))
* **folders:** edit the color in Edit space and Edit folder with presets, a hex field and HSL sliders ([c5df208](https://github.com/Danipulok/herdr-mods/commit/c5df2080985c74ed54050f0ee3f1b5747648424b))
* **folders:** move `folders.new` to `alt-shift-s` ([fe7d7d0](https://github.com/Danipulok/herdr-mods/commit/fe7d7d067bc9933a437811475571b211b7c9f0a6))
* **folders:** set the restore mode per space and for every folder in Edit space and Edit folder ([dddaac0](https://github.com/Danipulok/herdr-mods/commit/dddaac013fe1fc33c4d6b32c7005ec57557a1f9f))
* **mods:** log every render error a mod flashes as a banner ([d32f555](https://github.com/Danipulok/herdr-mods/commit/d32f555cf3e418b50e2c26efb810f811fc6c281a))
* **toast-filter:** append every notification to a local log file ([779023c](https://github.com/Danipulok/herdr-mods/commit/779023c3ffb0a67d638c58dec61efec6620e6f01))


### Bug Fixes

* **folders:** center the automatic color swatch mark with an icon instead of a letter ([61c6a21](https://github.com/Danipulok/herdr-mods/commit/61c6a21bba3e176d901edd11d85c270bda4402dd))
* **folders:** keep an archived space until its restored space shows up ([a2b09ca](https://github.com/Danipulok/herdr-mods/commit/a2b09ca12bd1b63cf450dc5e28301743a6328da2))
* **folders:** keep every key of the folders file, so a reread no longer drops pinned folders ([dced439](https://github.com/Danipulok/herdr-mods/commit/dced439770de91fda77bbc917f6d27a0a6123b83))
* **folders:** open a new space in its folder and restored tabs in the restored space ([1d5b07b](https://github.com/Danipulok/herdr-mods/commit/1d5b07b514ffcd241f1381db64604cf7df5f6146))
* **folders:** read each host value once per render and label folders on a timer, so a render stays under the 50 ms budget ([c8eaa3d](https://github.com/Danipulok/herdr-mods/commit/c8eaa3d37a1a34adfdbf6326855b011c1e539e86))
* **toast-filter:** pin the body line height so its second line is not clipped ([c8c8522](https://github.com/Danipulok/herdr-mods/commit/c8c8522a5620a7d3320c0b3f94a46738fec1c332))
* **toast-filter:** wrap the body onto two lines and show all of it on hover ([2e4478f](https://github.com/Danipulok/herdr-mods/commit/2e4478fb69521dadb4d2c0a13cd126b28d0d9b3f))

## [1.4.0](https://github.com/Danipulok/herdr-mods/compare/v1.3.0...v1.4.0) (2026-11-18)


### Features

* **folders:** make a space in the front space's folder on `ctrl-shift-s` ([8746c7d](https://github.com/Danipulok/herdr-mods/commit/8746c7d8bbb68b387893f28d64ba634afd4586d8))

## [1.3.0](https://github.com/Danipulok/herdr-mods/compare/v1.2.1...v1.3.0) (2026-11-17)


### Features

* **agent-list:** ring a finished agent only once it stayed done for 3 s with nothing running behind it ([7112eb9](https://github.com/Danipulok/herdr-mods/commit/7112eb92d630cffacc9321e78d09397bfed95ec9))

## [1.2.1](https://github.com/Danipulok/herdr-mods/compare/v1.2.0...v1.2.1) (2026-11-11)


### Bug Fixes

* **folders:** fold the archive a space is archived into, as restoring does ([cf6c30b](https://github.com/Danipulok/herdr-mods/commit/cf6c30b550bd2ca7732458731f51e79661ffbe64))
* **folders:** make a space from a folder menu's `New space here` through the sidebar ([53ed38e](https://github.com/Danipulok/herdr-mods/commit/53ed38e3eff5052bfc8c678bff9c681a873b0444))

## [1.2.0](https://github.com/Danipulok/herdr-mods/compare/v1.1.0...v1.2.0) (2026-11-10)


### Features

* **agent-list:** put done agents with a running shell, monitor or workflow straight into `Background` ([581bf70](https://github.com/Danipulok/herdr-mods/commit/581bf70f729199f31a1bef5faa6d0ed23a13778c))

## [1.1.0](https://github.com/Danipulok/herdr-mods/compare/v1.0.0...v1.1.0) (2026-11-10)


### Features

* **agent-list:** put idle agents with a running shell, monitor or workflow in a `Background` section above `Idle` ([0a5f1e4](https://github.com/Danipulok/herdr-mods/commit/0a5f1e42c2bb72b542dcaa2905c5e2263841be15))

## 1.0.0 (2026-11-10)


### Features

* **agent-list:** show each running Claude Code workflow and its steps done beside the agent ([fa183bf](https://github.com/Danipulok/herdr-mods/commit/fa183bffb9016b413449aa81ac3ed347004b7d6e))
* **agent-list:** show the shells and monitors an idle Claude Code agent still runs ([7196a9a](https://github.com/Danipulok/herdr-mods/commit/7196a9a18f311f9506c4f18dd1454e88c2c69d70))
* **folders:** add the folders mod, a copy of `space-folders` `d630695` with its overlays renamed ([f9f9868](https://github.com/Danipulok/herdr-mods/commit/f9f9868c020e9949988a26d7d643483176fc4433))
* **folders:** archive a space into its folder and restore it with its Claude session resumed ([feefb48](https://github.com/Danipulok/herdr-mods/commit/feefb48c58d1e6e0c843d6decc606af49ede768b))
* **folders:** bring the `herdr-t3` spaces look and worktree folding into the folders mod ([2bada62](https://github.com/Danipulok/herdr-mods/commit/2bada625ded3dfb8e5337bac2dbab3eca33082db))
* **folders:** colour the archived space Delete item red ([6facbdb](https://github.com/Danipulok/herdr-mods/commit/6facbdb11031614f38317006804f3543dc1ffc65))
* **folders:** edit a space's name and folder in one dialog, in place of the picker-only menu item ([9752c01](https://github.com/Danipulok/herdr-mods/commit/9752c01180c13d838f6af1f5b8878e88d863c065))
* **folders:** fill the space folder from its last Claude Code session ([7a6acdb](https://github.com/Danipulok/herdr-mods/commit/7a6acdb36ca24b62518edffa0084178129e3206f))
* **folders:** give the archived space menu items their icons ([46b54cd](https://github.com/Danipulok/herdr-mods/commit/46b54cdd5fccb2958edd63ef2bf41ddc197f7d0c))
* **folders:** label agent terminals with their space's folder for the Telegram topic name ([6addf48](https://github.com/Danipulok/herdr-mods/commit/6addf486f16bd2caf2e52cf8613dd28c3f10cc51))
* **folders:** open a space menu of its own on right-click with colour, git pull, archive and a red close ([22a6509](https://github.com/Danipulok/herdr-mods/commit/22a6509ab89f71c0142be2dc247d8764feb5f129))
* **folders:** pick a space colour from its badge, kept in the folders file ([fab51e6](https://github.com/Danipulok/herdr-mods/commit/fab51e64ac2c890dd208a4b9f33f8535786f2388))
* **folders:** pin a space's folder from its menu, and keep a subfolder when the live folder drops back ([61d5d5c](https://github.com/Danipulok/herdr-mods/commit/61d5d5c9a4fff6a1295772b486e411b9718d9507))
* **folders:** record each archived tab's terminal so ccgram can keep its topic ([6d95261](https://github.com/Danipulok/herdr-mods/commit/6d95261a9d60e3e533487d21bd43ce9e1f748877))
* **folders:** refuse a start folder that is not there, and walk hints and fields with the keyboard ([6252526](https://github.com/Danipulok/herdr-mods/commit/6252526701a33193414b448c07302d84ea87ea72))
* **folders:** restore an archived space from its hover button and delete it only from the right-click menu ([77c6b68](https://github.com/Danipulok/herdr-mods/commit/77c6b686b3f68ee61b108d6cac4e7d534ebd84f7))
* **folders:** suggest folders and paths while typing the collect rules ([0610dcf](https://github.com/Danipulok/herdr-mods/commit/0610dcf75d18942b6d6ea236c00d5e936d58ce8d))
* **keys:** archive the space in front with `cmd-shift-w` ([3641975](https://github.com/Danipulok/herdr-mods/commit/3641975986393c4633ce49f3f36e4b69456ebaf2))
* **keys:** archive the space in front with `ctrl-shift-w` too, in place of closing the tab ([0f21878](https://github.com/Danipulok/herdr-mods/commit/0f218787b467fcb06307ef82fb7a8ca00b832420))
* **keys:** open a new tab with `ctrl-shift-t`, as in Ghostty ([13bba1f](https://github.com/Danipulok/herdr-mods/commit/13bba1f20a2fe5b40e2d7fbf24e6f92ede895558))
* **keys:** paste clipboard text with `ctrl-v`, leaving an image to the program as before ([d90336f](https://github.com/Danipulok/herdr-mods/commit/d90336f75cbe52f17742e66d460455aef8b64d54))
* **layouts:** add the `my-t3` layout, its keys and a deploy recipe ([6de608f](https://github.com/Danipulok/herdr-mods/commit/6de608faf98c21a173a49cd31f2560e375e5d289))


### Bug Fixes

* **folders:** apply a save once, so folding a folder and every other change stick again ([47a3a69](https://github.com/Danipulok/herdr-mods/commit/47a3a69c23f98390428a140407582117b865f30c))
* **folders:** archive and restore from the right-click menus, and fold the archive a space is restored from ([42e7b0c](https://github.com/Danipulok/herdr-mods/commit/42e7b0c0933706a4486fb8878f74f5ac17cef064))
* **folders:** centre the letter on a space avatar ([134f4f7](https://github.com/Danipulok/herdr-mods/commit/134f4f733e534ad619bcd9ae6dd2d2d9a31e6b74))
* **folders:** drop the hover buttons on right-click, and draw the space color swatches round like the folder ones ([56c0f8f](https://github.com/Danipulok/herdr-mods/commit/56c0f8fc6bf75bff6def2e11b4591beb49576ce5))
* **folders:** write a save onto the newer of the file and the copy in memory, and read the file as soon as it changes ([d094434](https://github.com/Danipulok/herdr-mods/commit/d0944344c4cf5978d4253b2ad0319e6072665eec))
