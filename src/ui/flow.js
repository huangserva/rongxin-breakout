const transitions = {
  loading: ['menu', 'playing'],
  menu: ['playing'],
  playing: ['paused', 'upgrade', 'death', 'victory'],
  paused: ['playing', 'menu'],
  upgrade: ['playing', 'paused'],
  death: ['playing', 'menu'],
  victory: ['playing', 'menu'],
};

export function createFlow(onChange = () => {}) {
  let state = 'loading';
  return {
    get state() { return state; },
    move(next) {
      if (!transitions[state].includes(next)) return false;
      const previous = state;
      state = next;
      onChange(next, previous);
      return true;
    },
    step(game, dt, input) {
      if (state !== 'playing') return false;
      game.step(dt, input);
      return true;
    },
  };
}
