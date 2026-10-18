# phaser-ui-canvas

A reusable, themeable **in-canvas UI framework for Phaser 4**. Panels, windows,
menus, toolbars, buttons, sliders, toggles and toasts — all drawn with Phaser's
own `Graphics`, `Text` and `Container` objects, so there is no DOM, no React and
no HTML. The whole UI lives inside your game canvas and inherits its
nearest-neighbour upscaling, which keeps it pixel-crisp for free.

It was extracted from a shipping Phaser 4 game's UI, refactored to be
game-agnostic: there is **no game code, store, player, entity or level** in this
package.

---

## 1. Requirements

| Dependency | Version | Notes |
| --- | --- | --- |
| `phaser` | `^4.2.1` | Peer dependency. Phaser 4 only — the framework uses Phaser 4 APIs (`roundPixels` defaults, WebGL-first, `Text#setResolution`). |
| TypeScript | `^5.5` | Recommended; the whole framework is typed. Works with plain JS too. |
| `vitest` | `^2` | Optional — only to run the bundled tests. |

The two bundled pixel fonts (`fonts/silkscreen.ttf`, `fonts/alagard.ttf`) are
optional but recommended; without them text falls back to `monospace`/`serif`.

## 2. Install into a new project

1. Copy the `User Interface` folder into your Phaser project (any name works;
   the examples below use `ui/`).
2. `npm install phaser@^4.2.1`
3. Copy `fonts/` into your project's public root so the faces are served at
   `/fonts/...`, and import the stylesheet (or paste its two blocks into your
   global CSS):

   ```ts
   import './ui/fonts/ui-fonts.css';
   ```

4. Import the framework and go.

> The framework is plain source shipped as ESM with subpath exports. If you use
> a bundler (Vite, webpack, esbuild) just import the paths directly. If not,
> point your alias/`tsconfig` `paths` at `User Interface/src`.

## 3. Initialize

```ts
import Phaser from 'phaser';
import { initializeUi } from './ui/src';   // or 'ui' if aliased

const ui = initializeUi({ theme: 'reliquary' });

// Fonts are pixel fonts: wait for them once before drawing Text.
await ui.ready;

const game = new Phaser.Game(ui.gameConfig(320, 180, {
  parent: 'game',
  // scenes: [...],
}));
```

`initializeUi` does exactly two things: it sets the active theme and it waits
for the fonts. Everything else is imported and used directly, so a component
can be used without ever calling it.

### `gameConfig(width, height, overrides?)`

Returns a Phaser 4 config tuned for pixel-drawn UI — **`roundPixels: true`**
(Phaser 4 defaults it *off*, which softens pixel graphics), `antialias: false`,
`pixelArt: true`, WebGL, and `Scale.FIT`/`CENTER_BOTH`. Overrides are merged on
top. If you build your own config, keep `roundPixels` on and use the same
internal resolution for the whole UI.

## 4. Themes

Ten themes ship in the box, all reproduced from the original project:

`reliquary` (default), `moorland`, `the-deep`, `ossuary`, `underglow`, `forge`,
`mycelium`, `boghollow`, `nest`, `parchment`.

### Apply a theme

```ts
import { setActiveTheme, activeTheme, activeColors, THEMES } from './ui/src/theme';

setActiveTheme('parchment');      // everything drawn afterwards uses it
console.log(activeTheme().id);    // 'parchment'
console.log(activeColors().ooze); // the accent, as a 0xRRGGBB number
```

The active theme is module-level state, because painters ask for it at draw
time. To let components react:

```ts
import { onThemeChanged } from './ui/src/theme';

const off = onThemeChanged((theme) => rebuildMyChrome());
// later: off();
```

> **A theme change is a rebuild, not a recolour.** `Graphics` objects hold
> already-coloured draw commands and `Text` objects cache their colour. The
> framework's own components subscribe to `onThemeChanged` and repaint
> themselves; app chrome should do the same (call `panel.redraw()`,
> `list.setView(...)`, or rebuild your `Graphics`).

### The built-in theme picker

```ts
import { MenuListPanel, themeMenuRows, applyThemeRow } from './ui/src';

const picker = new MenuListPanel(scene, rect, { title: 'THEMES', rows: themeMenuRows(), cursor: 0 }, {
  onActivate: (row, i) => {
    if (applyThemeRow(row)) picker.setView({ ...pickerView, rows: themeMenuRows(), cursor: i });
  },
});
```

### Custom themes / extra colours

A theme is just a `UiColors` object; register your own by adding to `THEMES` or
by holding your own list and calling `setActiveTheme` won't know it — instead
pass a palette to the painters directly:

```ts
import { drawPanel } from './ui/src/styles';
drawPanel(gfx, rect, 1, myCustomColors);
```

`UiTheme.extras` is an app-owned slot for non-panel colours (overlay marks,
map washes) so an app can theme its own drawing alongside the UI.

## 5. Common components

All components take a plain `Rect` (`{ x, y, width, height }` in canvas px) and
a `Phaser.Scene`, draw into their own `Container`, and subscribe to theme
changes.

```ts
import { Panel, Button, Slider, Toggle, Toast, Window, WindowManager } from './ui/src';

// A framed panel with a title; place content in `.body`.
const panel = new Panel(scene, { x: 8, y: 8, width: 200, height: 120 }, { title: 'STATUS' });

// A button with hover/pressed/disabled/focused states.
const btn = new Button(scene, { x: 16, y: 100, width: 48, height: 14 }, 'SAVE');
btn.onPress = () => save();

// A slider with a label, read-out and drag/nudge.
const vol = new Slider(scene, { x: 16, y: 120, width: 180, height: 11 }, {
  label: 'MASTER VOLUME',
  format: (v) => `${Math.round(v * 100)}%`,
});
vol.onChange = (v) => setVolume(v);

// A checkbox.
const scanlines = new Toggle(scene, { x: 16, y: 136, width: 120, height: 11 }, { label: 'SCANLINES' });

// Queued bottom-right notifications; drive it from update(dtSeconds).
const toasts = new Toast(scene);
toasts.show('ITEM ACQUIRED', 0xfef3c0);
// in scene.update(t, dt): toasts.update(dt / 1000);
```

### Windows

A `Window` is a titled, draggable panel with a close button and a `.content`
rect. `WindowManager` gives a set of windows z-order and focus:

```ts
const wm = new WindowManager({ x: 0, y: 0, width: 480, height: 270 });
const win = wm.open(new Window(scene, { x: 40, y: 30, width: 160, height: 90 }, { title: 'OPTIONS' }));
win.onDragChange = (dragging) => setMenuFocus(!dragging);
```

## 6. Menus

The menu model is a title, a list of **rows**, and a cursor. A row is one of
`header | choice | nav | back | action` — and the kind is also how it is drawn.

```ts
import { MenuListPanel, moveCursor, clampCursor, buildView, type MenuRow } from './ui/src/menus';

const rows: MenuRow[] = [
  { id: 'h', label: 'AUDIO', kind: 'header' },
  { id: 'music', label: 'MUSIC', kind: 'choice', on: true },
  { id: 'sfx', label: 'SFX', kind: 'choice' },
  { id: 'back', label: 'BACK', kind: 'back' },
];

const list = new MenuListPanel(scene, rect, buildView('SETTINGS', rows), {
  onActivate: (row, i) => handle(row, i),
  onHover: (i) => { if (i !== null) list.setCursor(i); },
});

// Keyboard: the model owns the cursor math, you own the meaning.
const next = moveCursor(rows, list.cursor, 1);
list.setCursor(next);
```

`MenuSidebar` is the companion left-hand category list (accent highlight band +
mouse support). `MenuPage` / `MenuPageFactory` let you build a page that owns
its own display list and optionally consumes navigation edges.

## 7. Input

`MenuInputController` turns keyboard + gamepad into edge events
(`confirm`/`cancel`/`pause`/`page`/`action`/`dir`), so one press can never
double-move. Bindings are configurable; the defaults are arrows + WASD, Enter /
Space, Escape, Tab and the standard gamepad layout.

```ts
import { MenuInputController } from './ui/src/input';

const input = new MenuInputController(scene);
input.attach();
// in scene.update(_t, dt):
const edge = input.update(dt);
if (edge?.action === 'dir') moveCursorBy(edge.dir);
if (edge?.action === 'confirm') activate();
// on shutdown: input.destroy();
```

## 8. Styles & layout primitives

Everything the components are made of is exported, so you can draw your own
chrome in the same visual language:

```ts
import { drawPanel, drawDivider, drawInset, drawBar, drawKnob, uiText, drawIcon, registerIcon } from './ui/src/styles';
import { rect, inside, inset, columns, rows, sliderTrack, sliderHit, hitTest } from './ui/src/layout';
```

- `drawPanel` — the signature frame (ink outline, wet-stone border, solid fill,
  corner notches, violet ward trim).
- `drawInset` — a recessed well (slider tracks, inputs).
- `uiText` — a pixel-snapped `Text` factory (`{ size, color, font }`).
- `drawIcon` / `registerIcon` — a 7×7 pixel-glyph registry. The framework ships
  `back`, `chevron-*`, `close`, `minus`, `plus`, `check`, `dot`, `ring`, `gear`,
  `minimize`, `choice`; **register your own** rather than editing the framework.

## 9. Modular imports

Nothing forces you to load the whole framework. Each area is independently
importable via subpath exports:

```
phaser-ui-canvas            # everything + initializeUi
phaser-ui-canvas/theme      # palettes, themes, switching
phaser-ui-canvas/styles     # painters, text, icons, textures, color
phaser-ui-canvas/layout     # rect math, splitting, hit-testing
phaser-ui-canvas/input      # MenuInputController
phaser-ui-canvas/menus      # row model, pages, list/sidebar renderers
phaser-ui-canvas/components # Panel, Button, Slider, Toggle, Toast
phaser-ui-canvas/windows    # Window, WindowManager
phaser-ui-canvas/models     # settings rows, controls-card layout (pure)
phaser-ui-canvas/utils      # font readiness
phaser-ui-canvas/types      # shared types
```

`theme`, `layout` and `models` are **Phaser-free** — they can be imported by
pure logic and unit tests without a canvas.

## 10. Project layout

```
User Interface/
  src/
    index.ts              entry point + initializeUi/createGameConfig
    theme/                palette, 10 themes, active-theme switching
    styles/               panels, text, icons, texture, color
    layout/               rect math + hit-testing
    input/                MenuInputController
    menus/                model, MenuPage, MenuListPanel, MenuSidebar, themePicker
    components/           Panel, Button, Slider, Toggle, Toast
    windows/              Window, WindowManager
    models/               settings rows, controls-card layout
    utils/                font readiness
    types/                shared types
    __tests__/            vitest suite for the pure models
  example/                runnable smoke demo (`npm run example`)
  fonts/                  silkscreen.ttf, alagard.ttf, ui-fonts.css
```

## 11. Example

A runnable smoke demo lives in `example/` and touches every part of the
framework: a panel, a sidebar, a draggable window with a slider/toggle/button
attached to it, a toast, and the theme picker (click a row, or use ↑/↓ + Enter,
to switch theme live).

```bash
npm install
npm run example     # vite, serves example/ on http://localhost:5199
```

## 12. Testing

```bash
npm run typecheck      # tsc --noEmit (the framework)
npm run typecheck:all  # also typechecks the example
npm test               # vitest run
```

The suite covers the pure models (theme registry + switching, the menu
row/cursor math, rectangle/slider geometry, option-row rules, controls-card
column balancing, color helpers and the theme picker).

## 13. Phaser 4 notes

This framework targets **Phaser 4** and follows its architecture:

- **WebGL-first.** `createGameConfig` uses `Phaser.WEBGL`; the Canvas renderer
  is deprecated in Phaser 4.
- **`roundPixels` is explicitly ON.** Phaser 4 changed its default to `false`;
  pixel-drawn UI needs it on.
- **No pipelines, FX or masks.** The UI is ordinary `Graphics`/`Text`, which
  Phaser 4 renders transparently. If you add effects, use the new v4 `Filter`
  system (internal/external) rather than v3 `preFX`/`postFX`.
- **No removed v3 APIs** (`Geom.Point`, `Math.PI2`, `Phaser.Struct.Map/Set`,
  `setTintFill`). Colours are plain `0xRRGGBB` numbers and native `Map`/`Set`.
- **`Text#setResolution`** is used for crisp text on high-DPI displays.
