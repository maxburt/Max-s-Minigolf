# Max's Minigolf

Play it here: https://maxburt.github.io/Max-s-Minigolf/

A minigolf game for the browser, with twelve holes, hats, jumping and rail grinding, for one to eight players. Built with [Three.js](https://threejs.org), [Rapier](https://rapier.rs) and [PeerJS](https://peerjs.com).

To play from these files, double-click `index.html`. It needs an internet connection, because the libraries load from a CDN. Nothing has to be installed.

- **Putt:** drag back from the ball and let go. Right-click or Esc cancels.
- **Jump:** Space. A tap is a small jump, and holding it jumps higher. It doesn't cost a stroke, but each landing slows the ball, so jumping over and over gets you no further than rolling.
- **Grind:** jump onto a rail to slide along it. Hold **A** or **D** to keep your balance (on a touch screen, hold the left or right side). Space hops off. Every hole has a normal way round, and at least one rail shortcut that starts in a pocket off the road.
- **Look around:** drag anywhere else. Scroll to zoom.
- **F** play with friends, **E** level editor, **H** hats, **M** sound on or off, **R** restart the hole, **T** sliders for the ball's feel.

## Playing with friends

1. Send your friends https://maxburt.github.io/Max-s-Minigolf/, or the file `Max's Minigolf.html`. It is the whole game in one file, and they double-click it to open it.
2. Press F, choose **Start a game**, and tell them the room code.
3. They press F, type the code and choose **Join**.

Press **Enter** to chat. Up to 8 people play the same hole at once, and balls bump into each other. A ball can only be hit after its first putt, and being knocked off the course costs no stroke. The host picks the hole, and everyone uses the host's ball-feel sliders. The room closes when the host leaves.

Different versions can't play together, so everyone should reload the page after an update.

Browsers connect to each other directly, introduced by the free public PeerJS service, so players' internet addresses are visible to each other and to that service. When a network doesn't allow that, the game goes through HiveMQ's free public message service instead, encrypted with a key made from the room code. Only share a code with people you know.

## Making levels

Press **E** or choose **Level editor**. The plan is on the left and a live 3D preview is on the right.

- It opens on a copy of the hole you were playing. The menu at the top left starts an empty level, copies another hole, or opens a saved level. The twelve holes themselves never change.
- Drag the tee (T), the cup (C), corners, walls, posts and other objects, blocks, gates, spinners, moons and rail points. Arrow keys nudge what is selected, and Delete removes it.
- **Undo** (Ctrl+Z) and **Redo** (Ctrl+Y) go back and forth through every change since you opened the level. Reloading the page or opening another level clears the list.
- Click a wall to take it away, add a corner, or extend the course from there. Double-clicking a wall adds a corner too. Click a piece to change its size or speed.
- To join two platforms, click a wall of one, choose **Connect to a wall**, and click a wall of the other. That makes a bridge, which becomes a ramp if they are at different heights. It also connects two walls of the same platform, such as the two sides of a U, or its two tips.
- Click the floor of a platform to set its **Height**, or to turn it into a **Ramp**. Drag the slider or type a number, from 20 above the starting level to 20 below it (-20). Platforms can go over and under each other, with a gap of at least 0.7 for the ball. **Add one above** and **Add one below** make a copy over or under it, and clicking the same spot again selects the one underneath.
- Drag a platform into another at the same height to merge them into one. Corners snap together when they are close. Undo splits them again. A ramp joins at its end instead.
- **Hill** adds a bump the ball rolls over. Make it tall for a mountain, or go below zero for a crater. **Tunnel** adds a tunnel to roll through, and **Turn** points it any way you like.
- Click a wall to set its **Wall height**, up to 5. This raises only the wall. **Raise or ramp the platform** takes you to the height of the whole platform. **Same height all around** gives every wall of that platform the same height.
- **Test play** plays the level. Press **E** to go back to the editor.
- **Save** keeps the level in this browser, on this computer. **Save to a file** makes a file you can back up, or open on another computer.

At full power, the ball can climb about 3 metres. Changing hills can't be done yet: a copied hole keeps the hills it has, where they are.

To play your levels with friends, start a game and pick one from **Play one of your levels** at the top left. It lists the levels you have saved. Starting a game during a test play puts everyone on that level straight away. The level is sent to your friends by itself, and only you need to have it. Your own levels don't count towards the twelve-hole round.

## Changing the game

1. Edit a file, save it, and open `index.html` to try it.
2. Right-click `save.ps1` and choose **Run with PowerShell** to make a save point (a Git commit). It asks what you changed.
3. Right-click `publish.ps1` and choose **Run with PowerShell** to put it online. It makes a save point first, so step 2 is optional.

Everything saved becomes public when it is published.

## Files

`tests.html` runs the physics checks. They include whether every hole can be finished within par without rails, and whether its rails are real shortcuts. `tests.html?holes=1,2` checks only some holes.

| File | What it does |
| --- | --- |
| `js/holes.js` | The holes, as data. Add a new one here |
| `js/objects.js` | Objects that stand on a course: how each one looks, and whether it is solid. Add a new one here |
| `js/course.js` | Turns a hole into shapes, with one floor or several |
| `js/physics.js` | Ball physics, jumping and default tuning |
| `js/view.js` | Graphics and camera |
| `js/hats.js` | Hats |
| `js/sound.js` | Sounds |
| `js/online.js` | Rooms, and sharing balls and scores between players |
| `js/foresee.js` | Shows a friend's ball rolling away from a hit before the news arrives |
| `js/relay.js` | The way round for networks that block direct connections |
| `js/levels.js` | Levels from the editor: checking, saving as data, turning into a hole |
| `js/new-holes.js` | The last three holes, made of the level editor's pieces |
| `js/editor.js` | The level editor |
| `js/main.js` | Controls, score, menus, game loop |
| `js/checks.js` | Physics checks |
| `make-share-file.ps1` | Packs the game into `Max's Minigolf.html` |
| `save.ps1` | Makes a save point on this PC |
| `publish.ps1` | Saves, then puts the game online |
