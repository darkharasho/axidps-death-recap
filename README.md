# Death Recap

An [axidps](https://github.com/darkharasho/axidps) plugin that shows what killed you. When you die,
a card appears above the middle of the screen.

## What it does

- **The card** appears when you're fully dead, not just downed. It shows:
  - who did the most damage to you before you went down (the headline names their class), who
    finished you and with what skill, who downed you, and how much damage led to the down;
  - your last seconds as one bar per second: strikes, conditions, and the time you spent downed;
  - pins for the moments that led there: your stability or aegis stripped (and by what spec),
    crowd control that landed on you, going down, and a long stretch without heals;
  - the share of that damage by enemy specialization, with condition damage as its own row.
    Hits on you while you're downed don't count toward the headline or the shares.

  Clicks pass through the card, so "Return to Waypoint" and your downed skills stay usable. It
  clears when you're back up, when you waypoint or change maps, or after the time you choose.
- **Last death** is a small window with the same recap, for looking back after the card has
  gone.
- **Show last death** is a hotkey (set it in the hub's Hotkeys page) that brings the card back.

Enemies appear by specialization only ("a Berserker"). axidps never gives a plugin other players'
names, and this plugin doesn't look for them.

### Settings

In the plugin's cog in the hub, on the Death Recap window:
- **Seconds before going down**: how far back the recap reaches, 5 to 20 seconds. Default 10.
- **Show in**: all game modes, WvW only, or WvW and PvP.
- **Card stays**: until you respawn, or for 8 or 15 seconds.

## Why it needs `combat`

The recap is built from combat events that involve you: the hits and condition damage you take,
the heals you get, your boons being removed, and when you go down and die. axidps only sends
these to plugins that ask for `combat`, shown to you as "Reads combat events involving your
squad (hits, heals, boons, casts)". It never includes positions, or events between players
outside your squad.

`game` (basic) tells the plugin your game mode and when you leave the world (a waypoint or map
change), so it can follow **Show in** and clear the card.

The plugin has no network access. It keeps the last recap in memory only, and shares it on its
own channel (`darkharasho.death-recap`) so the Last death window can show it.

## Needs

- axidps 1.0.12 or later for the centred card. On an older axidps, or with the card switched
  off in the hub's Windows tab, you get a notice when you die instead, and the Last death window
  (and the hotkey) shows the recap.
- Clicks passing through the card need the axidps DLL from 1.0.12 or later.

## Fonts

Cormorant Garamond and Barlow Condensed, both under the SIL Open Font License (see `fonts/`).

## License

MIT
