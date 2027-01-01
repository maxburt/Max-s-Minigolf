# Max's Minigolf

Double-click `index.html` to play. It needs an internet connection, because Three.js and Rapier load from a CDN. Nothing has to be installed.

- **Putt:** drag back from the ball and let go. Right-click or Esc cancels.
- **Jump:** Space. It doesn't cost a stroke.
- **Grind:** jump onto a rail to slide along it. Hold **A** or **D** to keep your balance (on a touch screen, hold the left or right side). Space hops off. Every hole has a normal way round, and at least one rail shortcut hidden in a pocket off the road. Rails only show up when your ball is near them.
- **Look around:** drag anywhere else. Scroll to zoom.
- **F** play with friends, **H** hats, **M** sound on or off, **R** restart the hole, **T** sliders for the ball's feel.

## Playing with friends

1. Send your friends https://maxburt.github.io/Max-s-Minigolf/, or the file `Max's Minigolf.html`. It is the whole game in one file, and they double-click it to open it.
2. Press F, choose **Start a game**, and tell them the room code.
3. They press F, type the code and choose **Join**.

Press **Enter** to chat. Up to 8 people play the same hole at once, and balls pass through each other. The host picks the hole, and everyone uses the host's ball-feel sliders. The room closes when the host leaves.

After changing the game, right-click `publish.ps1` and choose **Run with PowerShell** to update the web page, the file and the source code on GitHub. Each update is saved there, so you can go back to an earlier version. Different versions can't play together.

Browsers connect to each other directly, introduced by the free public PeerJS service, so players' internet addresses are visible to each other and to that service. Only share a code with people you know.

## Files

`tests.html` runs the physics checks. They include whether every hole can be finished within par without rails, and whether its hidden rails are real shortcuts. `tests.html?holes=1,2` checks only some holes.

| File | What it does |
| --- | --- |
| `js/holes.js` | The holes, as data. Add a new one here |
| `js/course.js` | Turns a hole into shapes |
| `js/physics.js` | Ball physics, jumping and default tuning |
| `js/view.js` | Graphics and camera |
| `js/hats.js` | Hats |
| `js/sound.js` | Sounds |
| `js/online.js` | Rooms, and sharing balls and scores between players |
| `js/main.js` | Controls, score, menus, game loop |
| `js/checks.js` | Physics checks |
| `make-share-file.ps1` | Packs the game into `Max's Minigolf.html` |
| `publish.ps1` | Packs the game and puts it and its source online |
| `web/` | Copy of the GitHub repository, filled by `publish.ps1`. Not part of the source |
