# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

### [0.5.1](https://github.com/jackgraddon/tumult/compare/v0.5.0...v0.5.1) (2026-12-19)


### Features

* **mobile:** Android local notifications via @capacitor/local-notifications ([d48ef8c](https://github.com/jackgraddon/tumult/commit/d48ef8c77f8fefdb4d9f93573aeabae96f992ec4))
* **mobile:** consolidate IPA CI into mobile.yml ([723e8d7](https://github.com/jackgraddon/tumult/commit/723e8d7a5a3371952a0b3c3ab15d8bbc30871bbd))


### Bug Fixes

* **mobile:** downgrade @capacitor/local-notifications to ^7.0.7 ([883afb7](https://github.com/jackgraddon/tumult/commit/883afb7e2be952b7774fbeecfa4034500470e431))
* **mobile:** use refname format for branch lookup in IPA workflow ([83ef6a4](https://github.com/jackgraddon/tumult/commit/83ef6a4e3f691bb38970b1367cf2a03222e767dc))

### [0.4.16](https://github.com/jackgraddon/tumult/compare/v0.4.15...v0.4.16) (2026-12-18)


### Bug Fixes

* **ci:** fix mobile build workflow and lint failures ([3caa34a](https://github.com/jackgraddon/tumult/commit/3caa34a3945281884f8332bbd56f5acd4c1dff43))
* **ui:** use defined font-weight token in desktop settings ([be8ffbc](https://github.com/jackgraddon/tumult/commit/be8ffbcd8b2a6d9370b8cf48d97db8c61dceeca0))

### [0.4.15](https://github.com/jackgraddon/tumult/compare/v0.4.14...v0.4.15) (2026-12-18)


### Bug Fixes

* **mobile-ios:** complete OAuth in embedded Safari sheet ([c3ca336](https://github.com/jackgraddon/tumult/commit/c3ca33662b7ad01d25428e927d9f9081c278ffa2))

### [0.4.16](https://github.com/jackgraddon/tumult/compare/v0.4.15...v0.4.16) (2026-12-18)


### Bug Fixes

* **ci:** fix mobile build workflow and lint failures ([3caa34a](https://github.com/jackgraddon/tumult/commit/3caa34a3945281884f8332bbd56f5acd4c1dff43))
* **ui:** use defined font-weight token in desktop settings ([be8ffbc](https://github.com/jackgraddon/tumult/commit/be8ffbcd8b2a6d9370b8cf48d97db8c61dceeca0))

### [0.4.15](https://github.com/jackgraddon/tumult/compare/v0.4.14...v0.4.15) (2026-12-18)


### Features

* Incorporate recent updates across core, desktop, and UI packages ([f22b3c6](https://github.com/jackgraddon/tumult/commit/f22b3c6ad4c7f91836c0c34ad6ac3587d5dce536))
* Incorporate recent updates across core, desktop, and UI packages ([7d5c535](https://github.com/jackgraddon/tumult/commit/7d5c535a78b57cb7dc38f6a779221b279aec6129))
* **mobile:** add iOS app scaffolding (Capacitor) ([2cf5275](https://github.com/jackgraddon/tumult/commit/2cf5275d6bfe8676c99d4ee5270a4bf15afcc769))


### Bug Fixes

* **mobile-ios:** complete OAuth in embedded Safari sheet ([c3ca336](https://github.com/jackgraddon/tumult/commit/c3ca33662b7ad01d25428e927d9f9081c278ffa2))
* **mobile:** add safe-area insets to portalled settings and image viewer overlays ([9baf39a](https://github.com/jackgraddon/tumult/commit/9baf39a6d5806e0692e9a4694a79b12c6778037a))
* **mobile:** add viewport-fit and safe-area insets ([f34f8a4](https://github.com/jackgraddon/tumult/commit/f34f8a468d26fdc3e2755736b02ce3daa5639f0f))
* **mobile:** adopt iOS scene lifecycle to prevent launch crash ([936c841](https://github.com/jackgraddon/tumult/commit/936c841325159368368130cc46f8c6506566521a))
* **mobile:** handle Android back button in app and settings ([ebe9bc6](https://github.com/jackgraddon/tumult/commit/ebe9bc6fb45777c3b3dfe4f9f1e3661ba15c4167))
* **mobile:** HTTPS App Links OAuth and back-button-as-Escape ([c126cf3](https://github.com/jackgraddon/tumult/commit/c126cf34e02f9fa46225eef8c033e9d71c982db6))
* **mobile:** inset WebView below status bar and above nav bar ([1aaeed0](https://github.com/jackgraddon/tumult/commit/1aaeed058ede5d733bd415bb512b21258ad92bf0))
* resolve merge conflict markers from branch merge ([251b9cf](https://github.com/jackgraddon/tumult/commit/251b9cfc313e0302721fb27a05af96939d2456cf))
* **web:** serve .well-known/* via Vercel rewrites ([4a424ff](https://github.com/jackgraddon/tumult/commit/4a424ffc646ab95a379d9ee57a360ff620d82c9b))

### [0.4.14](https://github.com/jackgraddon/tumult/compare/v0.4.13...v0.4.14) (2026-12-04)


### Features

* **timeline:** link previews from the homeserver, behind a setting ([02512fe](https://github.com/jackgraddon/tumult/commit/02512fe0f88c6c3b5b50aa6ce348be57fdcfde22))
* **ui:** open timeline images in a viewer, with image items in the message menu ([9bd0bd6](https://github.com/jackgraddon/tumult/commit/9bd0bd69dae8ac5682ef707ea426b5c3b29442c3))
* **ui:** size verified badge to the presence dot; one-row quick reactions, configurable ([b214e9d](https://github.com/jackgraddon/tumult/commit/b214e9dd75e7f9fc3101aa7eceb2c01e190d4c18))


### Bug Fixes

* **emoji:** let Apple Color Emoji win on Safari; drop the SVG emoji build ([72a5ea0](https://github.com/jackgraddon/tumult/commit/72a5ea071e94de74ae887819f2247ac0c9297300))
* **ui:** align the composer with the user bar via a shared bottom-bar height token ([c33e33c](https://github.com/jackgraddon/tumult/commit/c33e33c0bebdca0621c4e10eae996fb1da73532a))

### [0.4.13](https://github.com/jackgraddon/tumult/compare/v0.4.12...v0.4.13) (2026-12-04)


### Features

* **presence:** prune polled presence for users who left, note while presence is unknown ([fd6fdea](https://github.com/jackgraddon/tumult/commit/fd6fdea7387ad18512dbf96c455fcf510636fe19))
* **presence:** sync Do Not Disturb across devices and advertise it to other users ([26f6667](https://github.com/jackgraddon/tumult/commit/26f66673e0b5923f8244794f949d0d46e00d67ca))
* **ui:** emoji picker in the status dialog ([f30b365](https://github.com/jackgraddon/tumult/commit/f30b36589ff888540221f4dc435842e45c932ddd))
* **voice:** say when a participant's media cannot be decrypted ([f48524c](https://github.com/jackgraddon/tumult/commit/f48524c83cac1dceb869afdb0c984f0d4fb8f220))


### Bug Fixes

* **desktop:** type the window bridge in the quit smoke case ([cb5dadc](https://github.com/jackgraddon/tumult/commit/cb5dadc371c400760d9f8595a62e05d599143f70))
* **emoji:** send stickers with their pack's image info, keep it on save ([51a5470](https://github.com/jackgraddon/tumult/commit/51a54701463db3b3b5bb111a565b65aa20a97c4a))
* **voice:** tie voice isolation to noise suppression ([9af627a](https://github.com/jackgraddon/tumult/commit/9af627a388617d38d8434bbd98428b600e56ddb3))

### [0.4.12](https://github.com/jackgraddon/tumult/compare/v0.4.11...v0.4.12) (2026-12-04)


### Features

* **presence:** auto-idle after 10 minutes of inactivity ([fd4fed4](https://github.com/jackgraddon/tumult/commit/fd4fed4233236769c20a3a0ed8cccdaf3992dd6f))
* **presence:** offline on desktop quit, Invisible label, Do Not Disturb ([8c91526](https://github.com/jackgraddon/tumult/commit/8c91526cabf9921a61ac1353c257055a4cdcfa8d))
* **status:** clear-after for the status message ([2fb1962](https://github.com/jackgraddon/tumult/commit/2fb1962daca7101201b00ad95c53224c066fe42b))


### Bug Fixes

* **activity:** hide a finished timed activity left by an older client ([b363f61](https://github.com/jackgraddon/tumult/commit/b363f6182cafc66593d73fe42ff8884317a67e94))
* **emoji:** bind the pack draft as a model; regenerate plugin types ([26aa9fd](https://github.com/jackgraddon/tumult/commit/26aa9fd7300898a5fb735bebee464d36335bcf0e))
* **ui:** give a never-seen deep-linked room a grace before resetting the selection ([77c7548](https://github.com/jackgraddon/tumult/commit/77c7548893e95ab092bfee13968d113abd7d687c))

### [0.4.11](https://github.com/jackgraddon/tumult/compare/v0.4.10...v0.4.11) (2026-12-04)


### Features

* **activity:** competing and streaming types, party size ([ca95b96](https://github.com/jackgraddon/tumult/commit/ca95b96e37eaa64f4619657d5a856cd19c09a9ef))
* **emoji:** custom emoji packs, personal packs, emote reactions and stickers ([bd30a79](https://github.com/jackgraddon/tumult/commit/bd30a79f5434340c3b380c616c899fe73f678e49))
* **emoji:** working picker, autocomplete and custom emotes ([8efc50c](https://github.com/jackgraddon/tumult/commit/8efc50c953a531c0f91fcde43af240ff14e7000d))
* **fonts:** self-host Noto Color Emoji as COLRv1 + OpenType-SVG slices ([c77a946](https://github.com/jackgraddon/tumult/commit/c77a946bedb4e6795e472dd7d9ca5028337bd51a))
* **ui:** beginning emoji picker, shortcuts, and renderers ([2a30dc2](https://github.com/jackgraddon/tumult/commit/2a30dc2f145e07ea68221cdf3c721786fd94a26c))


### Bug Fixes

* **activity:** native activity is ephemeral, cleared on quit and expires ([18ee536](https://github.com/jackgraddon/tumult/commit/18ee536025c26670387fcbdd43eca09554e3ec87))
* **presence:** stop clobbering other devices, bound and age the poller ([291f1c4](https://github.com/jackgraddon/tumult/commit/291f1c4a828c85b9481bd2f48242be50d5906687))

### [0.4.10](https://github.com/jackgraddon/tumult/compare/v0.4.9...v0.4.10) (2026-11-25)


### Features

* **activity:** sync own activity across devices ([a132b1c](https://github.com/jackgraddon/tumult/commit/a132b1cabedde8f0f7b3629c9b5b06b3a157a7ca))
* **ui:** recall the last room per tab ([460645d](https://github.com/jackgraddon/tumult/commit/460645d5c14b7b52bbfb5196445924f4f3069a9d))


### Bug Fixes

* **desktop:** open a room before the profile-card assertion ([acee663](https://github.com/jackgraddon/tumult/commit/acee6638240d19f23b69db6c8306057dc04bdade))
* **ui:** give rail tooltips a solid popover surface ([4fd2064](https://github.com/jackgraddon/tumult/commit/4fd2064edf8587a78af9d18938e8972776ab6b3d))
* **ui:** give settings a fixed sidebar and a centred page ([42ce2a3](https://github.com/jackgraddon/tumult/commit/42ce2a37ba6b163c7c26571a941bfd2561f492b3))
* **ui:** make plugin consent and controls honest ([6decf11](https://github.com/jackgraddon/tumult/commit/6decf118409e74beb619f761e70a9718d099e8e3))
* **ui:** split room toolbar controls into two groups ([c5d4dce](https://github.com/jackgraddon/tumult/commit/c5d4dce8ca9acc9e58b7926a1e36a5e1adc7dbeb))
* **ui:** stabilize virtualized timeline layout ([adbf671](https://github.com/jackgraddon/tumult/commit/adbf671f227cc7894f797b965c6197514c3e533c))
* **ui:** stop own sends from looking unread ([080a941](https://github.com/jackgraddon/tumult/commit/080a94159ecd86255a660e9e6a52d078ebe51ec7))

### [0.4.9](https://github.com/jackgraddon/tumult/compare/v0.4.8...v0.4.9) (2026-11-24)


### Bug Fixes

* **ui:** keep pane footer from shrinking under tall content ([0736e32](https://github.com/jackgraddon/tumult/commit/0736e326ab6d59aa857dc35167a2931eae86e4e8))
* **ui:** keep reaction popover anchored when pointer leaves row ([4cacaa5](https://github.com/jackgraddon/tumult/commit/4cacaa54a9193285fc68f29f7e9306a2b974b175))
* **web:** serve plugin-asset route in the dev server ([194bc30](https://github.com/jackgraddon/tumult/commit/194bc309d6424ff37e5b4c3843d8b3a1c3ad83ef))

### [0.4.8](https://github.com/jackgraddon/tumult/compare/v0.4.7...v0.4.8) (2026-11-23)


### Features

* **ui:** make rail clicks immediate with themed skeletons ([53b8f8c](https://github.com/jackgraddon/tumult/commit/53b8f8cb6f09514738e6c9447468ed7aa8a489a7))

### [0.4.7](https://github.com/jackgraddon/tumult/compare/v0.4.6...v0.4.7) (2026-11-23)


### Features

* **timeline:** fold metadata events onto their targets ([05c6920](https://github.com/jackgraddon/tumult/commit/05c6920ff190f0567015d4ca3d97c96325196cc7))
* **ui:** expose Material icon resolver to plugins ([afc0e65](https://github.com/jackgraddon/tumult/commit/afc0e654864845f687d30d326efa57e157537db6))
* **ui:** unify rail tiles with themeable radii ([179885f](https://github.com/jackgraddon/tumult/commit/179885fbcfc82cad427617958fdbe69cdfe04ddf))

### [0.4.6](https://github.com/jackgraddon/tumult/compare/v0.4.5...v0.4.6) (2026-11-23)


### Features

* **calls:** enable native MatrixRTC voice by default ([27c7623](https://github.com/jackgraddon/tumult/commit/27c7623b189282f39a5008a1c7e95a57c41d9ec5))


### Bug Fixes

* **desktop:** disambiguate the plugin Check button ([061ae8c](https://github.com/jackgraddon/tumult/commit/061ae8cbd1be8cefc47f75f24b2aec2058301d71))

### [0.4.5](https://github.com/jackgraddon/tumult/compare/v0.4.4...v0.4.5) (2026-11-22)


### Features

* **plugins:** check for updates and stop installing demo plugins ([23ae7a8](https://github.com/jackgraddon/tumult/commit/23ae7a831d8ce4d59138daec88bb28fd8e4d27e8))


### Bug Fixes

* **release:** create the draft after pushing the tag ([58a0d6a](https://github.com/jackgraddon/tumult/commit/58a0d6a4724b4bbcb4b07df2b79cbca21cfdcc46))

### [0.4.4](https://github.com/jackgraddon/tumult/compare/v0.4.3...v0.4.4) (2026-11-22)


### Features

* sort DMs by recency with selectable order ([473b315](https://github.com/jackgraddon/tumult/commit/473b315c15618664c0b07af2e248018a133ed1e7))


### Bug Fixes

* **chat:** mark rooms read on open and anchor the timeline ([53c4b6a](https://github.com/jackgraddon/tumult/commit/53c4b6a0252bf29d1952b8685206f70b1c531dde))

### [0.4.3](https://github.com/jackgraddon/tumult/compare/v0.4.2...v0.4.3) (2026-11-21)


### Bug Fixes

* **desktop:** self-host color emoji font ([87e223b](https://github.com/jackgraddon/tumult/commit/87e223b35848ceb75ffe9c11d9ebb0506d555455))

### [0.4.2](https://github.com/jackgraddon/tumult/compare/v0.4.1...v0.4.2) (2026-11-21)


### Features

* **activity:** add rich presence buttons ([3755770](https://github.com/jackgraddon/tumult/commit/37557706905f3ce605129603ccf7875029764141))
* **activity:** show rich RPC media and progress on profile cards ([ccfe114](https://github.com/jackgraddon/tumult/commit/ccfe114ad24c3b6f1e20bd0b4443b56614ab53b4))
* **desktop:** a loopback RPC a native app pushes activity through ([1e2b6ff](https://github.com/jackgraddon/tumult/commit/1e2b6ffb152e57ea661a7b7c4d56369e6fcaec65))
* **desktop:** add manual app updates ([e5012a7](https://github.com/jackgraddon/tumult/commit/e5012a79fc7c96c24ff35847eab78328fe780b8e))
* **desktop:** Electron shell for Linux and Windows ([414e5e2](https://github.com/jackgraddon/tumult/commit/414e5e263e27e03aac66a6894b4cd262540f299b))
* **desktop:** sink Discord IPC presence into the native activity feed ([ca4d359](https://github.com/jackgraddon/tumult/commit/ca4d35929b24f4c98a167cf23a08537dad95e0e4))
* **desktop:** the native activity RPC client and a reference producer ([ccf6b80](https://github.com/jackgraddon/tumult/commit/ccf6b80940d0fcf0ef0f7cc2475ae0406ef9df97))
* own activity in the shell with native precedence ([d74531f](https://github.com/jackgraddon/tumult/commit/d74531fd715e966c46511cf620957cb93622ac61))
* **plugins:** a native activity feed, the one native bridge the shell allows ([0ab0960](https://github.com/jackgraddon/tumult/commit/0ab096015e9f3ea52d7afa575cd58560d9bb36fd))
* **ui:** a click-to-open, read-only member profile card ([a55b340](https://github.com/jackgraddon/tumult/commit/a55b340eb65df1365675e1b798dbeda8cba8e390))
* **web:** desktop build flag and a reusable plugin-asset proxy ([53535dd](https://github.com/jackgraddon/tumult/commit/53535dd9f131ef58649a43ad4c8d623d8e90dd64))


### Bug Fixes

* **desktop:** build FUSE-free AppImages ([26c4c2f](https://github.com/jackgraddon/tumult/commit/26c4c2f213cc946a0f094e04d01812ef951d5dc6))
* **desktop:** keep simulated Unix IPC paths POSIX on Windows ([0d2264d](https://github.com/jackgraddon/tumult/commit/0d2264d9a1af718f8192003f513d45750534a9ab))
* **desktop:** permissions by security origin, sign-in window only from /login, no cookies on plugin downloads ([38e80ac](https://github.com/jackgraddon/tumult/commit/38e80ac824e81053692041acb0d7b786a3ff40db))
* **desktop:** stop a retrying producer from pinning the event loop on no-clear quit ([412ad45](https://github.com/jackgraddon/tumult/commit/412ad452c14fd1dafdb8721767afba4c51357d25))
* **lint:** use const for the never-reassigned native activity feed record ([6ed92e7](https://github.com/jackgraddon/tumult/commit/6ed92e7722a324fbcd9f975cfc692f5c23cfbfe7))
* **release:** cut a draft GitHub release and let desktop CI attach the packages ([ef858a9](https://github.com/jackgraddon/tumult/commit/ef858a93997ce3aba37ec91e08d429e61ee00f95))
* **ui:** render color emoji in reaction controls ([d38c1df](https://github.com/jackgraddon/tumult/commit/d38c1df555b99bea3ced9da7b3bb8ce8850db678))
* **voice:** stop advertising an SFU we are not on after a join race ([4308513](https://github.com/jackgraddon/tumult/commit/43085134e0bf1627ed6fd1633573fa6d32941570))

### [0.4.1](https://github.com/jackgraddon/tumult/compare/v0.4.0...v0.4.1) (2026-10-31)


### Features

* **composer:** convert staged HEIC photos to JPEG before sending ([8b2b2be](https://github.com/jackgraddon/tumult/commit/8b2b2be13d1fab9352935d9d3cc70564e7941b48))
* **composer:** refuse staged files over the homeserver's upload limit ([7d6c2f0](https://github.com/jackgraddon/tumult/commit/7d6c2f07c73eb992df2996d18661f3e3711d73b7))
* **composer:** stage attachments in a tray with alt text and MSC2530 captions ([1f3b610](https://github.com/jackgraddon/tumult/commit/1f3b610539b4ccc47bd7b9b33dd5a0e4e5c93ef2))


### Bug Fixes

* **composer:** a failed attachment says why, through the shared translator ([1fe540c](https://github.com/jackgraddon/tumult/commit/1fe540cf788118f1eca4c2cc2ea78d47dc6dacb6))
* **composer:** show the file chip when a staged preview cannot decode (HEIC) ([aba25d8](https://github.com/jackgraddon/tumult/commit/aba25d83610703496bbbec4a9255b88bda79eb09))
* **errors:** translate every failed request into a readable sentence ([071beaa](https://github.com/jackgraddon/tumult/commit/071beaa75303ebcb9faf549c28624541e4e5f60d))

## [0.4.0](https://github.com/jackgraddon/tumult/compare/v0.3.4...v0.4.0) (2026-10-31)


### Features

* **members:** a shield in place of the presence dot for verified users ([04b53fa](https://github.com/jackgraddon/tumult/commit/04b53fad0693915daea70845cebd52653a6f3570))
* **plugins:** run the sandbox lane in an opaque-origin frame ([7b97899](https://github.com/jackgraddon/tumult/commit/7b978998a5add7729c23bde4a58598126a3c24e6))


### Bug Fixes

* **call:** address a root-deployed call app by index.html ([ef47076](https://github.com/jackgraddon/tumult/commit/ef470769e9e9cba8e47aba2e10632b7f5863ee6f))
* **call:** answer the call app's transport query under rtc_transports ([a31c115](https://github.com/jackgraddon/tumult/commit/a31c115e2714d6efe5c8ac501cdc85236e120662))
* **call:** let the embedded call app finish its handshake ([2c6cf48](https://github.com/jackgraddon/tumult/commit/2c6cf48b16f303be86583feb947df62eb5c70f6b))
* **call:** push room-state updates to the call app ([813135d](https://github.com/jackgraddon/tumult/commit/813135d48e41aaa8c7076cc75a8c28e2d5c9c2a3))
* **call:** say "In call", keep the call app's error screen, ack its requests ([de3931a](https://github.com/jackgraddon/tumult/commit/de3931a8c9d7a0ff063bc03a5721201101418397))
* **connection:** notice an outage at once and reconnect as soon as it ends ([ee74bc2](https://github.com/jackgraddon/tumult/commit/ee74bc2fb695d50be46dc19a2d873741b0a53765))
* **plugins:** cap what one sandboxed plugin can hold open (F4) ([70d91e3](https://github.com/jackgraddon/tumult/commit/70d91e3fc096786b457e3cc6c640f3dc2defe7f2))
* **plugins:** close the CSS guard's escape and image-set gaps; no plugin CSS on security screens ([2381e3d](https://github.com/jackgraddon/tumult/commit/2381e3d2ec956fee60c268686a5b85c55bd5d6bd))
* **plugins:** never serve the app into the sandbox frame; say why frame-src 'self' is safe ([17ed72c](https://github.com/jackgraddon/tumult/commit/17ed72c9907e8ef8fe5e2de95aedbe42ba904e54))
* **plugins:** no shadowing built-ins, name a publisher change, say when a reload is needed ([9fae317](https://github.com/jackgraddon/tumult/commit/9fae317f8729e768245c493aa464a161d85e4be5))
* **plugins:** police the sandbox bridge; make sandboxed commands work at all ([3f3c992](https://github.com/jackgraddon/tumult/commit/3f3c99246c372945108ee150ed6196ccd2612b7d))
* **plugins:** withdraw the app origin's storage from the sandbox Worker ([c89e1e0](https://github.com/jackgraddon/tumult/commit/c89e1e07ad7117e98144c7020f78f0bb56ae2db9))
* **send:** "try again" never worked; find failed echoes where they live ([1ae70f4](https://github.com/jackgraddon/tumult/commit/1ae70f4eb8152951879738746a553e9140149556))
* **send:** deliver messages typed during an outage once the network is back ([1f76331](https://github.com/jackgraddon/tumult/commit/1f763313d570f23786aff55928852c7a17236c15))

### [0.3.4](https://github.com/jackgraddon/tumult/compare/v0.3.3...v0.3.4) (2026-10-31)


### Features

* **rooms:** admins can open an existing room's calls to members ([24bb720](https://github.com/jackgraddon/tumult/commit/24bb720007a262640fe509969d14c891baacf8b8))


### Bug Fixes

* **deps:** clear every pnpm audit advisory, dev dependencies included ([02ec229](https://github.com/jackgraddon/tumult/commit/02ec2293d9e217b23b774f1544aa07ccdc42f158))
* **deps:** scope the minimatch override to 10.x so pnpm release works ([a049f58](https://github.com/jackgraddon/tumult/commit/a049f586326d498feba73cf6aa982a26c2f907e8))
* **rooms:** let every member join calls in rooms Tumult creates ([1882f4c](https://github.com/jackgraddon/tumult/commit/1882f4c23cb66b29801cde9546432a376b7ace73))
* **sdk:** clear matrix-js-sdk's request-timeout timer; drop --test-force-exit ([f6ce5a6](https://github.com/jackgraddon/tumult/commit/f6ce5a65a1eabc57c01bfafec0f7ef2d3517bab2))
* **security:** no "backup is off" banner before encryption has answered ([fba6dbe](https://github.com/jackgraddon/tumult/commit/fba6dbefe8e02f88d814f90391353edf94a4d01d))
* **security:** production CSP, workspace lint, capped plugin-asset proxy ([d63674e](https://github.com/jackgraddon/tumult/commit/d63674e7283f664406c17846ef327478ec3f5d1e))
* **security:** recovery setup creates an identity and shows its key ([c16b185](https://github.com/jackgraddon/tumult/commit/c16b185380bffe1f306875e2668b538b973bec0e))
* **voice:** no ghost on the SFU after a refused join; say why in a sentence ([7346fa4](https://github.com/jackgraddon/tumult/commit/7346fa420600058ca770e20f58622a5c6ab8d7c6))

### [0.3.3](https://github.com/jackgraddon/tumult/compare/v0.3.2...v0.3.3) (2026-10-30)


### Features

* **voice:** fitted video stage, screen-share audio, mic processing settings ([e1ff575](https://github.com/jackgraddon/tumult/commit/e1ff5754a8d0b734140e6c6d4e69813150d53028))

### [0.3.2](https://github.com/jackgraddon/tumult/compare/v0.3.0...v0.3.2) (2026-10-29)


### Features

* **ui:** phone-width layouts, appearance preview, slimmer account menu ([e8d7a66](https://github.com/jackgraddon/tumult/commit/e8d7a663baf90e368a327d701ed8628561bb07aa))
* **voice:** native video and screen share, one Voice/Video call menu ([42b9b8f](https://github.com/jackgraddon/tumult/commit/42b9b8f2d1870d96a3a73206860ef0648129dfc0))


### Bug Fixes

* **presence:** one source for our own dot; announce presence under SSS ([511a287](https://github.com/jackgraddon/tumult/commit/511a28715508215198ca7a8407f60c6b9039f472))

## [0.3.0](https://github.com/jackgraddon/tumult/compare/v0.2.10...v0.3.0) (2026-10-28)


### Features

* **settings:** full-screen settings with grouped sidebar ([3bd5df6](https://github.com/jackgraddon/tumult/commit/3bd5df647d1650f8eee74c867b72c232b965209a))

### [0.2.10](https://github.com/jackgraddon/tumult/compare/v0.2.9...v0.2.10) (2026-10-28)


### Features

* **presence:** profile fields and plugin activity renderers ([e2fb405](https://github.com/jackgraddon/tumult/commit/e2fb405c86457341e9cb9f3d81d4c437c3065724))

### [0.2.9](https://github.com/jackgraddon/tumult/compare/v0.2.8...v0.2.9) (2026-10-28)


### Features

* **rail:** space mark-as-read, pinned band, pin and mute ([8d1ee4b](https://github.com/jackgraddon/tumult/commit/8d1ee4b9e891dd7ee7a32db9761c8bee2d6ee9e4))
* **roomlist:** context menu on space categories; test pinned band ([914f75c](https://github.com/jackgraddon/tumult/commit/914f75c9553cd5d3f9fd2e61d648bba481b473c3))


### Bug Fixes

* **voice:** tear down on session failure and re-dial a dropped SFU ([9091cbd](https://github.com/jackgraddon/tumult/commit/9091cbd35f0a38aacd35b8dc059e83bbe84b7428))

### [0.2.8](https://github.com/jackgraddon/tumult/compare/v0.2.7...v0.2.8) (2026-10-28)

### [0.2.7](https://github.com/jackgraddon/tumult/compare/v0.2.6...v0.2.7) (2026-10-28)


### Bug Fixes

* **voice:** join a call from a homeserver that only publishes a well-known focus ([c4c3733](https://github.com/jackgraddon/tumult/commit/c4c37338ec886ba61102b2bee0cd089e4bdb8e3c))

### [0.2.6](https://github.com/jackgraddon/tumult/compare/v0.2.5...v0.2.6) (2026-10-28)

### [0.2.5](https://github.com/jackgraddon/tumult/compare/v0.2.4...v0.2.5) (2026-10-28)


### Features

* **calls:** embed Element Call as a MatrixRTC widget ([281fda2](https://github.com/jackgraddon/tumult/commit/281fda27b503ac2872dc783685580585cf0ecf56))
* **ui:** call strip above a room's timeline while it has a voice call ([be13616](https://github.com/jackgraddon/tumult/commit/be136168f5cbe9e9064ca26ddd917108ab723ee9))
* **voice:** native audio voice over MatrixRTC + LiveKit ([33fc996](https://github.com/jackgraddon/tumult/commit/33fc996d82d246505edc4af6517f4b03be875a88))


### Bug Fixes

* **core:** answer supportsVoice/supportsCalls from config, not managers ([b548126](https://github.com/jackgraddon/tumult/commit/b5481264c4dd54c2a45da2660d0ba3e5e30d40d3))
* **ui:** load the resumed room's timeline once the client has started ([531bb13](https://github.com/jackgraddon/tumult/commit/531bb13d98202e7d71c7c11c26a7ff658cc635c1))

### [0.2.4](https://github.com/jackgraddon/tumult/compare/v0.2.3...v0.2.4) (2026-10-27)


### Bug Fixes

* **ui:** paint rail/members avatars before the client starts ([9b1a4ed](https://github.com/jackgraddon/tumult/commit/9b1a4edd0cdc14603096b127c81a7e9feb899253))

### [0.2.3](https://github.com/jackgraddon/tumult/compare/v0.2.2...v0.2.3) (2026-10-26)


### Bug Fixes

* **rooms:** hold the warm cache through the first partial sync ([29df9e0](https://github.com/jackgraddon/tumult/commit/29df9e0b2fb660316c5f1bc5ca948d27f8e86c93))
* **ui:** bound scroll viewports so rail/room/DM lists scroll ([7f6fc1b](https://github.com/jackgraddon/tumult/commit/7f6fc1b8b39636a2e0ebf0f9081eff3402dede04))
* **web:** default to classic /sync so warm refreshes resume incrementally ([b8c9e85](https://github.com/jackgraddon/tumult/commit/b8c9e859174b733e7fdab9bd11b2179cdcda2707))

### [0.2.2](https://github.com/jackgraddon/tumult/compare/v0.2.1...v0.2.2) (2026-10-25)


### Features

* **ui:** per-room composer drafts ([15ee38f](https://github.com/jackgraddon/tumult/commit/15ee38ff6c8570b9e7b66840dfab0eca9aabb15d))

### [0.2.1](https://github.com/jackgraddon/tumult/compare/v0.1.2...v0.2.1) (2026-10-24)


### Features

* **release:** accept an explicit version and skip the bump ([bd7416d](https://github.com/jackgraddon/tumult/commit/bd7416ddd5957d07a943e34bdca9d0086393b9f1))
* **ui:** replace emoji chrome with bundled Material icons ([ee7b2d4](https://github.com/jackgraddon/tumult/commit/ee7b2d47a747896039f07eb11d8fb2447cd17a3d))

## [0.2.0](https://github.com/jackgraddon/tumult/compare/v0.1.2...v0.2.0) (2026-10-22)

### [0.1.2](https://github.com/jackgraddon/tumult/compare/v0.1.1...v0.1.2) (2026-10-22)


### Features

* **plugins:** add the workspace-pane extension point ([d21df5f](https://github.com/jackgraddon/tumult/commit/d21df5f259fe82969790a8ab16168052b85c9d82))
* **plugins:** migrate plugin template to Vite with SFC support ([50f816d](https://github.com/jackgraddon/tumult/commit/50f816d887eedf93b3f81bc6b8c6d0d9e0b23189))
* **plugins:** proxy release-asset downloads through the app's own origin ([a78056c](https://github.com/jackgraddon/tumult/commit/a78056c026537cab834c4e698f924a8b9d637a37))
* **plugins:** third-party plugin installation, generation, and the sandbox lane ([0336f9a](https://github.com/jackgraddon/tumult/commit/0336f9ab670aef1495b5fd1a5b112e34e79be159))
* **rail:** grow the account panel into a cross-track user bar ([915615a](https://github.com/jackgraddon/tumult/commit/915615a05364a9dd811dd6459fffe877b777f149))


### Bug Fixes

* **ci:** supply the client URI for the build gate and document the deploy trap ([d065e70](https://github.com/jackgraddon/tumult/commit/d065e70f7c48323ad0f568dceb1a82b38f1bf5cb))
* **deploy:** build workspace deps before web in Vercel build, scope vercel.json to apps/web ([b00859e](https://github.com/jackgraddon/tumult/commit/b00859e577e2a6fe32ce7c23154cd14104d6cfc7))
* **deploy:** give the plugin-asset function a valid config ([283ad9d](https://github.com/jackgraddon/tumult/commit/283ad9dc673038ff9f5f94776a679808e818e866))
* **deploy:** make a missing VITE_CLIENT_URI a failed build, not a blank page ([f7295e5](https://github.com/jackgraddon/tumult/commit/f7295e5eef3b29c12d3abdfd2ed956d934f42e79))
* **deploy:** run vercel steps from the repo root, not apps/web ([f411e0e](https://github.com/jackgraddon/tumult/commit/f411e0e964d9f0276cc5482bdec733bac348d125))
* **plugins:** download GitHub release assets via API with correct CORS headers ([2653172](https://github.com/jackgraddon/tumult/commit/26531722e0e8e88ab27a269fd30758ce2e3bf2fe))
* **plugins:** stop classifying a mid-install plugin as built-in ([1640cb9](https://github.com/jackgraddon/tumult/commit/1640cb9cbf9e5706cd6e794d96dbb117ba9907eb))
* **theme:** use real token names in the plugin install components ([83fc378](https://github.com/jackgraddon/tumult/commit/83fc378effaee76a56f675420c0ae4d49214f1fe))

### 0.1.1 (2026-10-19)


### Features

* **web:** add fake-mode build switch + browser smoke test ([045cdb9](https://github.com/jackgraddon/tumult/commit/045cdb907a3ac2cb2d1fa79f76d4f2d54c106479))


### Bug Fixes

* **core:** keep matrix-js-sdk out of the fake build ([a7a9ba4](https://github.com/jackgraddon/tumult/commit/a7a9ba433277eed2e0ff9185d61eec3c6d8bf066))
