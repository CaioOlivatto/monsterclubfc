// Silhueta do corpo com as partes machucadas coloridas. De frente: a direita dele fica à esquerda de quem olha.
import type { Wounds } from "../sim/types.ts";
import { worstZone, woundColor, ZONE_NAME, ZONES } from "./wounds.ts";

const SHAPE = {
  face: <circle cx="20" cy="8" r="7" />,
  body: <rect x="11.5" y="17" width="17" height="21" rx="5" />,
  armR: <rect x="3.5" y="18" width="6.5" height="23" rx="3.2" />,
  armL: <rect x="30" y="18" width="6.5" height="23" rx="3.2" />,
  legR: <rect x="11.5" y="39.5" width="7.8" height="24" rx="3.6" />,
  legL: <rect x="20.7" y="39.5" width="7.8" height="24" rx="3.6" />,
};

/** Com `k`, o Hud pinta a cada quadro; com `wounds`, é um retrato parado. */
export function BodyMap({
  k,
  wounds,
  className = "",
}: {
  k?: string;
  wounds?: Wounds;
  className?: string;
}) {
  const worst = worstZone(wounds);
  return (
    <svg
      viewBox="0 0 40 65"
      className={`shrink-0 ${className}`}
      role="img"
      aria-label={worst ? `Mais machucado ${ZONE_NAME[worst]}` : "Partes machucadas do corpo"}
    >
      {ZONES.map((z) => (
        <g
          key={z}
          data-h={k && `${k}W${z}`}
          fill={woundColor(wounds?.[z] ?? 0)}
          stroke="#020617"
          strokeWidth="1.4"
        >
          {SHAPE[z]}
        </g>
      ))}
    </svg>
  );
}
