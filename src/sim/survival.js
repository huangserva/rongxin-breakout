/**
 * 玩家生存：生命与护盾、受伤结算、护盾回复、死亡。
 *
 * 规则：
 *   - 伤害先扣护盾，护盾扣完再扣生命；
 *   - 闪避的无敌时间内不受任何伤害（熔池的环境伤害除外）；
 *   - 4 秒没受伤后护盾以每秒 12 的速度回复，生命不自动回复；
 *   - 生命归零进入死亡状态，之后不再接受伤害。
 *   - 「强化护盾」「应急回路」两个升级会改护盾上限与回复等待时间，随 mods 传进来。
 *
 * 纯数据 + 纯函数：状态直接放在逻辑层的 player 对象上，这里只提供结算函数。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';
import { NO_MODS } from './upgrades.js';

const S = CONFIG.survival;

/**
 * 把生存相关的字段装到玩家对象上（创建与重开时调用）
 * @param {boolean} [god] 调试用的无敌
 * @param {object} [mods] 升级修正系数（computeMods 的结果）；缺省为没有升级
 */
export function initSurvival(player, god = false, mods = NO_MODS) {
  player.hp = S.hp;
  player.maxHp = S.hp;
  player.maxShield = S.shield + mods.shieldBonus;
  player.shield = player.maxShield;
  /** 护盾开始回复前的等待时间（秒）；应急回路会缩短它 */
  player.shieldRegenDelay = mods.regenDelay;
  /** 距离上次受伤过了多久（秒）；初始视为很久没受伤 */
  player.sinceHurt = Infinity;
  player.dead = false;
  player.deadTime = 0;
  /** 调试用的无敌开关（?god=1） */
  player.god = god === true;
  /** 演出保护：Boss 登场 / 转阶段 / 击败演出期间为 true，期间任何来源的伤害都不结算 */
  player.immune = false;
  return player;
}

/**
 * 对玩家造成伤害。
 *
 * @param {object} player 逻辑层的玩家对象
 * @param {number} amount 伤害值
 * @param {number} fromX 伤害来源 x（表现层画方向指示用）
 * @param {number} fromZ 伤害来源 z
 * @param {string} source 伤害来源类型：'bite' | 'bolt' | 'blast' | 'charge' | 'lava'
 * @param {object} events 事件队列
 * @param {boolean} [force] 无视闪避无敌（环境伤害：熔池）
 * @returns {boolean} 是否真的扣了血（无敌 / 死亡 / 闪避无敌时为 false）
 */
export function damagePlayer(player, amount, fromX, fromZ, source, events, force = false) {
  if (player.dead || player.god || player.immune || (player.invulnerable && !force)) return false;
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
  if (player.sinceHurt >= player.shieldRegenDelay && player.shield < player.maxShield) {
    player.shield = Math.min(player.maxShield, player.shield + S.shieldRegenRate * h);
  }
}

/**
 * 回复护盾（回收协议：每次击杀回一点），不会超过上限。
 * @returns {number} 实际回复了多少
 */
export function restoreShield(player, amount) {
  if (player.dead || !(amount > 0)) return 0;
  const before = player.shield;
  player.shield = Math.min(player.maxShield, player.shield + amount);
  return player.shield - before;
}

/**
 * 护盾上限提高时把当前护盾也补上同样的量（强化护盾：上限 +25）。
 * @returns {number} 实际加了多少
 */
export function raiseShieldCap(player, amount) {
  player.maxShield += amount;
  player.shield = Math.min(player.maxShield, player.shield + amount);
  return amount;
}
