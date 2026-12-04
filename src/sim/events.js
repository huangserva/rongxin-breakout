/**
 * 逻辑层事件队列。
 *
 * 每个逻辑步把发生的事（开火、命中、击毁、换弹、空仓、闪避、受伤……）按顺序推进来，
 * 表现层与音频层每帧调一次 drain() 取走并清空。之后所有特效和声音都由事件驱动，
 * 逻辑层自己不知道有特效和声音这回事。
 *
 * 事件只是「发生了什么 + 在哪里 + 多少」，不含任何表现用的参数（颜色、时长、贴图），
 * 那些由表现层自己决定。
 *
 * 确定性：事件内容只来自逻辑状态，不引入任何随机源。
 */

/** 事件类型常量。表现层按这些字符串分发。 */
export const EVENT = Object.freeze({
  /** 开火一发：{ weaponId, muzzle, dir, spreadDeg, coneDeg, hit, pellets, pierce } */
  FIRE: 'fire',
  /** 子弹命中：{ surface, point, normal, colliderId, entityId, kind, weaponId, pellet, blocked }（blocked = 被能量盾挡下） */
  HIT: 'hit',
  /** 对实体造成伤害：{ entityId, amount, point, hpLeft, killed, weaponId, crit }（crit = 弱点扫描暴击） */
  DAMAGE: 'damage',
  /** 实体被击毁：{ entityId, kind, point, x, z, cause }（cause：shot 玩家击毁 / blast 爆炸波及 / self 自爆） */
  DESTROY: 'destroy',
  /** 实体重生：{ entityId } */
  SPAWN: 'spawn',
  /** 敌人出生：{ entityId, kind, x, z } */
  ENEMY_SPAWN: 'enemySpawn',
  /** 敌人攻击前摇开始：{ entityId, kind, x, z, duration }（工蜂眼部变亮） */
  ENEMY_WINDUP: 'enemyWindup',
  /** 工蜂撕咬出手：{ entityId, kind, x, z, hit, dirX, dirZ } */
  ENEMY_ATTACK: 'enemyAttack',
  /** 炮手预警线亮起：{ entityId, fromX, fromY, fromZ, toX, toY, toZ, duration } */
  ENEMY_TELEGRAPH: 'enemyTelegraph',
  /** 炮手开火：{ entityId, boltId, x, y, z, dirX, dirY, dirZ } */
  ENEMY_FIRE: 'enemyFire',
  /** 滚雷进入自爆闪烁：{ entityId, x, z, duration } */
  ENEMY_ARM: 'enemyArm',
  /** 能量弹命中：{ boltId, surface, point, normal }（surface：world / ground / player） */
  BOLT_HIT: 'boltHit',
  /** 能量弹飞满寿命消失：{ boltId, x, y, z } */
  BOLT_EXPIRE: 'boltExpire',
  /** 爆炸：{ x, y, z, radius, cause } */
  EXPLOSION: 'explosion',
  /** 护盾被打破：{ amount } */
  SHIELD_BREAK: 'shieldBreak',
  /** 玩家机体损毁：{ x, z } */
  PLAYER_DEAD: 'playerDead',
  /** 从区域出生点重新开始：{} */
  RESTART: 'restart',
  /** 开始换弹：{ weaponId, duration } */
  RELOAD_START: 'reloadStart',
  /** 换弹完成：{ weaponId, magazineSize } */
  RELOAD_END: 'reloadEnd',
  /** 换弹被打断（换枪）：{ weaponId } */
  RELOAD_CANCEL: 'reloadCancel',
  /** 空仓扣扳机：{ weaponId } */
  DRY_FIRE: 'dryFire',
  /** 开始蓄力：{ weaponId, duration } */
  CHARGE_START: 'chargeStart',
  /** 蓄满：{ weaponId } */
  CHARGE_FULL: 'chargeFull',
  /** 蓄力被取消（松手时未蓄满 / 换枪 / 换弹）：{ weaponId, reason } */
  CHARGE_CANCEL: 'chargeCancel',
  /** 开始换枪（收枪）：{ from, to, duration } */
  WEAPON_SWITCH_START: 'weaponSwitchStart',
  /** 换枪完成（举枪到位）：{ weaponId } */
  WEAPON_SWITCH_END: 'weaponSwitchEnd',
  /** 脉冲雷出手：{ grenadeId, x, y, z, vx, vy, vz } */
  GRENADE_THROW: 'grenadeThrow',
  /** 脉冲雷碰到地面 / 墙 / 敌人，开始起爆倒计时：{ grenadeId, x, y, z, surface, normal, fuse } */
  GRENADE_LAND: 'grenadeLand',
  /** 脉冲雷起爆：{ grenadeId, x, y, z, radius, stunned: [entityId], hit: [entityId] } */
  GRENADE_EXPLODE: 'grenadeExplode',
  /** 脉冲雷冷却走完：{} */
  GRENADE_READY: 'grenadeReady',
  /** 冷却没好时按了 Q：{} */
  GRENADE_DENIED: 'grenadeDenied',
  /** 敌人被眩晕：{ entityId, duration } */
  ENEMY_STUN: 'enemyStun',
  /** 掉落物出现：{ pickupId, kind, x, y, z, lifetime } */
  PICKUP_DROP: 'pickupDrop',
  /** 掉落物被拾取：{ pickupId, kind, x, y, z, amount } */
  PICKUP_COLLECT: 'pickupCollect',
  /** 掉落物到时间消失：{ pickupId, kind, x, y, z } */
  PICKUP_EXPIRE: 'pickupExpire',
  /** 开始闪避：{ dirX, dirZ } */
  DODGE: 'dodge',
  /** 玩家受伤：{ amount, shieldDamage, hpDamage, fromX, fromZ, source, shieldLeft, hpLeft, shieldBroken } */
  HURT: 'hurt',

  // ── 步骤 6：波次、区域推进、精英敌人、局内升级 ──
  /** 一波开始：{ zone, zoneName, wave, total, count, counts, points: [{x, z}] }（wave 从 1 起） */
  WAVE_START: 'waveStart',
  /** 一波清空：{ zone, zoneName, wave, total, last }（last = 这是本区最后一波） */
  WAVE_CLEARED: 'waveCleared',
  /** 升级三选一出现：{ options: [{ id, name, desc, level, maxLevel }] } */
  UPGRADE_OFFER: 'upgradeOffer',
  /** 选定一个升级：{ id, name, level, index } */
  UPGRADE_PICKED: 'upgradePicked',
  /** 闸门开启：{ gateId, x, z, zone, nextZone, nextZoneName } */
  GATE_OPEN: 'gateOpen',
  /** 闸门关闭：{ gateId, x, z } */
  GATE_CLOSE: 'gateClose',
  /** 玩家进入一个新区域：{ zone, zoneName } */
  ZONE_ENTER: 'zoneEnter',
  /** 熔池灼烧结算一次：{ amount, x, z, shieldLeft, hpLeft } */
  LAVA_BURN: 'lavaBurn',
  /** 通关：{ zone } */
  VICTORY: 'victory',
  /** 子弹 / 轨道炮被盾卫的能量盾挡下：{ entityId, weaponId, point, normal, dirX, dirY, dirZ } */
  SHIELD_BLOCK: 'shieldBlock',
  /** 盾卫开始蓄力冲撞：{ entityId, x, z, dirX, dirZ, length, duration }（length = 预警带长度，撞墙截断） */
  GUARD_WINDUP: 'guardWindup',
  /** 盾卫冲出去：{ entityId, x, z, dirX, dirZ } */
  GUARD_CHARGE: 'guardCharge',
  /** 盾卫冲撞结束：{ entityId, x, z, reason }（reason：distance 跑满 / wall 撞墙 / player 撞到玩家） */
  GUARD_CHARGE_END: 'guardChargeEnd',
  /** 盾卫撞墙：{ entityId, x, z, dirX, dirZ } */
  GUARD_WALL_HIT: 'guardWallHit',
  /** 盾卫撞到玩家：{ entityId, x, z, dirX, dirZ, damage, blocked }（blocked = 玩家处于无敌时间） */
  GUARD_PLAYER_HIT: 'guardPlayerHit',
  /** 爆裂弹头小爆炸：{ x, y, z, radius, damage } */
  WARHEAD_BLAST: 'warheadBlast',
  /** 玩家被击退：{ x, z, dirX, dirZ, distance, duration } */
  PLAYER_KNOCKBACK: 'playerKnockback',

  // ── 步骤 7：C 区 Boss「掘心者」 ──
  /**
   * Boss 登场开始：{ x, z, duration, skip }（skip = ?bossintro=0 跳过演出）
   * 表现层：闸门重响 → 灯光暗下 → 井口盖板打开、橙光与蒸汽 → Boss 升起 → 仰拍推近 → 咆哮 → 镜头还给玩家
   */
  BOSS_INTRO_START: 'bossIntroStart',
  /** Boss 升起过程中：{ x, z, progress }（progress 0..1） */
  BOSS_RISE: 'bossRise',
  /** Boss 咆哮：{ x, z, strength }（登场、转阶段、击败前各一次；表现层做震屏 + 冲击波圆环） */
  BOSS_ROAR: 'bossRoar',
  /** 登场演出结束、镜头还给玩家：{ x, z } */
  BOSS_INTRO_END: 'bossIntroEnd',
  /** 招式前摇开始：{ moveId, x, z, yaw, duration, shape, ... }（shape 见 boss.js 的预警形状） */
  BOSS_MOVE_WINDUP: 'bossMoveWindup',
  /** 脉冲雷把当前前摇延长：{ moveId, extra, duration } */
  BOSS_WINDUP_EXTEND: 'bossWindupExtend',
  /** 前摇结束、招式出手：{ moveId, x, z, yaw } */
  BOSS_MOVE_START: 'bossMoveStart',
  /** 招式执行完毕、进入收招：{ moveId, x, z } */
  BOSS_MOVE_END: 'bossMoveEnd',
  /** 扇形弹幕打出一排：{ row, rows, count, x, z, yaw, arcDeg } */
  BOSS_BARRAGE_ROW: 'bossBarrageRow',
  /** 钻头冲撞命中玩家：{ x, z, dirX, dirZ, damage, blocked }（blocked = 闪避无敌） */
  BOSS_CHARGE_HIT: 'bossChargeHit',
  /** 钻头冲撞撞上柱子：{ pillarId, x, z, dirX, dirZ, stun } */
  BOSS_PILLAR_HIT: 'bossPillarHit',
  /** 柱子被撞毁：{ pillarId, x, z, dirX, dirZ }（表现层切到残骸形态 + 碎石 + 尘云） */
  PILLAR_DESTROYED: 'pillarDestroyed',
  /** 钻头冲撞撞墙：{ x, z, dirX, dirZ, stun } */
  BOSS_WALL_HIT: 'bossWallHit',
  /** Boss 进入眩晕：{ x, z, duration, cause }（cause：pillar / wall） */
  BOSS_STUN: 'bossStun',
  /** Boss 眩晕结束：{} */
  BOSS_STUN_END: 'bossStunEnd',
  /** 震地砸下：{ x, z, radius, damage, hit }（hit = 玩家是否在圈内） */
  BOSS_SLAM: 'bossSlam',
  /** 熔流预警圈出现：{ hazardId, x, z, radius, delay } */
  BOSS_ERUPTION_WARN: 'bossEruptionWarn',
  /** 熔柱喷出：{ hazardId, x, z, radius, damage, hit } */
  BOSS_ERUPTION: 'bossEruption',
  /** 灼烧区结算一次：{ hazardId, x, z, amount, shieldLeft, hpLeft } */
  BOSS_BURN: 'bossBurn',
  /** 召唤：{ x, z, points: [{x, z}], drones, rollers, skipped }（skipped = 场上小怪太多） */
  BOSS_SUMMON: 'bossSummon',
  /** 回旋光束开始：{ x, z, angle, dir, sweepDeg, duration }（dir = +1 顺时针 / -1 逆时针） */
  BOSS_BEAM_START: 'bossBeamStart',
  /** 回旋光束扫过柱子：{ pillarId, x, z } */
  BOSS_BEAM_PILLAR: 'bossBeamPillar',
  /** 回旋光束结束：{} */
  BOSS_BEAM_END: 'bossBeamEnd',
  /** 命中 Boss：{ part, multiplier, amount, x, y, z }（part：core / drill / body；表现层画弱点黄字 / 钻头灰字） */
  BOSS_PART_HIT: 'bossPartHit',
  /** 转阶段开始：{ phase, x, z, duration }（无敌 + 演出；phase 是即将进入的阶段 2 / 3） */
  BOSS_PHASE_SHIFT: 'bossPhaseShift',
  BOSS_PHASE: 'bossPhase',
  /** 转阶段结束：{ phase } */
  BOSS_PHASE_SHIFT_END: 'bossPhaseShiftEnd',
  /** 击败：连续小爆炸开始：{ x, z, duration } */
  BOSS_DEFEAT: 'bossDefeat',
  BOSS_DEFEATED: 'bossDefeated',
  /** 击败：一次小爆炸：{ x, y, z } */
  BOSS_DEFEAT_BLAST: 'bossDefeatBlast',
  /** 击败：大爆炸 + 时间放慢 + 下沉：{ x, z, slowmoScale, slowmoRealTime } */
  BOSS_DEFEAT_BLAST_BIG: 'bossDefeatBlastBig',
  /** 击败演出结束：{ x, z } */
  BOSS_DEFEAT_END: 'bossDefeatEnd',
});

const EMPTY = Object.freeze([]);

export function createEventQueue() {
  /** @type {Array<object>} */
  let events = [];

  return {
    /**
     * 记录一个事件。
     * @param {string} type EVENT 里的常量
     * @param {object} [data] 事件数据；会被浅拷贝进事件对象
     */
    push(type, data) {
      const event = data ? { type, ...data } : { type };
      events.push(event);
      return event;
    },

    /**
     * 取走当前积攒的全部事件并清空。
     * 没有事件时返回同一个冻结的空数组，避免每帧分配。
     */
    drain() {
      if (events.length === 0) return EMPTY;
      const out = events;
      events = [];
      return out;
    },

    /** 当前积攒了多少事件（不清空；测试与调试用） */
    get length() {
      return events.length;
    },

    /** 丢弃全部事件（切换场景、重置时用） */
    clear() {
      events = [];
    },
  };
}
