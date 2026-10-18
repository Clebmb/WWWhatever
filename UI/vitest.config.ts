import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Phaser resolves through its own `exports` map now (`dist/phaser.esm.js`
    // for an import), so no alias is needed. The old one pointed at that same
    // file by a DEEP path, which Phaser 4's `exports` refuses, so it only ever
    // helped by accident and broke every test that touched the input controller.
  },
});
