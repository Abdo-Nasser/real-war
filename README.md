# Real War — AR prototype (web)

**Play (phone, landscape): https://abdo-nasser.github.io/real-war/** — allow camera + motion when asked.

    python3 serve.py

Open the printed https://<LAN-IP>:8443 on your phone (same Wi-Fi), accept the certificate warning, tap START, allow camera + motion.
Play in landscape. iPhone: Safari. Android: Chrome. Desktop: drag to look.

Controls: FIRE (hold for auto weapons) · RELOAD · SWAP primary/sidearm · AIM (aim down sights) · FRAG grenade
Keys: Space fire · R reload · Q or 1/2 swap · Z aim · G grenade

Weapons (loadout budget 80): AKM (rig, real reload animation) · AKMN (procedural reload) · Colt Peacemaker (hammer/cylinder animation)

Files
- game.js      core game, combat, viewmodel pass, HUD, effects
- models.js    weapon models + animation + hands, icon renderer, procedural drone, glow textures
- weapons.js   weapon / armor data (view placement, stats)
- loadout.js   loadout screen
- assets/models/   akm.glb · akmn.glb · peacemaker.glb (CC BY 4.0, Sketchfab; compressed to ~7 MB total) + grenade (CC0)
- assets/licenses/CREDITS.md   REQUIRED attribution for the CC BY models (also shown on the start screen)
- vendor/      three.js + loaders (MIT)

Adding a weapon: put a .glb in assets/models/, add an entry in weapons.js (model, kind, scale, view), and give it a setup function
in models.js (barrel must end up along +z, up +y).


## Co-op with friends (up to 4 players)
- One player taps **CREATE ROOM** and shares the 4-letter code (tap the room tag in game to share a link).
- Friends type the code and tap **JOIN ROOM** (or open the shared `?room=CODE` link). Joining mid-game works.
- Everyone fights the same drones and waves. Each player has **3 lives**: when you die you respawn after ~3.5 s (2.5 s spawn protection); at 0 lives you are eliminated and watch. When the whole squad is out, the match ends with a scoreboard; the host can restart.
- Host-authoritative over WebRTC (PeerJS). Drones orbit each player's own start direction — phones aren't compass-aligned, so friends see the same drones from different real-world directions.

### Versus mode
Host picks **MODE: VERSUS** before CREATE ROOM. No drones: each opponent appears as a virtual soldier (name tag, radar blip) 7 m away, strafing. Head and body hits (and grenades) are checked on the shooter's phone and applied to the victim, who then loses armor/HP; kills score +200. 3 lives each, last one standing wins.

### Real positions (GPS + compass)
In rooms, each phone shares its GPS position with the room. Opponents (Versus) are drawn where they really are, allies show on the radar in Co-op. North comes from the compass (Android: absolute orientation; iOS: webkitCompassHeading). If the compass is off, **point the crosshair at a friend who is >6 m away and tap ALIGN** — their GPS bearing then calibrates your north. Without a GPS fix, the old virtual layout is used.

> Drones now appear **only in TRAINING** (solo button, or MODE: TRAINING in a room). CREATE ROOM defaults to VERSUS.

> With a GPS + compass fix, opponents have **no visible body**: a human-sized invisible hitbox (head sphere + body capsule, feet to head at ~1.5 m eye height) is placed at their real position; you shoot the real person you see through the camera. Without a fix the virtual soldier is shown instead. GPS fixes are shared instantly (not once a second).

> **HITBOX debug** (button under the squad panel, or key `H`): draws the real hitboxes as wireframes in 3D — body capsule (green), head (red), X/Y/Z axes, an orange ground ring showing the combined GPS error, and a label with distance, GPS error and height difference. Height difference (3rd axis) is only used when both phones report a GPS altitude with ≤6 m accuracy; otherwise both are assumed at the same level.

## Accurate hits: camera beacons (Versus)
GPS can't do better than ~3 m, so Versus hits are decided by the **camera**: every player has a beacon colour (RED / GREEN / BLUE / YELLOW, shown as *MY BEACON* and as swatches in the squad list). Wear something bright in that colour (vest, LED strip, or a spare phone opened at `?beacon=N` — tap *MY BEACON* to share that link) facing outward. When you fire, the pixels in a box around your crosshair are checked; if they contain that player's colour, they are hit. GPS/compass is only used for the radar and distance falloff.
- Buttons under the squad panel: **AIM: BEACON / AIM: GPS** (switch hit method), **DEBUG** (shows the search box and live colour percentages; tune with `localStorage.rw_vismin`).
- Limits: needs the camera; works best at roughly 10-15 m with a phone-screen beacon (more with an LED/vest); a very bright beacon can wash out to white, so lower the screen brightness a little; similarly coloured clothing or objects can cause false hits.

### Radar: vision lock + automatic compass correction
Each phone's compass has its own error, which made radar blips wrong on one phone. Now the camera also scans the whole frame for friends' beacons (~6x per second): a friend you can see is plotted on the radar at their **exact bearing** (ringed blip, distance from GPS); friends you can't see are dim GPS-only blips. Every sighting is compared with the GPS bearing to **correct this phone's compass** (`trim`, shown in DEBUG) — it improves while you play, strongest when friends are >8 m away. ALIGN still works as a manual override. Tip: wave the phone in a figure-8 to calibrate its compass.

### Compass fixes
North now comes from Android's AbsoluteOrientationSensor when available (falls back to the absolute-orientation event). If a phone has **no** usable compass, the camera calibrates north by itself: look at a friend's beacon (>8 m away) for a few seconds. The squad panel shows `LOOK AT A FRIEND TO CALIBRATE` until about 8 sightings, then `+ CAMERA ✓`. Large compass errors are corrected too, just more slowly.

### CAL COLOR (per-phone colour calibration)
Cameras differ: one phone may see a friend's GREEN as more yellow, or washed out. Aim the crosshair at the friend's beacon and tap **CAL COLOR**; the phone learns that colour (hue, saturation, brightness) and saves it. **RESET CAL** clears it. If the squad panel keeps saying `NO BEACON SEEN YET`, calibrate on that phone.

### Blinking beacons
A beacon now **flashes** (~3.3 Hz); a steady red shirt or coloured wall does not count. The camera is sampled on every video frame; a colour is accepted only if it is seen both lit and dark within ~1 s, so it must be a real flashing beacon. The `?beacon=N` page flashes automatically (add `&steady=1` for a steady screen). Use **BLINK: ON/OFF** in the squad panel to allow steady beacons (LED vest) — the DEBUG line marks each colour `~` (flashing, accepted) or `=` (steady, ignored). If CAL COLOR says there's no colour, tap again: it may have caught the dark phase.

### Low-end mode (GFX button, bottom centre of the HUD)
`GFX: AUTO · HIGH/MED/LOW` — tap to cycle AUTO → HIGH → MED → LOW. **AUTO** guesses from the phone (CPU cores / RAM) and then measures the real frame rate: below ~24 fps for 5 s it steps down a level, and back up after ~8 s above ~56 fps. Lower levels: render resolution 2x/1.25x/0.75x, fewer sparks and no star/ring effects on LOW, no ejected casings on LOW, radar redrawn less often, camera-beacon scanning at a lower rate, and anti-aliasing off on weak phones. Hits, damage and networking are identical at every level.
