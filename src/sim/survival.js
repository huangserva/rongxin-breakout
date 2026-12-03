/**
 * 玩家生存：生命与护盾、受伤结算、护盾回复、死亡。
 *
 * 规则：
 *   - 伤害先扣护盾，护盾扣完再扣生命；
 *   - 闪避的无敌时间内不受任何伤害；
 *   - 4 秒没受伤后护盾以每秒 12 的速度回复，生命不自动回复；
 *   - 生命归零进入死亡状态，之后不再接受伤害。
 *
 * 纯数据 + 纯函数：状态直接放在逻辑层的 player 对象上，这里只提供结算函数。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';

const S = CONFIG.survival;

/** 把生存相关的字段装到玩家对象上（创建与重开时调用） */
export function initSurvival(player, god = false) {
  player.hp = S.hp;
  player.maxHp = S.hp;
  player.shield = S.shield;
  player.maxShield = S.shield;
  /** 距离上次受伤过了多久（秒）；初始视为很久没受伤 */
  player.sinceHurt = Infinity;
  player.dead = false;
  player.deadTime = 0;
  /** 调试用的无敌开关（?god=1） */
  player.god = god === true;
  return player;
}

/**
 * 对玩家造成伤害。
 *
 * @param {object} player 逻辑层的玩家对象
 * @param {number} amount 伤害值
 * @param {number} fromX 伤害来源 x（表现层画方向指示用）
 * @param {number} fromZ 伤害来源 z
 * @param {string} source 伤害来源类型：'bite' | 'bolt' | 'blast'
 * @param {object} events 事件队列
 * @returns {boolean} 是否真的扣了血（无敌 / 死亡 / 闪避无敌时为 false）
 */
export function damagePlayer(player, amount, fromX, fromZ, source, events) {
  if (player.dead || player.god || player.invulnerable) return false;
  if (!(amount > 0)) return false;

  const shieldBefore = player.shield;
  const hpBefore = player.hp; // [ui-audio]
  const shieldDamage = Math.min(player.shield, amount);
  const hpDamage = amount - shieldDamage;
  player.shield -= shieldDamage;
  player.hp = Math.max(0, player.hp - hpDamage);
  player.sinceHurt = 0;
  const shieldBroken = shieldBefore > 0 && player.shield <= 0;

  events.push(EVENT.HURT, {
    amount,
    shieldDamage,
    hpDamage,
    applied: shieldDamage + hpBefore - player.hp, // [ui-audio] 结算只统计实际生命与护盾损失。
    fromX,
    fromZ,
    source,
    shieldLeft: player.shield,
    hpLeft: player.hp,
    shieldBroken,
  });
  if (shieldBroken) events.push(EVENT.SHIELD_BREAK, { amount: hpDamage });

  if (player.hp <= 0) {
    player.dead = true;
    player.deadTime = 0;
    events.push(EVENT.PLAYER_DEAD, { x: player.x, z: player.z });
  }
  return true;
}

/** 推进护盾回复与死亡计时 */
export function stepSurvival(player, h) {
  if (player.dead) {
    player.deadTime += h;
    return;
  }
  player.sinceHurt += h;
  if (player.sinceHurt >= S.shieldRegenDelay && player.shield < player.maxShield) {
    player.shield = Math.min(player.maxShield, player.shield + S.shieldRegenRate * h);
  }
}
