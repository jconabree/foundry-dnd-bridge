import { Bridge } from './bridge.js';
import { guard } from './guard.js';
import { registerSettings } from './settings.js';

const bridge = new Bridge();

Hooks.once(
    'init',
    guard(() => registerSettings({ onChange: guard(() => bridge.restart()) })),
);
Hooks.once(
    'ready',
    guard(() => bridge.updateRole()),
);
Hooks.on(
    'userConnected',
    guard(() => bridge.updateRole()),
);
Hooks.on(
    'updateUser',
    guard(() => bridge.updateRole()),
);
