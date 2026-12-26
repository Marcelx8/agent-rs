---
name: beat
description: Make or change a beat, backing track, loop, melody or drum pattern as a .beat.json file that the user plays and edits in the Studio beside the chat. Use when they describe music, a rhythm or a mood they want to hear, ask for music or a loop for a game or video, or ask to change a .beat.json file.
---

# A beat is one text file

Write `<name>.beat.json` in the project. The Studio plays it, draws it as a grid, lets the user change it by hand or by voice, and saves it as a WAV or as MIDI notes. No code and no libraries.

```json
{
  "beat": 1,
  "name": "Rain on glass",
  "bpm": 82,
  "swing": 0.35,
  "tracks": [
    { "name": "Kick", "sound": "kick", "level": 0.9 },
    { "name": "Snare", "sound": "snare", "level": 0.7, "space": 0.2 },
    { "name": "Hats", "sound": "hat", "level": 0.45, "pan": 0.2 },
    { "name": "Bass", "sound": "bass", "level": 0.8, "tone": 0.35 },
    { "name": "Keys", "sound": "keys", "level": 0.6, "pan": -0.15, "space": 0.35 },
    { "name": "Bell", "sound": "bell", "level": 0.4, "space": 0.4, "echo": 0.3 }
  ],
  "parts": {
    "intro": {
      "bars": 2,
      "Hats": "o.x.o.x.o.x.o.x.",
      "Keys": "D3+F3+A3+C4:14 .:2 A#2+D3+F3+A3:14 .:2"
    },
    "main": {
      "bars": 4,
      "Kick": "x.....x.x....... x.....x.x..x....",
      "Snare": "....X.......X..o",
      "Hats": "x.xox.x.x.xox.xx",
      "Bass": "D2:3 .:3 D2:2 D2:2 .:2 C2:2 A1:2 A#1:3 .:3 A#1:2 A#1:2 .:2 C2:2 C2:2",
      "Keys": "D3+F3+A3+C4:6 .:10 A#2+D3+F3+A3:6 .:10",
      "Bell": ".:32 A4:2 . C5:3 .:2 D5:4 .:4 F5:3 E5:3 C5:6 .:4"
    }
  },
  "song": ["intro", "main", "main", "intro"]
}
```

- **Time:** 4/4, a bar is 16 steps. Spaces and `|` in a drum line are only for reading. A line shorter than its part repeats, so one bar of hats is enough.
- **Drums:** kick, snare, clap, hat, openhat, rim, tom, shaker, crash, cowbell. `x` hit, `X` loud, `o` soft, `.` nothing.
- **Notes:** bass, sub, keys, piano, pluck, pad, lead, bell, organ, strings. `A2:4` holds four steps, `C3+E3+G3:8` is a chord, `.:4` rests four steps, a last `!` is loud and a last `~` soft: `A2:4!`, `C3+E3:8~`. Sharps `C#3`, flats `Eb3`. C4 is middle C.
- **Per track:** `level`, `tone` (dark to bright), `space` (room), `echo` go from 0 to 1; `pan` from -1 to 1; `tune` in semitones; `mute`. `file` plays a sound file from beside the beat instead: `"file": "clap.wav"`.
- **Limits:** 24 tracks, 24 parts of up to 32 bars, 40 to 240 bpm, `swing` 0 to 1.

## Make it sound good

- Choose a key and four chords first, then write everything in that key. Bass plays the chords' lowest notes, near C1 to C3. Keys and pads sit around C3 to C5, melodies above that.
- Leave room. Not every track plays in every part, and rests matter as much as notes. A small melody that comes back beats a busy one.
- Give it a shape: intro, verse, chorus, a break that drops the drums, an ending. Change something every 4 or 8 bars, like a fill or an open hat. Aim for 40 to 90 seconds unless they ask for something else.
- Kick and bass stay in the middle with little `space`. Pan hats and keys a little to opposite sides. Keep most levels between 0.4 and 0.8.
- Feel: lo-fi 70 to 90 bpm with swing 0.3 to 0.5; house 120 to 126 with a kick on every beat; trap 130 to 150 with the snare on step 9; drum and bass 170 to 176. For amapiano use 110 to 114, shakers, and a `sub` or `bass` that answers the kick; for afrobeats 98 to 110 with a syncopated kick.
- Write your own melodies. Don't copy a song that exists.

## Before you finish

- Count each note line: its lengths add up to its bars times 16, or to a whole part of that.
- When you change a beat, read the file as it is now, change only what was asked, and keep the user's own edits.
- End your reply with a last line `show: <name>.beat.json`, so it opens beside the chat. Say the key, the tempo and the parts in one sentence, not the notes.
