// Type-based attack animations for working agent Pokémon in the party panel.
// Pure declarative specs so both GPUI rendering and node --test can inspect them.

import { monTypes } from "./editions/pokedex.js";
import { hash } from "./shiny.js";

export const MOVES_BY_TYPE = {
  fire: [
    { name: "Ember", layers: [
      { x: [22, 48], y: [22, 10], w: 4, h: 4, r: 2, bg: "#f85838", o: [1, -0.2], p: 500, e: "linear" },
      { x: [24, 50], y: [24, 24], w: 4, h: 4, r: 2, bg: "#f8e050", o: [1, -0.2], p: 620, e: "linear" },
      { x: [20, 46], y: [26, 36], w: 3, h: 3, r: 1, bg: "#f8a030", o: [1, -0.2], p: 740, e: "linear" },
    ] },
    { name: "Fire Spin", layers: [
      { x: [6, 44], y: [10, 32], w: 4, h: 5, r: 2, bg: "#f85838", o: 0.9, p: 540 },
      { x: [44, 6], y: [12, 34], w: 4, h: 4, r: 2, bg: "#f8e050", o: 0.9, p: 640 },
      { x: [12, 38], y: [36, 8], w: 3, h: 4, r: 1, bg: "#f8a030", o: 0.85, p: 720 },
    ] },
    { name: "Flamethrower", layers: [
      { x: 24, y: 20, w: [4, 28], h: 6, r: 3, bg: "#f85838", o: [0.95, 0.3], p: 460, e: "ease-out" },
      { x: 24, y: 22, w: [2, 24], h: 2, r: 1, bg: "#f8e050", o: [1, 0.4], p: 460, e: "ease-out" },
      { x: [42, 50], y: [18, 26], w: 3, h: 3, bg: "#f8a030", o: [-1, 2], p: 320, e: "linear" },
    ] },
  ],
  water: [
    { name: "Bubble", layers: [
      { x: [24, 46], y: [30, 8], w: 5, h: 5, r: 3, bg: "#78d0f8", bd: "#d8f4ff", o: [1, -0.2], p: 580, e: "linear" },
      { x: [26, 48], y: [26, 18], w: 4, h: 4, r: 2, bg: "#78d0f8", bd: "#d8f4ff", o: [1, -0.2], p: 700, e: "linear" },
      { x: [22, 42], y: [34, 12], w: 5, h: 5, r: 3, bg: "#3898f8", bd: "#d8f4ff", o: [1, -0.2], p: 820, e: "linear" },
    ] },
    { name: "Water Gun", layers: [
      { x: 22, y: 21, w: [6, 30], h: 4, r: 2, bg: "#3898f8", o: [0.95, 0.35], p: 420, e: "ease-out" },
      { x: 24, y: 22, w: [4, 26], h: 2, r: 1, bg: "#d8f4ff", o: [1, 0.4], p: 420, e: "ease-out" },
      { x: [44, 51], y: [18, 12], w: 3, h: 3, r: 1, bg: "#78d0f8", o: [-1, 2], p: 420, e: "linear" },
    ] },
    { name: "Whirlpool", layers: [
      { x: 10, y: [38, 28], w: 8, h: 6, r: 2, bg: "#3898f8", o: [0.9, 0.25], p: 560 },
      { x: 22, y: [36, 24], w: 10, h: 8, r: 3, bg: "#78d0f8", o: [0.85, 0.25], p: 640 },
      { x: 36, y: [38, 28], w: 8, h: 6, r: 2, bg: "#3898f8", o: [0.9, 0.25], p: 520 },
    ] },
  ],
  grass: [
    { name: "Razor Leaf", layers: [
      { x: [18, 50], y: [10, 26], w: 6, h: 3, r: 1, bg: "#58d080", bd: "#a8f070", o: [1, -0.1], p: 480, e: "linear" },
      { x: [20, 48], y: [22, 14], w: 6, h: 3, r: 1, bg: "#a8f070", bd: "#38a850", o: [1, -0.1], p: 600, e: "linear" },
      { x: [16, 46], y: [30, 38], w: 5, h: 3, r: 1, bg: "#58d080", o: [1, -0.1], p: 700, e: "linear" },
    ] },
    { name: "Vine Whip", layers: [
      { x: 20, y: 17, w: [4, 30], h: 3, r: 1, bg: "#38a850", o: 0.95, p: 460, e: "ease-out" },
      { x: 20, y: 27, w: [4, 28], h: 3, r: 1, bg: "#58d080", o: 0.95, p: 560, e: "ease-out" },
    ] },
    { name: "Petal Dance", layers: [
      { x: [8, 20], y: [4, 38], w: 4, h: 4, r: 2, bg: "#a8f070", o: [1, 0.1], p: 760, e: "linear" },
      { x: [42, 28], y: [6, 40], w: 4, h: 4, r: 2, bg: "#58d080", o: [1, 0.1], p: 880, e: "linear" },
      { x: [26, 44], y: [2, 36], w: 3, h: 4, r: 1, bg: "#f8b8d8", o: [1, 0.1], p: 680, e: "linear" },
    ] },
  ],
  electric: [
    { name: "Thunder Shock", layers: [
      { x: 34, y: 8, w: 4, h: 10, bg: "#fff480", o: [-1, 2], p: 360, e: "linear" },
      { x: 38, y: 16, w: 6, h: 4, bg: "#f8d038", o: [-1, 2], p: 360, e: "linear" },
      { x: 36, y: 20, w: 4, h: 12, bg: "#fff480", o: [-1, 2], p: 360, e: "linear" },
    ] },
    { name: "Thunderbolt", layers: [
      { x: 35, y: [2, 16], w: 5, h: [8, 24], bg: "#fff480", bd: "#e8a010", o: [-0.5, 2], p: 400, e: "linear" },
      { x: 28, y: 36, w: 18, h: 3, r: 1, bg: "#f8d038", o: [-1, 2], p: 400, e: "linear" },
    ] },
    { name: "Spark", layers: [
      { x: 8, y: 8, w: 4, h: 4, bg: "#fff480", o: [-1, 2], p: 280, e: "linear" },
      { x: 44, y: 10, w: 4, h: 4, bg: "#f8d038", o: [2, -1], p: 320, e: "linear" },
      { x: 10, y: 36, w: 4, h: 4, bg: "#f8d038", o: [2, -1], p: 360, e: "linear" },
      { x: 44, y: 34, w: 4, h: 4, bg: "#fff480", o: [-1, 2], p: 300, e: "linear" },
    ] },
  ],
  ice: [
    { name: "Ice Beam", layers: [
      { x: 22, y: 21, w: [4, 30], h: 4, r: 2, bg: "#78e0f8", o: [0.95, 0.3], p: 480, e: "ease-out" },
      { x: 24, y: 22, w: [2, 26], h: 2, bg: "#e8fcff", o: 1, p: 480, e: "ease-out" },
      { x: [36, 48], y: 16, w: 4, h: 4, bg: "#c8f8ff", o: [-1, 2], p: 380, e: "linear" },
    ] },
    { name: "Powder Snow", layers: [
      { x: [48, 12], y: [4, 38], w: 3, h: 3, r: 1, bg: "#e8fcff", o: [1, 0.1], p: 760, e: "linear" },
      { x: [44, 16], y: [14, 42], w: 4, h: 4, r: 2, bg: "#78e0f8", o: [1, 0.1], p: 880, e: "linear" },
      { x: [38, 6], y: [2, 34], w: 3, h: 3, r: 1, bg: "#c8f8ff", o: [1, 0.1], p: 680, e: "linear" },
    ] },
    { name: "Icicle Spear", layers: [
      { x: [20, 48], y: 14, w: 8, h: 3, r: 1, bg: "#c8f8ff", o: [1, -0.1], p: 440, e: "linear" },
      { x: [22, 48], y: 24, w: 8, h: 3, r: 1, bg: "#78e0f8", o: [1, -0.1], p: 540, e: "linear" },
      { x: [18, 46], y: 34, w: 8, h: 3, r: 1, bg: "#e8fcff", o: [1, -0.1], p: 640, e: "linear" },
    ] },
  ],
  fighting: [
    { name: "Brick Break", layers: [
      { x: 38, y: [4, 32], w: 4, h: 12, r: 1, bg: "#f8f8f8", o: [1, 0.2], p: 400, e: "ease-in" },
      { x: 34, y: 28, w: 12, h: 10, r: 2, bg: "#e85838", o: [-1, 2], p: 400, e: "linear" },
    ] },
    { name: "Mach Punch", layers: [
      { x: [22, 48], y: 18, w: 6, h: 6, r: 3, bg: "#e85838", bd: "#f8f8f8", o: [1, -0.1], p: 340, e: "linear" },
      { x: [20, 46], y: 28, w: 5, h: 5, r: 2, bg: "#f89048", o: [1, -0.1], p: 420, e: "linear" },
    ] },
    { name: "Focus Energy", layers: [
      { x: 8, y: [38, 8], w: 3, h: 8, r: 1, bg: "#e85838", o: [0.9, -0.1], p: 620, e: "linear" },
      { x: 44, y: [38, 8], w: 3, h: 8, r: 1, bg: "#f89048", o: [0.9, -0.1], p: 540, e: "linear" },
      { x: 26, y: [36, 4], w: 3, h: 8, r: 1, bg: "#f8d038", o: [0.9, -0.1], p: 700, e: "linear" },
    ] },
  ],
  poison: [
    { name: "Sludge", layers: [
      { x: 32, y: [34, 8], w: 5, h: 5, r: 3, bg: "#b858d8", bd: "#e088f8", o: [1, -0.1], p: 620, e: "linear" },
      { x: 40, y: [36, 14], w: 4, h: 4, r: 2, bg: "#e088f8", o: [1, -0.1], p: 740, e: "linear" },
      { x: 24, y: [32, 10], w: 4, h: 4, r: 2, bg: "#7838a8", bd: "#e088f8", o: [1, -0.1], p: 560, e: "linear" },
    ] },
    { name: "Poison Sting", layers: [
      { x: [20, 48], y: 16, w: 7, h: 2, bg: "#e088f8", o: [1, -0.1], p: 400, e: "linear" },
      { x: [22, 48], y: 24, w: 7, h: 2, bg: "#b858d8", o: [1, -0.1], p: 480, e: "linear" },
      { x: [20, 46], y: 32, w: 7, h: 2, bg: "#e088f8", o: [1, -0.1], p: 560, e: "linear" },
    ] },
    { name: "Acid", layers: [
      { x: 30, y: [6, 40], w: 3, h: 5, r: 1, bg: "#b858d8", o: [0.95, 0], p: 580, e: "ease-in" },
      { x: 38, y: [10, 42], w: 3, h: 5, r: 1, bg: "#e088f8", o: [0.95, 0], p: 700, e: "ease-in" },
      { x: 44, y: [4, 38], w: 3, h: 5, r: 1, bg: "#b858d8", o: [0.95, 0], p: 640, e: "ease-in" },
    ] },
  ],
  ground: [
    { name: "Earthquake", layers: [
      { x: 8, y: [38, 28], w: 6, h: 5, r: 1, bg: "#d8a848", bd: "#b08030", o: [1, 0.2], p: 320 },
      { x: 24, y: [38, 26], w: 7, h: 6, r: 1, bg: "#b08030", bd: "#f0d078", o: [1, 0.2], p: 360 },
      { x: 40, y: [38, 28], w: 6, h: 5, r: 1, bg: "#d8a848", bd: "#b08030", o: [1, 0.2], p: 280 },
    ] },
    { name: "Sand Attack", layers: [
      { x: [18, 50], y: [34, 16], w: 3, h: 3, bg: "#f0d078", o: [1, -0.1], p: 460, e: "linear" },
      { x: [20, 48], y: [36, 24], w: 4, h: 3, bg: "#d8a848", o: [1, -0.1], p: 540, e: "linear" },
      { x: [16, 46], y: [32, 20], w: 3, h: 3, bg: "#b08030", o: [1, -0.1], p: 620, e: "linear" },
    ] },
    { name: "Mud Shot", layers: [
      { x: [20, 48], y: [28, 16], w: 5, h: 5, r: 2, bg: "#b08030", o: [1, -0.1], p: 480, e: "linear" },
      { x: [22, 46], y: [30, 26], w: 4, h: 4, r: 2, bg: "#d8a848", o: [1, -0.1], p: 580, e: "linear" },
    ] },
  ],
  flying: [
    { name: "Gust", layers: [
      { x: [6, 42], y: 12, w: 12, h: 2, r: 1, bg: "#e8f4ff", o: [0.9, 0.1], p: 460, e: "linear" },
      { x: [12, 44], y: 24, w: 14, h: 2, r: 1, bg: "#a8c8f8", o: [0.9, 0.1], p: 540, e: "linear" },
      { x: [8, 40], y: 34, w: 10, h: 2, r: 1, bg: "#e8f4ff", o: [0.9, 0.1], p: 420, e: "linear" },
    ] },
    { name: "Aerial Ace", layers: [
      { x: 34, y: [8, 28], w: 14, h: 2, bg: "#e8f4ff", o: [-1, 2], p: 360, e: "linear" },
      { x: 32, y: [30, 12], w: 14, h: 2, bg: "#a8c8f8", o: [-1, 2], p: 360, e: "linear" },
    ] },
    { name: "Feather Dance", layers: [
      { x: [12, 26], y: [4, 38], w: 4, h: 2, bg: "#e8f4ff", o: [1, 0.1], p: 760, e: "linear" },
      { x: [40, 24], y: [8, 40], w: 4, h: 2, bg: "#a8c8f8", o: [1, 0.1], p: 860, e: "linear" },
    ] },
  ],
  psychic: [
    { name: "Psybeam", layers: [
      { x: [22, 46], y: [16, 26], w: 6, h: 6, r: 3, bg: "#f868a8", o: 0.9, p: 460 },
      { x: [26, 48], y: [26, 16], w: 5, h: 5, r: 3, bg: "#f8b8d8", o: 0.9, p: 460 },
      { x: [18, 42], y: [20, 24], w: 4, h: 4, r: 2, bg: "#c850f0", o: 0.85, p: 540 },
    ] },
    { name: "Psychic", layers: [
      { x: [6, 2], y: [6, 2], w: [40, 48], h: [34, 42], r: 24, bd: "#f868a8", bg: "#f868a822", o: [0.2, 0.9], p: 680 },
      { x: [14, 10], y: [12, 8], w: [26, 34], h: [24, 30], r: 16, bd: "#f8b8d8", bg: "#00000000", o: [0.85, 0.2], p: 680 },
    ] },
    { name: "Future Sight", layers: [
      { x: 34, y: [4, 10], w: 8, h: 8, r: 4, bg: "#c850f0", bd: "#f8b8d8", o: [0.3, 1], p: 700 },
      { x: 36, y: [6, 12], w: 4, h: 4, r: 2, bg: "#f8f8f8", o: [0.4, 1], p: 700 },
    ] },
  ],
  bug: [
    { name: "String Shot", layers: [
      { x: 22, y: 18, w: [4, 30], h: 2, bg: "#f8f8f8", o: 0.9, p: 460, e: "ease-out" },
      { x: 22, y: 26, w: [4, 28], h: 2, bg: "#d8d8c8", o: 0.9, p: 540, e: "ease-out" },
    ] },
    { name: "X-Scissor", layers: [
      { x: 34, y: [10, 30], w: 14, h: 3, bg: "#98c830", o: [-1, 2], p: 380, e: "linear" },
      { x: 34, y: [30, 10], w: 14, h: 3, bg: "#c8e868", o: [-1, 2], p: 380, e: "linear" },
    ] },
    { name: "Silver Wind", layers: [
      { x: [14, 48], y: [10, 18], w: 3, h: 3, r: 1, bg: "#c8e868", o: [1, -0.1], p: 600, e: "linear" },
      { x: [16, 46], y: [24, 32], w: 3, h: 3, r: 1, bg: "#f8f8f8", o: [1, -0.1], p: 700, e: "linear" },
      { x: [12, 44], y: [36, 22], w: 3, h: 3, r: 1, bg: "#98c830", o: [1, -0.1], p: 540, e: "linear" },
    ] },
  ],
  rock: [
    { name: "Rock Throw", layers: [
      { x: 36, y: [4, 34], w: 8, h: 8, r: 2, bg: "#b8a058", bd: "#887038", o: 1, p: 520, e: "ease-in" },
      { x: 32, y: 38, w: 16, h: 3, r: 1, bg: "#e0c880", o: [-1, 2], p: 520, e: "linear" },
    ] },
    { name: "Rock Slide", layers: [
      { x: 26, y: [2, 36], w: 7, h: 7, r: 1, bg: "#b8a058", bd: "#887038", o: [1, 0.1], p: 560, e: "ease-in" },
      { x: 38, y: [0, 38], w: 6, h: 6, r: 1, bg: "#e0c880", bd: "#887038", o: [1, 0.1], p: 660, e: "ease-in" },
      { x: 44, y: [4, 36], w: 6, h: 6, r: 1, bg: "#887038", bd: "#b8a058", o: [1, 0.1], p: 480, e: "ease-in" },
    ] },
    { name: "Ancient Power", layers: [
      { x: [8, 44], y: [10, 32], w: 5, h: 5, r: 2, bg: "#e0c880", bd: "#887038", o: 0.95, p: 600 },
      { x: [44, 8], y: [12, 34], w: 5, h: 5, r: 2, bg: "#b8a058", bd: "#887038", o: 0.95, p: 700 },
    ] },
  ],
  ghost: [
    { name: "Shadow Ball", layers: [
      { x: [20, 46], y: 18, w: 9, h: 9, r: 5, bg: "#483878", bd: "#b888f8", o: [0.95, 0.1], p: 520, e: "linear" },
      { x: [22, 48], y: 20, w: 5, h: 5, r: 3, bg: "#b888f8", o: [0.9, 0.1], p: 520, e: "linear" },
    ] },
    { name: "Will-O-Wisp", layers: [
      { x: 10, y: [30, 8], w: 5, h: 6, r: 3, bg: "#7858a8", bd: "#78e0f8", o: [0.25, 0.95], p: 660 },
      { x: 42, y: [28, 6], w: 5, h: 6, r: 3, bg: "#b888f8", bd: "#78e0f8", o: [0.95, 0.25], p: 760 },
    ] },
    { name: "Shadow Sneak", layers: [
      { x: [8, 42], y: 39, w: 12, h: 4, r: 2, bg: "#483878", bd: "#b888f8", o: [0.35, 0.95], p: 580 },
    ] },
  ],
  dragon: [
    { name: "Dragon Breath", layers: [
      { x: 22, y: 20, w: [6, 30], h: 6, r: 3, bg: "#7058f8", o: [0.95, 0.3], p: 460, e: "ease-out" },
      { x: 24, y: 22, w: [4, 26], h: 2, r: 1, bg: "#78e0f8", o: [1, 0.4], p: 460, e: "ease-out" },
    ] },
    { name: "Dragon Claw", layers: [
      { x: 34, y: [10, 26], w: 12, h: 2, bg: "#78e0f8", o: [-1, 2], p: 380, e: "linear" },
      { x: 36, y: [16, 32], w: 12, h: 2, bg: "#7058f8", o: [-1, 2], p: 380, e: "linear" },
      { x: 38, y: [22, 38], w: 12, h: 2, bg: "#a890f8", o: [-1, 2], p: 380, e: "linear" },
    ] },
    { name: "Twister", layers: [
      { x: [8, 44], y: [36, 8], w: 5, h: 5, r: 2, bg: "#7058f8", o: 0.9, p: 520 },
      { x: [44, 8], y: [32, 6], w: 4, h: 4, r: 2, bg: "#f87838", o: 0.9, p: 620 },
    ] },
  ],
  dark: [
    { name: "Crunch", layers: [
      { x: 32, y: [8, 19], w: 14, h: 4, r: 1, bg: "#f8f8f8", bd: "#584858", o: 0.95, p: 440, e: "ease-in" },
      { x: 32, y: [32, 21], w: 14, h: 4, r: 1, bg: "#f8f8f8", bd: "#584858", o: 0.95, p: 440, e: "ease-in" },
    ] },
    { name: "Night Slash", layers: [
      { x: 34, y: [10, 30], w: 14, h: 3, bg: "#f85858", o: [-1, 2], p: 380, e: "linear" },
      { x: 36, y: [14, 34], w: 14, h: 2, bg: "#9878a8", o: [-1, 2], p: 380, e: "linear" },
    ] },
    { name: "Dark Pulse", layers: [
      { x: [22, 10], y: [18, 8], w: [8, 34], h: [8, 30], r: 16, bd: "#9878a8", bg: "#58485844", o: [0.95, 0.05], p: 640 },
    ] },
  ],
  steel: [
    { name: "Metal Claw", layers: [
      { x: 34, y: [8, 26], w: 12, h: 2, bg: "#f0f8ff", o: [-1, 2], p: 380, e: "linear" },
      { x: 36, y: [14, 32], w: 12, h: 2, bg: "#b8c8d8", o: [-1, 2], p: 380, e: "linear" },
      { x: 38, y: [20, 38], w: 12, h: 2, bg: "#f0f8ff", o: [-1, 2], p: 380, e: "linear" },
    ] },
    { name: "Flash Cannon", layers: [
      { x: 22, y: 20, w: [4, 30], h: 5, r: 2, bg: "#b8c8d8", o: [0.95, 0.3], p: 460, e: "ease-out" },
      { x: 24, y: 21, w: [2, 26], h: 3, bg: "#f0f8ff", o: 1, p: 460, e: "ease-out" },
    ] },
    { name: "Iron Defense", layers: [
      { x: [6, 44], y: [10, 32], w: 4, h: 12, r: 2, bg: "#f0f8ff", bd: "#788898", o: [0.1, 0.95], p: 620 },
    ] },
  ],
  normal: [
    { name: "Quick Attack", layers: [
      { x: [4, 36], y: 14, w: 12, h: 2, r: 1, bg: "#f8f8f8", o: [0.9, 0.1], p: 320, e: "linear" },
      { x: [2, 34], y: 24, w: 14, h: 2, r: 1, bg: "#d8d8c8", o: [0.9, 0.1], p: 360, e: "linear" },
      { x: [6, 38], y: 34, w: 10, h: 2, r: 1, bg: "#f8f8f8", o: [0.9, 0.1], p: 300, e: "linear" },
    ] },
    { name: "Swift", layers: [
      { x: [20, 48], y: 12, w: 4, h: 4, r: 1, bg: "#f8d038", o: [1, -0.1], p: 440, e: "linear" },
      { x: [22, 50], y: 22, w: 5, h: 5, r: 1, bg: "#f8f8f8", bd: "#f8d038", o: [1, -0.1], p: 520, e: "linear" },
      { x: [18, 46], y: 32, w: 4, h: 4, r: 1, bg: "#f8d038", o: [1, -0.1], p: 600, e: "linear" },
    ] },
    { name: "Hyper Beam", layers: [
      { x: 22, y: 19, w: [4, 30], h: 6, r: 3, bg: "#f8d038", o: [0.95, 0.3], p: 480, e: "ease-out" },
      { x: 24, y: 21, w: [2, 26], h: 2, bg: "#f8f8f8", o: 1, p: 480, e: "ease-out" },
    ] },
  ],
};

export function pickAttack(species, customFile = false, seed = "") {
  const types = customFile ? ["normal"] : monTypes(species);
  const h = hash(seed || species);
  const type = types[0] || "normal";
  const list = MOVES_BY_TYPE[type] ?? MOVES_BY_TYPE.normal;
  const move = list[h % list.length];
  return { type, ...move };
}
