import { describe, expect, it } from 'vitest';
import { playitSidecar } from './playit-container.js';

describe('playitSidecar', () => {
  it('joins the Minecraft container network with the secret', () => {
    expect(
      playitSidecar({
        secret: 's3cret-key',
        image: 'playit:2.1',
        minecraftContainer: 'craftctl-mc',
      }),
    ).toEqual({
      name: 'craftctl-mc-playit',
      image: 'playit:2.1',
      env: { SECRET_KEY: 's3cret-key' },
      networkOf: 'craftctl-mc',
    });
  });
});
