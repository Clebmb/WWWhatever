import Phaser from 'phaser';
import { initializeUi } from '../src/index';
import { DemoScene } from './DemoScene';

/**
 * The whole integration, in five lines: initialize the framework, wait for the
 * pixel fonts, boot Phaser with the framework's recommended config.
 */
const ui = initializeUi({ theme: 'reliquary' });

ui.ready.then(() => {
  const game = new Phaser.Game(ui.gameConfig(480, 270, {
    parent: 'game',
    scene: [DemoScene],
  }));
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__uiDemoGame = game;
  }
});
