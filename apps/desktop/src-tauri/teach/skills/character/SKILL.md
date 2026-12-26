---
name: character
description: Make or change an anime or cartoon style person as a .character.json file with bones, moves, hair, clothes and cel shading, that the user turns, restyles and exports for Blender or a game (.glb) in the Studio beside the chat. Use when they ask for an anime character, avatar, hero, VTuber style figure or a character from a drawing or model sheet. For animals, robots, props and simple figurines use the scene skill.
---

# A character is one text file

Write `<name>.character.json` in the project. The Studio builds the body, face, hair, clothes, 65 bones and an Idle, Walk, Run and Wave from it. No code and no libraries.

```json
{
  "character": 1,
  "name": "Juno",
  "tall": 1.7,
  "heads": 6.8,
  "colors": { "skin": "#f1cdb0", "hair": "#2b3350", "eye": "#d9922e", "sail": "#f2ede2", "sea": "#27506b", "rope": "#c98b3c", "night": "#23263a" },
  "body": { "shoulders": 1.05, "bust": 0.4 },
  "face": { "eyes": { "tilt": 8, "tall": 0.9 }, "brows": { "tilt": 6 }, "mouth": "grin", "ears": "round", "marks": [{ "kind": "freckles", "at": [0.12, 0.26], "color": "#c07a5a" }] },
  "hair": { "color": "hair", "tips": "#5aa0b8", "fringe": "swept", "back": "ponytail", "long": 2.4, "sides": 0.8, "messy": 0.4,
    "locks": [{ "from": [150, 1], "long": 0.3, "wide": 0.07, "out": 0.25, "curl": 1.2 }] },
  "wear": [
    { "kind": "trousers", "color": "night", "long": 0.95, "loose": 0.35 },
    { "kind": "shoes", "color": "rope", "style": "boots", "high": 0.35, "sole": 0.03 },
    { "kind": "top", "color": "sail", "neck": "v", "sleeve": 0.6, "long": 0.4, "loose": 0.6 },
    { "kind": "coat", "color": "sea", "trim": "rope", "inside": "sail", "neck": "collar", "sleeve": 0.75, "long": 0.75, "open": 0.12 },
    { "kind": "belt", "color": "rope", "trim": "sail" },
    { "kind": "gloves", "color": "night", "long": 0.2 }
  ],
  "extras": [
    { "name": "Compass", "on": "chest", "shape": "can", "size": [0.05, 0.014, 0.05], "at": [0.07, 0.02, 0.14], "turn": [90, 0, 0], "color": "rope", "finish": "metal" }
  ],
  "moves": [
    { "name": "Salute", "long": 2, "parts": {
      "right upper arm": [{ "t": 0, "turn": [0, 0, 0] }, { "t": 0.5, "turn": [-20, 0, -65] }, { "t": 1.4, "turn": [-20, 0, -65] }, { "t": 2, "turn": [0, 0, 0] }],
      "right lower arm": [{ "t": 0, "turn": [0, 0, 0] }, { "t": 0.5, "turn": [-30, 0, -115] }, { "t": 1.4, "turn": [-30, 0, -115] }, { "t": 2, "turn": [0, 0, 0] }]
    } }
  ]
}
```

Leave out what's usual. 1 is the usual size of every number unless it says otherwise.

- **Whole:** `tall` in metres. `heads`: 7 to 7.5 grown up, 6 to 6.5 teen, 4 to 5 child, 3 chibi.
- **body:** build, shoulders, chest, waist, hips, arms (thickness), legs (length), bust (0 to 1.5). For a man: shoulders 1.2, waist 1.1, hips 0.9, bust 0.
- **face:** `eyes` wide, tall, tilt (degrees, outer corner up), gap, lid (0 open, 1 shut), lash. `brows` thick, tilt (degrees, above 0 is stern), high (0 is usual). `mouth` smile, flat, open, grin, frown, small. `wide` is the mouth's width. `ears` round, pointed, none. blush 0 to 1, chin (higher is narrower). `marks` mole, freckles (both cheeks) or line, `at` [across, up from the chin], in heads: the mouth is at 0.14, the nose at 0.25, the eyes at 0.38. A line also has `to`.
- **hair:** `fringe` swept, straight, parted, spiky, long, none. `back` short, bob, long, ponytail, twintails, bun, none. `long` in heads from the crown (1.2 chin, 1.6 shoulder, 3 waist). `sides` 0 leaves them out. part (degrees), full, messy 0 to 1, shine 0 to 1, `tips` a second color. `locks` adds single ones: `from` [degrees around with 0 in front and 90 on its left, height with 1 at the crown], long, wide, out, curl, lean, color, mirror.
- **wear**, from the inside out:
  - top and coat: neck (round, v, high, collar, hood), sleeve 0 to 1, long, loose, flare (wide cuffs), band (width of the trim). top: stripe (how many). coat: open (gap in front), long above 0.4 hangs in tails, up to 1.6.
  - trousers: long, loose, flare. skirt: long, flare, pleats, high, band. socks: long. shoes: style (shoes, boots, sneakers), high, sole. gloves: long. belt: high, wide. scarf: long, loose.
  - Each has color, and can have trim and inside.
- **extras:** parts as in the scene skill (shape, size, at, turn, color, finish, mirror), each `on` a bone. On the head `at` counts from the chin, elsewhere from the bone's joint. Glasses, hats, horns, ribbons, bags, weapons.
- **moves:** `turn` in degrees on top of how the bone stands, start and end alike. Bones: hips, spine, chest, neck, head, and with left or right in front: shoulder, upper arm, lower arm, hand, fingers, thumb, upper leg, lower leg, foot, toes. Its left is +x, and it looks at +z.

## Make it look good

- From a drawing: look at it first. Note how many heads tall it is, the outline of the hair, every garment from the inside out, and pick the real colors. Then write the file, and say what you simplified.
- Three main colors and one accent that comes back in the trim, the eyes or an extra. Light skin, dark cloth and one light piece read well.
- Hair and coat make the outline. Give it one thing nobody else has: a lock, a mark, an extra.
- Make up your own. Don't copy a character that belongs to someone.

## Look at your own work

A few seconds after you save, the app draws `.agentrs/looks/<name>.png` in your folder: front, side, back and face, with mistakes in the file in red below. Read it, compare it with what was asked, fix what's off in one edit, and look again. Up to three rounds. If the picture isn't there after 15 seconds, go on without it.

Change only what was asked in a file that exists, and keep the user's own edits. End your reply with a last line `show: <name>.character.json`.
