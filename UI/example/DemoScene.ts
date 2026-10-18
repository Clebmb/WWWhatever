import Phaser from 'phaser';
import { Panel } from '../src/components/Panel';
import { Button } from '../src/components/Button';
import { Slider } from '../src/components/Slider';
import { Toggle } from '../src/components/Toggle';
import { Toast } from '../src/components/Toast';
import { Window } from '../src/windows/Window';
import { WindowManager } from '../src/windows/WindowManager';
import { MenuListPanel } from '../src/menus/MenuListPanel';
import { MenuSidebar } from '../src/menus/MenuSidebar';
import { themeMenuRows, applyThemeRow } from '../src/menus/themePicker';
import { MenuInputController } from '../src/input/MenuInputController';
import { moveCursor } from '../src/menus/model';
import { uiText } from '../src/styles/text';
import { activeTheme } from '../src/theme/themes';

/**
 * A scene that touches every part of the framework, so a browser smoke test
 * exercises the real draw and input paths: a panel, a sidebar, a popup menu, a
 * draggable window, a slider, a toggle, a button, a toast and the keyboard /
 * gamepad controller.
 */
export class DemoScene extends Phaser.Scene {
  private toast!: Toast;
  private themeList!: MenuListPanel;
  private input2!: MenuInputController;

  constructor() {
    super('demo');
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#0a0a0f');

    // --- a framed panel with a heading -------------------------------------
    new Panel(this, { x: 8, y: 8, width: 132, height: 104 }, { title: 'INSTRUMENTS' });

    // Body copy in the display face, along the bottom.
    uiText(this, 8, 250, 'phaser-ui-canvas', {
      size: 12, font: 'alagard', color: activeTheme().colors.wordmark,
    });

    // --- sidebar (inside the panel, below its header) ----------------------
    new MenuSidebar(
      this,
      { x: 8, y: 21, width: 132, height: 88 },
      [
        { displayLabel: 'STATUS', enabled: true },
        { displayLabel: 'FORM', enabled: true },
        { displayLabel: 'DNA', enabled: true },
        { displayLabel: 'RELICS', enabled: true },
        { displayLabel: 'ITEMS', enabled: true },
        { displayLabel: 'SETTINGS', enabled: true },
      ],
      {},
    );

    // --- controls inside a window ------------------------------------------
    const wm = new WindowManager({ x: 0, y: 0, width: 480, height: 270 });
    const win = wm.open(new Window(this, { x: 148, y: 40, width: 140, height: 104 }, { title: 'CONTROLS' }));
    const body = win.content;

    const slider = new Slider(this, { x: body.x, y: body.y + 2, width: body.width, height: 11 }, {
      label: 'VOLUME',
      format: (v) => `${Math.round(v * 100)}%`,
      value: 0.6,
    });
    slider.onGrabChange = (g) => { if (g) wm.focus(win); };

    const toggle = new Toggle(this, { x: body.x, y: body.y + 18, width: body.width, height: 11 }, {
      label: 'SCANLINES', value: true,
    });

    this.toast = new Toast(this);
    const btn = new Button(this, { x: body.x, y: body.y + 36, width: body.width, height: 14 }, 'NOTIFY', { icon: 'dot' });
    btn.onPress = () => this.toast.show('ITEM ACQUIRED');

    // Components live in the scene at world coords; a window floats at a high
    // depth, so its content must be attached to travel with it.
    win.attach(slider);
    win.attach(toggle);
    win.attach(btn);

    // a panel with no title, drawn under the window for contrast
    new Panel(this, { x: 148, y: 168, width: 140, height: 40 }, { title: 'PLAIN PANEL' });

    // --- the theme picker as a popup menu ----------------------------------
    const rows = themeMenuRows();
    this.themeList = new MenuListPanel(
      this,
      { x: 300, y: 8, width: 168, height: 250 },
      { title: 'THEMES (F9)', rows, cursor: 0 },
      {
        onActivate: (row, i) => this.takeTheme(row, i),
        onHover: (i) => { if (i !== null) this.themeList.setCursor(i); },
      },
    );

    // --- input --------------------------------------------------------------
    this.input2 = new MenuInputController(this);
    this.input2.attach();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input2.destroy();
      this.toast.destroy();
      this.themeList.destroy();
    });
  }

  private takeTheme(row: ReturnType<typeof themeMenuRows>[number], index: number): void {
    if (!applyThemeRow(row)) return;
    // A theme change is a rebuild, not a recolour: re-render the picker rows.
    this.themeList.setView({ title: 'THEMES (F9)', rows: themeMenuRows(), cursor: index });
    this.toast.show(`THEME: ${activeTheme().name}`, activeTheme().colors.ooze);
  }

  override update(_time: number, dt: number): void {
    this.toast.update(dt / 1000);
    const edge = this.input2.update(dt);
    if (!edge) return;
    if (edge.action === 'dir' && (edge.dir === 'up' || edge.dir === 'down')) {
      this.themeList.setCursor(moveCursor(this.themeList.rows, this.themeList.cursor, edge.dir === 'up' ? -1 : 1));
    }
  }
}
