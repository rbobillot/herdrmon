# Notices

Herdrmon source code is available under the MIT License in [`LICENSE`](LICENSE).

## Fonts

- Pixelify Sans is Copyright 2021 The Pixelify Sans Project Authors and is distributed under the SIL Open Font License 1.1; see `mods/herdrmon/fonts/OFL.txt`.
- Silkscreen is Copyright 2001 The Silkscreen Project Authors and is distributed under the SIL Open Font License 1.1; see `mods/herdrmon/fonts/OFL-Silkscreen.txt`.

## Adapted code and logos

- `mods/herdrmon/bag.js` adapts Herdr's Files and Changes mods, distributed under the Apache License 2.0; see `mods/herdrmon/LICENSE-herdr-mods.txt`. Herdrmon's changes are the Bag screens, item icons and fullscreen behavior.
- File-type logos in `mods/herdrmon/icons/brands/` come from Simple Icons v16.36.0 under CC0 1.0; the logos remain trademarks of their owners and only identify file types. The other icons in `mods/herdrmon/icons/` come from Lucide (ISC License).

## Pokémon fan-project content

Pokémon and related names, characters, artwork, and trademarks are owned by Nintendo, Creatures Inc., and GAME FREAK inc. Herdrmon is an unofficial, unaffiliated fan project. The MIT License covers this repository's original code only and grants no rights to third-party names or artwork.

The package does not track a reusable Pokémon runtime art pack, game audio, ROMs, or BIOS files. `tools/build-art.mjs` generates runtime art locally from the exact `pret/pokeemerald` source revision declared in `tools/editions/emerald.mjs`; generated `mods/herdrmon/art/` remains ignored. Users provide any soundtrack and ROM files themselves.

Promotional files such as `preview.png` and images under `docs/` depict the fan layout and locally generated game-derived art. They are not covered by the repository's MIT license. Gallery/store submission therefore still requires the maintainer to accept the applicable trademark, copyright, and fan-content risk.
