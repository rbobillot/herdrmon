# Pokémon Emerald Lore & Gameplay Mechanics

Canonical reference gathered from `pret/pokeemerald` (`3dfc6a03000c10c66923850a0e8b38539349a284`) to keep Herdrmon's RNG, overworld, encounters, animations, dialogue, and scenes faithful to Pokémon Emerald.

## 1. Gen 3 PRNG & Shininess (`src/random.c`, `include/random.h`, `include/pokemon.h`)

- **Linear Congruential Generator (LCG):**
  - `seed = (Math.imul(seed, 0x41C64E6D) + 0x6073) >>> 0` (`1103515245 * val + 24691 mod 2^32`).
  - Output per advance (`Random()`): `seed >>> 16` (upper 16 bits, `0..65535`).
  - **Initial boot seed:** `0x00000000` (`gRngValue = 0`). Unlike Ruby/Sapphire with a working RTC battery, Emerald **never** re-seeds from the RTC at boot, advancing at ~60 Hz (`~59.7275 Hz` GBA frame rate) plus event draws—enabling Emerald RNG manipulation ("RNG abuse").
  - Known early frames from seed `0x00000000`:
    - Frame 1: `seed = 0x00006073`, output = `0x0000` (0)
    - Frame 2: `seed = 0xE97E7B6A`, output = `0xE97E` (59774)
    - Frame 3: `seed = 0x52713895`, output = `0x5271` (21105)
    - Frame 4: `seed = 0x31B0DDE4`, output = `0x31B0` (12720)
- **Method 1 PID generation (`Random32()`):**
  - `lo = Random()` (first advance), `hi = Random()` (second advance), `PID = ((hi << 16) | lo) >>> 0`.
- **Trainer IDs & Shininess (`GET_SHINY_VALUE`):**
  - `TID` = 16-bit public Trainer ID (`00000`–`65535`, shown on Trainer Card as `IDNo.`).
  - `SID` = 16-bit Secret ID (`00000`–`65535`, hidden from the player).
  - `shinyValue = TID ^ SID ^ (PID >>> 16) ^ (PID & 0xFFFF)`.
  - Official Emerald shiny threshold: `shinyValue < 8` (`8 / 65536 = 1 / 8192`).

Herdrmon uses Method 1 PIDs and the same comparison, with the Emerald threshold available in
Tools. See [Model & Cast](model-and-cast.md) for the space IDs, timing, and default `1/128` threshold.

## 2. Overworld Dialogue & Choice Menus (`src/strings.c`, `graphics/text_window/`)

- Gen 3 uses full-width bottom message boxes (`textWindow` with Emerald window frames `1–20` or `message_box.png`), white fill (`#f8f8f8`) with dark grey text (`#484848`) and 1-pixel light shadow (`#d0d0c8`), and a blinking red/dark advance arrow (`▼`) when text spans multiple pages.
- NPCs in the overworld show small speech/emotion emotes (`!`, `?`, `♥`, or quiet `…`) rather than large floating boxes; interacting or facing an NPC opens the bottom dialogue box, optionally paired with a compact **right-aligned choice box** above the text box (mirroring Emerald's `YES / NO` box with a `▶` cursor).

## 3. Poké Balls & Send-Out / Recall (`src/data/graphics/pokeballs.h`, `src/battle_anim_throw.c`)

- Emerald defines 12 Poké Ball types (`graphics/balls/*.png` + `open.png`): `poke`, `great`, `safari`, `ultra`, `master`, `net`, `dive`, `nest`, `repeat`, `timer`, `luxury`, `premier`.
- At the pinned revision each ball type is a 16×48 indexed PNG: closed, half-open, and open 16×16 frames stacked vertically. `open.png` is a separate 16×16 flash (`gOpenPokeballGfx`); these PNGs have embedded palettes.
- **Send-out:** Ball lands/opens (`open.png` + `pokeball_glow` + flash/particles tinted by `gBallOpenFadeColors`), white flash/silhouette grows into the Pokémon's sprite.
- **Recall:** Red/pink recall beam/tint shrinks the Pokémon back into the ball, which closes and disappears.
- In the [original ball animation code](https://github.com/pret/pokeemerald/blob/3dfc6a03000c10c66923850a0e8b38539349a284/src/pokeball.c), `GetBattlerPokeballItemId` reads `MON_DATA_POKEBALL` from the party member: a Pokémon keeps its capture ball. Herdrmon's random ball **per appearance** is a layout rule, not an Emerald mechanic. Send-out and recall within that appearance must match.
- Herdrmon uses all non-Safari balls, with its own 16-bit weights (Poké Ball 50%, Master Ball 1/4096). Bar consumes one ball draw after each new Method 1 PID and before the wild-encounter batch. Legacy rolls derive a ball from a separate `ball:` hash namespace and do not spend a draw.

## 4. Evolution Sequence (`src/evolution_scene.c`)

- Intro box: `"What?\n<SPECIES> is evolving!"`
- Morph loop: sprite flashes to white silhouette, alternates between pre-evolution and post-evolution silhouettes at accelerating cadence alongside spiral/arc sparkles.
- Reveal: final white flash → new species appears, followed by `"Congratulations! Your <OLD> evolved into <NEW>!"` (and Emerald's Evolution fanfare / track `62` `"Evolution"` if music/SFX apply).
- Cancellation: holding `B` during morph stops evolution (`"Huh? <SPECIES> stopped evolving!"`) unless irreversible.
- Shininess and nicknames persist across evolution.

Herdrmon adapts this choreography to the partner's overworld tile: six spiraling lights, accelerating white silhouettes, a reveal burst, and phase-synced bottom dialogue. Unlike Emerald, **Stop (B)** keeps the current form for that terminal across later level gains until its partner settings change. See [Overworld evolutions](overworld-and-weather.md#overworld-evolutions) for the timing and preview.

## 5. Water Actors & Surf Encounters (`src/data/wild_encounters.json`, `src/data/object_events/`)

- **Water-only wild encounters (`water_mons`):**
  - The five ordered slots use `60/30/5/4/1`: Petalburg has five Marill entries; Route 117 has four Marill slots and a 1% Goldeen slot.
  - Dewford, Slateport, and Pacifidlog use Tentacool, Wingull, Wingull, Pelipper, Pelipper. The Sootopolis table is all Magikarp, but its crater has no passable Surf component with a dry approach in the baked field.
- **Water townsfolk:** `swimmer_m` and `swimmer_f` (`graphics/object_events/pics/people/swimmer_m.png`, `swimmer_f.png`).
- **Surfing (`surf_blob.png`):** The navy Wailmer blob has three source frames (`96×32`: down, up, left); the baker mirrors left for right without recoloring it. The rider's sit/mount frames come from the separate 6-frame Brendan/May `surfing.png`. Herdrmon gives Water-type partners a ripple without a mount.
- Herdrmon preserves the exact encounter levels and slot order in `waterWild`, but draws only species and shininess for its cosmetic battles. The scene-native Sootopolis rider uses the scripted `water` mask independent of regular shoreline encounters.

## 6. Weather Trio & Sootopolis (`src/data/object_events/object_event_pic_tables.h`)

- **Groudon (`Drought`):** Harsh sunlight; 4-frame `32×32` overworld sprite has 2 front frames (`0, 1`) and 2 side frames (`2, 3`, left-facing, mirrored for right-facing via `sPicTable_GroudonSide`).
- **Kyogre (`Rain`):** Heavy rain; 4-frame `32×32` overworld sprite has 2 front frames (`0, 1`) and 2 side frames (`2, 3`, left-facing, mirrored for right-facing via `sPicTable_KyogreSide`).
- **Rayquaza (`Air Lock`):** Clears Drought and Heavy Rain when descending from Sky Pillar / flying over Sootopolis; **shiny Rayquaza** uses its iconic black-and-gold palette (`shiny.pal`).

Herdrmon keeps the scripted Sootopolis intervention separate from its [random sky flyovers](overworld-and-weather.md#rayquaza-flyovers).
Weather icons use Groudon's and Kyogre's front frames; Legends uses the two side frames with
Groudon mirrored to face right and Kyogre facing left. With animations on, the duelists cycle
their poses and lunge in turn; reduced motion uses one static side frame and no lunge.
The flyover uses the locally baked battle pose instead of the coiled Sky Pillar overworld sprite.
Its shiny variant uses Emerald's palette and the same Method 1 PID and Trainer ID comparison as
other encounters.

## 7. Battle Frontier: Battle Arena

The [lobby rules board and attendant](https://github.com/pret/pokeemerald/blob/3dfc6a03000c10c66923850a0e8b38539349a284/data/maps/BattleFrontier_BattleArenaLobby/scripts.inc) describe the Set KO Tourney. Each trainer enters three Pokémon in a fixed order; only one per side fights at a time and neither can switch out voluntarily. If neither wins in three turns, the referee judges **Mind** (offensive intent), **Skill** (effective moves) and **Body** (HP retained).

Herdrmon borrows the room, opposing positions and referee to make a fleet's conversation legible. Several agents sharing the floor is a visualization, not an Emerald double-battle rule. Link dots indicate actual interaction partners; a layout side does not declare every member to be talking to every opponent.

## Related Pages

- [Wiki Index](index.md)
- [Model & Cast](model-and-cast.md)
- [Overworld & Weather](overworld-and-weather.md)
- [Art & Music Pipeline](art-and-music-pipeline.md)
