import React from 'react';

export interface OpticalProductArtProps {
  name: string;
  sku?: string;
  domain: string;
  frameShape?: string | null;
  frameType?: string | null;
  frameColor?: string | null;
  brand?: string | null;
}

function resolveColorHex(text: string): { stroke: string; accent: string; tortoise?: boolean } {
  const s = text.toLowerCase();
  if (s.includes('tortoise') || s.includes('havana') || s.includes('brown')) {
    return { stroke: '#6B3410', accent: '#B45309', tortoise: true };
  }
  if (s.includes('navy') || s.includes('blue')) {
    return { stroke: '#1E3A8A', accent: '#3B82F6' };
  }
  if (s.includes('burgundy') || s.includes('crimson') || s.includes('red') || s.includes('rose')) {
    return { stroke: '#881337', accent: '#E11D48' };
  }
  if (s.includes('silver') || s.includes('titanium') || s.includes('gunmetal') || s.includes('grey') || s.includes('gray')) {
    return { stroke: '#475569', accent: '#94A3B8' };
  }
  if (s.includes('gold')) {
    return { stroke: '#854D0E', accent: '#CA8A04' };
  }
  return { stroke: '#111827', accent: '#374151' };
}

export const OpticalProductArt: React.FC<OpticalProductArtProps> = ({
  name,
  sku = '',
  domain,
  frameShape,
  frameType,
  frameColor,
  brand,
}) => {
  const hay = `${name} ${sku} ${frameShape || ''} ${frameColor || ''} ${brand || ''}`.toLowerCase();
  const col = resolveColorHex(`${frameColor || ''} ${name}`);

  // Lenses
  if (domain === 'OPTICAL_LENS') {
    const isBlue = hay.includes('blue');
    const isProg = hay.includes('progressive') || hay.includes('freeform');
    const tint = isBlue ? '#DBEAFE' : isProg ? '#EDE9FE' : '#E0F2FE';
    const ring = isBlue ? '#2563EB' : isProg ? '#6D28D9' : '#0284C7';
    return (
      <div className="h-24 w-full flex items-center justify-center bg-white select-none" aria-hidden="true">
        <svg viewBox="0 0 140 88" className="h-20 w-32">
          <defs>
            <radialGradient id={`lens-${sku || 'sv'}`} cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="65%" stopColor={tint} />
              <stop offset="100%" stopColor={ring} stopOpacity="0.28" />
            </radialGradient>
          </defs>
          {/* Back Lens Blank */}
          <ellipse cx="80" cy="44" rx="34" ry="30" fill={`url(#lens-${sku || 'sv'})`} stroke={ring} strokeOpacity="0.45" strokeWidth="1.2" />
          {/* Front Lens Blank */}
          <circle cx="56" cy="44" r="30" fill={`url(#lens-${sku || 'sv'})`} stroke={ring} strokeWidth="1.5" />
          {/* Specular AR Coating Reflection */}
          <path d="M36 32 Q46 21 60 26" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" opacity="0.9" />
          <path d="M40 38 Q48 31 58 34" fill="none" stroke={ring} strokeOpacity="0.35" strokeWidth="1.4" strokeLinecap="round" />
          {isProg && (
            <path d="M44 56 Q56 50 68 56" fill="none" stroke={ring} strokeDasharray="2 2" strokeWidth="1.2" opacity="0.6" />
          )}
        </svg>
      </div>
    );
  }

  // Contact Lenses
  if (domain === 'OPTICAL_CONTACT') {
    return (
      <div className="h-24 w-full flex items-center justify-center bg-white select-none" aria-hidden="true">
        <svg viewBox="0 0 140 88" className="h-20 w-32">
          <g transform="translate(18, 14)">
            <polygon points="0,10 18,2 104,2 86,10" fill="#EFF6FF" stroke="#93C5FD" strokeWidth="0.8" />
            <rect x="0" y="10" width="86" height="50" rx="4" fill="#1D4ED8" />
            <polygon points="86,10 104,2 104,50 86,60" fill="#1E3A8A" />
            <rect x="6" y="18" width="74" height="22" rx="2.5" fill="#FFFFFF" />
            <text x="43" y="29" textAnchor="middle" fill="#1E3A8A" fontSize="8" fontWeight="800" fontFamily="Inter, system-ui, sans-serif">
              DAILIES
            </text>
            <text x="43" y="37" textAnchor="middle" fill="#64748B" fontSize="5.8" fontWeight="600" fontFamily="Inter, system-ui, sans-serif">
              30 CONTACT LENSES
            </text>
            <circle cx="72" cy="50" r="6" fill="#60A5FA" opacity="0.85" />
          </g>
        </svg>
      </div>
    );
  }

  // Optical Services & Care Accessories
  if (domain === 'OPTICAL_ACCESSORIES' || hay.includes('srv') || hay.includes('service') || hay.includes('clean')) {
    const isService = hay.includes('adjust') || hay.includes('clean') || hay.includes('srv');
    return (
      <div className="h-24 w-full flex items-center justify-center bg-white select-none" aria-hidden="true">
        <svg viewBox="0 0 140 88" className="h-20 w-32">
          {isService ? (
            <g transform="translate(26, 12)">
              <circle cx="44" cy="32" r="28" fill="#EFF6FF" stroke="#BFDBFE" strokeWidth="1.5" />
              <path
                d="M30 44 L52 22 M36 20 A10 10 0 0 0 50 34 M56 46 L42 32"
                stroke="#1D4ED8"
                strokeWidth="4"
                strokeLinecap="round"
                fill="none"
              />
              <circle cx="30" cy="44" r="3" fill="#C8102E" />
            </g>
          ) : (
            <g transform="translate(30, 12)">
              {/* Spray Bottle */}
              <rect x="26" y="4" width="12" height="10" rx="2" fill="#0F172A" />
              <rect x="20" y="14" width="24" height="46" rx="5" fill="#0284C7" />
              <rect x="22" y="24" width="20" height="20" rx="2" fill="#FFFFFF" />
              <text x="32" y="36" textAnchor="middle" fill="#0369A1" fontSize="6.2" fontWeight="800">
                CARE
              </text>
              {/* Microfiber Cloth */}
              <path d="M50 34 L76 26 L82 54 L54 60 Z" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="1" />
            </g>
          )}
        </svg>
      </div>
    );
  }

  // Sunglasses & Frames (Clean Isolated Studio Eyewear Silhouette)
  const isSunglasses = domain === 'OPTICAL_SUNGLASSES' || hay.includes('sunglass') || hay.includes('aviator') || hay.includes('polarized');
  const isAviator = hay.includes('aviator') || hay.includes('navigator');
  const isCatEye = hay.includes('cat-eye') || hay.includes('prada');
  const isRimless = frameType === 'RIMLESS' || hay.includes('rimless');
  const isHalfRim = frameType === 'HALF_RIM' || hay.includes('half-rim');

  const lensFill = isSunglasses
    ? hay.includes('burgundy') || hay.includes('prada')
      ? '#4C1D24'
      : hay.includes('g-15') || hay.includes('armani')
      ? '#3F4E44'
      : '#1F2937'
    : '#F8FAFC';

  const lensOpacity = isSunglasses ? 0.92 : 0.72;

  return (
    <div className="h-24 w-full flex items-center justify-center bg-white select-none" aria-hidden="true">
      <svg viewBox="0 0 160 88" className="h-21 w-36">
        {/* Background temples in soft 3/4 depth */}
        <path d="M22 36 L44 26" stroke={col.stroke} strokeWidth="2.8" strokeLinecap="round" opacity="0.5" />
        <path d="M138 36 L118 26" stroke={col.stroke} strokeWidth="2.8" strokeLinecap="round" opacity="0.5" />

        {isAviator ? (
          <>
            {/* Double Bridge */}
            <path d="M62 28 Q80 25 98 28" fill="none" stroke={col.stroke} strokeWidth="2.2" />
            <path d="M68 35 Q80 31 92 35" fill="none" stroke={col.stroke} strokeWidth="2" />
            {/* Left & Right Aviator Teardrop Lenses */}
            <path
              d="M22 33 Q42 27 64 33 Q67 56 50 61 Q27 62 22 33 Z"
              fill={lensFill}
              fillOpacity={lensOpacity}
              stroke={col.stroke}
              strokeWidth="2.5"
            />
            <path
              d="M96 33 Q118 27 138 33 Q133 62 110 61 Q93 56 96 33 Z"
              fill={lensFill}
              fillOpacity={lensOpacity}
              stroke={col.stroke}
              strokeWidth="2.5"
            />
          </>
        ) : isCatEye ? (
          <>
            <path d="M68 37 Q80 34 92 37" fill="none" stroke={col.stroke} strokeWidth="3.5" />
            <path
              d="M18 28 Q46 27 69 36 Q66 58 44 58 Q23 55 18 28 Z"
              fill={lensFill}
              fillOpacity={lensOpacity}
              stroke={col.stroke}
              strokeWidth="4.2"
              strokeLinejoin="round"
            />
            <path
              d="M91 36 Q114 27 142 28 Q137 55 116 58 Q94 58 91 36 Z"
              fill={lensFill}
              fillOpacity={lensOpacity}
              stroke={col.stroke}
              strokeWidth="4.2"
              strokeLinejoin="round"
            />
          </>
        ) : isRimless ? (
          <>
            <path d="M70 38 Q80 35 90 38" fill="none" stroke={col.accent} strokeWidth="2.4" />
            <rect x="24" y="30" width="46" height="27" rx="6" fill={lensFill} fillOpacity={0.78} stroke={col.accent} strokeWidth="1.2" />
            <rect x="90" y="30" width="46" height="27" rx="6" fill={lensFill} fillOpacity={0.78} stroke={col.accent} strokeWidth="1.2" />
            {/* Bridge & Hinge Pins */}
            <circle cx="28" cy="36" r="1.6" fill={col.stroke} />
            <circle cx="66" cy="36" r="1.6" fill={col.stroke} />
            <circle cx="94" cy="36" r="1.6" fill={col.stroke} />
            <circle cx="132" cy="36" r="1.6" fill={col.stroke} />
          </>
        ) : isHalfRim ? (
          <>
            <path d="M70 37 Q80 34 90 37" fill="none" stroke={col.stroke} strokeWidth="2.6" />
            <rect x="22" y="30" width="48" height="27" rx="6" fill={lensFill} fillOpacity={lensOpacity} stroke="#CBD5E1" strokeWidth="1" />
            <rect x="90" y="30" width="48" height="27" rx="6" fill={lensFill} fillOpacity={lensOpacity} stroke="#CBD5E1" strokeWidth="1" />
            <path d="M21 37 Q22 29 46 29 Q70 29 70 37" fill="none" stroke={col.stroke} strokeWidth="3.5" strokeLinecap="round" />
            <path d="M90 37 Q90 29 114 29 Q138 29 139 37" fill="none" stroke={col.stroke} strokeWidth="3.5" strokeLinecap="round" />
          </>
        ) : (
          <>
            {/* Classic Full-Rim Acetate / Rectangular Frame */}
            <path d="M69 36 Q80 33 91 36" fill="none" stroke={col.stroke} strokeWidth="3.6" />
            <rect
              x="21"
              y="28"
              width="49"
              height="30"
              rx="8"
              fill={lensFill}
              fillOpacity={lensOpacity}
              stroke={col.stroke}
              strokeWidth={col.tortoise ? '4.4' : '4'}
            />
            <rect
              x="90"
              y="28"
              width="49"
              height="30"
              rx="8"
              fill={lensFill}
              fillOpacity={lensOpacity}
              stroke={col.stroke}
              strokeWidth={col.tortoise ? '4.4' : '4'}
            />
            {col.tortoise && (
              <>
                <circle cx="28" cy="34" r="1.8" fill={col.accent} opacity="0.85" />
                <circle cx="132" cy="34" r="1.8" fill={col.accent} opacity="0.85" />
              </>
            )}
          </>
        )}

        {/* Specular Lens Sheen */}
        <path d="M31 35 L42 46" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" opacity={isSunglasses ? '0.28' : '0.85'} />
        <path d="M100 35 L111 46" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" opacity={isSunglasses ? '0.28' : '0.85'} />
      </svg>
    </div>
  );
};
