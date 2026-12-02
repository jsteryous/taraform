// An on/off pill. `color` tints it when on (a status's colour); otherwise the accent.
export default function Chip({ active, label, color, onChange }) {
  const style = active && color ? { background: `${color}22`, borderColor: color, color } : undefined;
  return (
    <button type="button" className={`ws-chip${active ? ' active' : ''}`} style={style} onClick={onChange} aria-pressed={active}>
      {active ? '✓ ' : ''}{label}
    </button>
  );
}
