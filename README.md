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
