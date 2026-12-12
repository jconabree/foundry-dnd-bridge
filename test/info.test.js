import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { info } from '../scripts/info.js';

const originalGame = globalThis.game;
afterEach(() => {
    globalThis.game = originalGame;
});

test('info reports generation, build, system, module version, user and the GM users', () => {
    globalThis.game = {
        release: { generation: 14, build: 367 },
        system: { id: 'dnd5e', version: '5.3.3' },
        modules: { get: (id) => (id === 'foundry-dnd-bridge' ? { version: '1.0.0' } : undefined) },
        user: { id: 'u1' },
        users: [
            { id: 'gm', isGM: true },
            { id: 'p1', isGM: false },
            { id: 'u1', isGM: true },
        ],
    };
    assert.deepEqual(info(), {
        generation: 14,
        build: '367',
        system: 'dnd5e',
        systemVersion: '5.3.3',
        module: '1.0.0',
        userId: 'u1',
        gmUserIds: ['gm', 'u1'],
    });
});
