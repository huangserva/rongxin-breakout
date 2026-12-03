import assert from 'node:assert/strict';
import test from 'node:test';
import { createTouchState, touchAimAssist } from '../src/input/touchControls.js';
import { createGame } from '../src/sim/game.js';
import { FIXED_DT } from '../src/sim/config.js';

test('浮动摇杆等比例输入，超出半径时保持全速', () => {
  const touch = createTouchState({ radius: 50 });
  touch.start(7, 80, 190, 'move');
  touch.move(7, 95, 170);
  assert.equal(touch.sample().moveX, 0.3);
  assert.equal(touch.sample().moveZ, 0.4);
  touch.move(7, 110, 150);
  assert.deepEqual(touch.joystick(), { x: 80, y: 190, dx: 30, dy: -40 });
  touch.move(7, 140, 110);
  assert.equal(Math.hypot(touch.sample().moveX, touch.sample().moveZ), 1);
});

test('移动、转向、开火各有独立触点并能单独释放', () => {
  const touch = createTouchState({ sensitivity: 0.01 });
  touch.start(1, 10, 90, 'move');
  touch.start(2, 520, 70, 'look');
  touch.start(3, 600, 90, 'fire');
  touch.move(1, 10, 34);
  touch.move(2, 530, 72);
  touch.move(3, 700, 90);
  const input = touch.sample();
  assert.equal(input.moveZ, 1);
  assert.equal(input.aimYaw, -0.1);
  assert.equal(input.aimPitch, -0.02);
  assert.equal(input.fire, true);
  touch.end(2);
  touch.move(3, 701, 90);
  assert.equal(touch.sample().aimYaw, -0.11);
  touch.end(1);
  assert.equal(touch.sample().moveZ, 0);
  assert.equal(touch.sample().fire, true);
  touch.end(3);
  assert.equal(touch.sample().fire, false);
});

test('瞄准跟随按住状态，换弹与闪避只采样一次，暂停会清空触点', () => {
  const touch = createTouchState();
  touch.start(1, 0, 0, 'aim');
  touch.start(2, 0, 0, 'dodge');
  touch.start(3, 0, 0, 'reload');
  touch.end(3);
  const first = touch.sample();
  assert.equal(first.aim, true);
  assert.equal(first.dodge, true);
  assert.equal(first.reload, true);
  const second = touch.sample();
  assert.equal(second.dodge, false);
  assert.equal(second.reload, false);
  assert.equal(second.aim, true);
  touch.reset();
  assert.equal(touch.sample().aim, false);
});

test('触控辅助在六度之内降低灵敏度，遮挡和远离准星时无效', () => {
  const state = {
    player: { x: 0, z: 0, aimBlend: 0 },
    camera: { x: 0, y: 1, z: 0, tx: 0, ty: 1, tz: -1 },
    entities: [{ faction: 'enemy', alive: true, x: 0.4, y: 0, z: -10, height: 2 }],
  };
  assert.ok(touchAimAssist(state, [], 16 / 9));
  const wall = { type: 'box', minX: -1, maxX: 1, minZ: -6, maxZ: -5, y0: 0, y1: 3 };
  assert.equal(touchAimAssist(state, [wall], 16 / 9), null);
  state.entities[0].x = 2;
  assert.equal(touchAimAssist(state, [], 16 / 9), null);

  const touch = createTouchState({ sensitivity: 0.01, assist: () => ({ aimYaw: 0, aimPitch: 0 }) });
  touch.start(2, 50, 50, 'look');
  touch.move(2, 60, 50);
  assert.equal(touch.sample().aimYaw, -0.06);
  assert.equal(touch.sample().fire, false);
});

test('触控换枪和开火锁存，取消投雷不会误投', () => {
  const touch = createTouchState();
  touch.start(1, 0, 0, 'weapon');
  touch.end(1);
  touch.start(2, 0, 0, 'fire');
  touch.end(2);
  const tapped = touch.sample();
  assert.equal(tapped.weaponCycle, 1);
  assert.equal(tapped.firePressed, true);
  assert.equal(touch.sample().weaponCycle, 0);
  assert.equal(touch.sample().firePressed, false);

  const game = createGame();
  touch.start(3, 0, 0, 'grenade');
  game.step(FIXED_DT, touch.sample());
  assert.equal(game.getState().grenade.aiming, true);
  touch.reset();
  game.step(FIXED_DT, touch.sample());
  assert.equal(game.getState().grenade.aiming, false);
  assert.equal(game.getState().grenade.ready, true);

  touch.start(4, 0, 0, 'grenade');
  touch.end(4);
  game.step(FIXED_DT, touch.sample());
  assert.ok(game.getState().grenade.active);
});
