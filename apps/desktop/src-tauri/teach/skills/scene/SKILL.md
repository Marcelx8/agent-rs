---
name: scene
description: Make or change a 3D object, animal, robot, figurine or small scene as a .scene.json file that the user turns, recolors, relights and exports for Blender or a game (.glb) in the Studio. Use when they ask for a 3D model, prop or simple figure, something 3D from a photo or description, or to change a .scene.json file. For an anime style person use the character skill. Not for web apps, games or exact engineering parts.
---

# A scene is one text file

Write `<name>.scene.json` in the project. The Studio draws it, lets the user pick parts, change colors and light by hand or by voice, plays its moves, and exports a .glb with named parts. No code and no libraries.

```json
{
  "scene": 1,
  "name": "Pip the robot",
  "colors": { "shell": "#e9eef2", "blue": "#3f7cc4", "dark": "#1d2430", "glow": "#7fe3d0" },
  "light": { "from": 35, "high": 45 },
  "parts": [
    { "name": "Body", "at": [0, 0.5, 0], "color": "shell", "finish": "satin", "soft": 0.12, "of": [
      { "shape": "ball", "size": [0.6, 0.62, 0.5] },
      { "shape": "pill", "size": [0.42, 0.6, 0.38], "at": [0, -0.08, 0] }
    ] },
    { "name": "Belt", "on": "Body", "shape": "ring", "size": [0.6, 0.52, 0.06], "round": 0.06, "at": [0, -0.14, 0], "turn": [90, 0, 0], "color": "blue" },
    { "name": "Head", "on": "Body", "shape": "box", "size": [0.62, 0.46, 0.44], "round": 0.18, "hinge": [0, -0.23, 0], "at": [0, 0.5, 0], "color": "shell", "finish": "glossy" },
    { "name": "Face", "on": "Head", "shape": "box", "size": [0.48, 0.3, 0.06], "round": 0.03, "at": [0, 0, 0.21], "color": "dark", "finish": "glossy" },
    { "name": "Eye", "on": "Face", "mirror": true, "shape": "ball", "size": [0.09, 0.13, 0.04], "at": [0.12, 0.02, 0.03], "color": "glow", "finish": "glow" },
    { "name": "Aerial", "on": "Head", "shape": "tube", "round": 0.03, "points": [[0, 0.2, 0], [0.03, 0.32, 0], [0, 0.42, 0]], "color": "blue" },
    { "name": "Arm", "on": "Body", "mirror": true, "shape": "pill", "size": [0.14, 0.4, 0.14], "hinge": [0, 0.16, 0], "at": [0.27, -0.04, 0], "turn": [0, 0, 20], "color": "blue" },
    { "name": "Foot", "mirror": true, "shape": "ball", "size": [0.24, 0.18, 0.32], "at": [0.15, 0.09, 0.04], "color": "blue" }
  ],
  "moves": [
    { "name": "Wave", "long": 1.2, "parts": {
      "Arm left": [{ "t": 0, "turn": [0, 0, 100] }, { "t": 0.6, "turn": [0, 0, 130] }, { "t": 1.2, "turn": [0, 0, 100] }],
      "Head": [{ "t": 0, "turn": [0, -8, 0] }, { "t": 0.6, "turn": [0, 8, 0] }, { "t": 1.2, "turn": [0, -8, 0] }]
    } }
  ]
}
```

- **Space:** metres. x is right, y is up, z points at the viewer. The ground is y 0, so feet rest there. `size` is the full width, height and depth, `at` is the middle, `turn` is in degrees.
- **Shapes:** ball, box (`round` for soft edges), can and pill (`top`: how wide the top is beside the bottom), cone, ring (stands up like a hoop, `round` is its thickness), tube (runs through `points`, `round` is its thickness, `top` tapers it), spin (`points` as [radius, height], turned on a wheel like a vase), flat (`points` as an [x, y] outline, `round` is its depth). Shapes made from `points` need no `size`.
- **Clay:** a part with `of` melts its forms into one smooth shape, `soft` metres at the joins. Forms can be ball, box, pill, can or cone, each with its own color, and `"cut": true` carves. Use it for bodies, heads, hands and animals: it's what makes a figure look modelled and not stacked.
- **Finish:** matte, satin, glossy, metal, glass, glow, cloth.
- **Joining:** `on` puts a part on another one. `at` then counts from there, and it moves along. `mirror` makes "Arm left" (at +x) and "Arm right". `around: 6` makes six in a circle. `hinge` is the joint that turns go around, like a shoulder, counted from the part's own middle. It moves nothing by itself. Give one to everything that swings.
- **Moves:** `turn` and `at` add to how the part stands, `size` multiplies it. Start and end alike, so it loops. Name mirrored parts by their side.
- **Color:** name every color once in `colors` and use the names, so the user can change one everywhere.

## Make it look good

- Decide the silhouette first: a big, a medium and a small mass. For a friendly character the head is a third to half of the height.
- Look from the side too. Faces, ears and bags need depth, and small parts have to touch or sink a little into what they sit on.
- Three or four main colors and one accent. Mix finishes: matte skin or fur, glossy eyes, one metal thing.
- 15 to 40 parts are plenty for a character. Spend them on the face and hands before the back.
- From a photo: look at it first, take the real proportions and colors from it, and say what you simplified. It will be a clean stylised version, not a scan.
- Make up your own characters. Don't copy one that belongs to someone.

## Before you finish

- Check that every `on` and every part in `moves` is a name that exists, and that nothing floats or sinks below the ground.
- When you change a scene, read the file as it is now, change only what was asked, and keep the user's own edits.
- Look at it: a few seconds after you save, the app draws `.agentrs/looks/<name>.png` in your folder, from three sides, with mistakes in the file in red below. Read it and fix what's off, up to three rounds. If it isn't there after 15 seconds, go on without it.
- End your reply with a last line `show: <name>.scene.json`, so it opens beside the chat.
