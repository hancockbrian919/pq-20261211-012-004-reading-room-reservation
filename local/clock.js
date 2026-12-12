// Controllable clock for deterministic slot timing in tests and the browser
// acceptance run. The returned function behaves like `() => new Date()` and
// additionally exposes `set`/`advance` so a scenario can move virtual time.
export function manualClock(start = Date.UTC(2026, 11, 11, 12, 0, 0)) {
  let current = start;
  const clock = () => new Date(current);
  clock.set = value => {
    current = typeof value === 'number' ? value : Date.parse(value);
    return clock();
  };
  clock.advance = milliseconds => {
    current += milliseconds;
    return clock();
  };
  clock.now = () => current;
  return clock;
}
