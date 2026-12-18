import React, { useState } from 'react';

export interface MedicinePackageArtProps {
  name: string;
  brand?: string | null;
  categoryName?: string | null;
  categoryDomain?: string | null;
  issueUom?: string;
  sku?: string;
  imageUrl?: string | null;
}

type Palette = {
  main: string;
  dark: string;
  light: string;
  accent: string;
  label: string;
  badge: string;
  shape: 'BOX' | 'DROPPER' | 'BOTTLE' | 'OINTMENT';
};

function resolvePackaging(props: MedicinePackageArtProps): Palette {
  const haystack = `${props.name} ${props.brand || ''} ${props.categoryName || ''} ${props.sku || ''} ${props.issueUom || ''}`.toLowerCase();

  if (haystack.includes('ointment') || haystack.includes('erythromycin') || haystack.includes('gel')) {
    return {
      main: '#1D4ED8',
      dark: '#1E3A8A',
      light: '#EFF6FF',
      accent: '#60A5FA',
      label: props.brand || 'Eye Oint',
      badge: '3.5g',
      shape: 'OINTMENT',
    };
  }
  if (haystack.includes('panadol') || haystack.includes('paracetamol') || haystack.includes('acetaminophen')) {
    return {
      main: '#1D4ED8',
      dark: '#1E40AF',
      light: '#EFF6FF',
      accent: '#3B82F6',
      label: props.brand || 'Paracetamol',
      badge: '500mg',
      shape: 'BOX',
    };
  }
  if (haystack.includes('amoxicillin')) {
    return {
      main: '#DC2626',
      dark: '#991B1B',
      light: '#FEF2F2',
      accent: '#EF4444',
      label: props.brand || 'Amoxil',
      badge: '500mg',
      shape: 'BOX',
    };
  }
  if (haystack.includes('ciprofloxacin') || haystack.includes('moxifloxacin') || haystack.includes('antibiotic')) {
    const isDrop = haystack.includes('drop') || haystack.includes('vial') || haystack.includes('moxifloxacin');
    return {
      main: '#0284C7',
      dark: '#0369A1',
      light: '#F0F9FF',
      accent: '#38BDF8',
      label: props.brand || (isDrop ? 'Vigamox' : 'Cipro'),
      badge: isDrop ? '0.5% Rx' : '500mg',
      shape: isDrop ? 'DROPPER' : 'BOX',
    };
  }
  if (haystack.includes('vitamin') || haystack.includes('ocuvite') || haystack.includes('lutein')) {
    return {
      main: '#EA580C',
      dark: '#C2410C',
      light: '#FFF7ED',
      accent: '#FBBF24',
      label: props.brand || 'Vitamin C',
      badge: '1000 IU',
      shape: 'BOTTLE',
    };
  }
  if (haystack.includes('latanoprost') || haystack.includes('timolol') || haystack.includes('glaucoma')) {
    return {
      main: '#0F766E',
      dark: '#115E59',
      light: '#F0FDFA',
      accent: '#2DD4BF',
      label: props.brand || 'Glaucoma',
      badge: 'OPHTH',
      shape: 'DROPPER',
    };
  }
  if (haystack.includes('prednisolone') || haystack.includes('steroid')) {
    return {
      main: '#6D28D9',
      dark: '#4C1D95',
      light: '#F5F3FF',
      accent: '#A78BFA',
      label: props.brand || 'Pred Forte',
      badge: '1% SUSP',
      shape: 'DROPPER',
    };
  }
  if (haystack.includes('omeprazole')) {
    return {
      main: '#0284C7',
      dark: '#075985',
      light: '#F0F9FF',
      accent: '#38BDF8',
      label: props.brand || 'Omeprazole',
      badge: '20mg',
      shape: 'BOX',
    };
  }
  if (haystack.includes('metformin')) {
    return {
      main: '#2563EB',
      dark: '#1E40AF',
      light: '#EFF6FF',
      accent: '#93C5FD',
      label: props.brand || 'Metformin',
      badge: '500mg',
      shape: 'BOX',
    };
  }
  if (haystack.includes('tears') || haystack.includes('hyaluronate') || haystack.includes('systane')) {
    return {
      main: '#0891B2',
      dark: '#155E75',
      light: '#ECFEFF',
      accent: '#22D3EE',
      label: props.brand || 'Tears',
      badge: 'PF 10mL',
      shape: 'DROPPER',
    };
  }
  if (haystack.includes('contact') || haystack.includes('dailies') || props.categoryDomain === 'OPTICAL_CONTACT') {
    return {
      main: '#1D4ED8',
      dark: '#1E3A8A',
      light: '#EFF6FF',
      accent: '#60A5FA',
      label: props.brand || 'Dailies',
      badge: '30 PACK',
      shape: 'BOX',
    };
  }
  return {
    main: '#059669',
    dark: '#065F46',
    light: '#ECFDF5',
    accent: '#34D399',
    label: props.brand || 'Pharmacy',
    badge: 'Rx',
    shape: 'BOX',
  };
}

export const MedicinePackageArt: React.FC<MedicinePackageArtProps> = (props) => {
  const [imgFailed, setImgFailed] = useState(false);

  if (props.imageUrl && !imgFailed) {
    return (
      <div className="h-20 w-full flex items-center justify-center p-1">
        <img
          src={props.imageUrl}
          alt={props.name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="max-h-full max-w-full object-contain rounded"
        />
      </div>
    );
  }

  const pal = resolvePackaging(props);
  const shortLabel = pal.label.length > 11 ? `${pal.label.slice(0, 10)}.` : pal.label;

  if (pal.shape === 'OINTMENT') {
    return (
      <div className="h-20 w-full flex items-center justify-center select-none" aria-hidden="true">
        <svg viewBox="0 0 140 86" className="h-20 w-28 drop-shadow-2xs">
          <ellipse cx="72" cy="70" rx="50" ry="6" fill="#CBD5E1" opacity="0.35" />
          <g transform="translate(14, 24) rotate(-8 56 20)">
            {/* Crimped end */}
            <rect x="0" y="10" width="8" height="24" rx="1" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="0.8" />
            {/* Tube body */}
            <path d="M8,8 L84,12 L84,32 L8,36 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1" />
            {/* Colored label band */}
            <path d="M18,10 L76,12.5 L76,31.5 L18,34 Z" fill={pal.light} stroke={pal.main} strokeWidth="0.8" />
            <path d="M18,10 L76,12.5 L76,17 L18,16 Z" fill={pal.main} />
            <text x="47" y="25.5" textAnchor="middle" fill={pal.dark} fontSize="7" fontWeight="800" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              {shortLabel}
            </text>
            <text x="47" y="32" textAnchor="middle" fill="#64748B" fontSize="5" fontWeight="600" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              EYE OINTMENT
            </text>
            {/* Nozzle + Cap */}
            <polygon points="84,16 95,18 95,26 84,28" fill="#E2E8F0" stroke="#CBD5E1" strokeWidth="0.6" />
            <rect x="95" y="15" width="14" height="14" rx="2" fill={pal.dark} />
          </g>
        </svg>
      </div>
    );
  }

  if (pal.shape === 'DROPPER') {
    return (
      <div className="h-20 w-full flex items-center justify-center select-none" aria-hidden="true">
        <svg viewBox="0 0 140 86" className="h-20 w-28 drop-shadow-2xs">
          <ellipse cx="70" cy="76" rx="48" ry="5" fill="#CBD5E1" opacity="0.35" />
          {/* Carton Box */}
          <g transform="translate(12, 8)">
            <polygon points="0,10 14,3 56,3 42,10" fill={pal.light} stroke={pal.dark} strokeOpacity="0.2" strokeWidth="0.7" />
            <rect x="0" y="10" width="42" height="56" rx="2.5" fill={pal.main} />
            <polygon points="42,10 56,3 56,57 42,66" fill={pal.dark} />
            <rect x="4" y="21" width="34" height="20" rx="2" fill="#FFFFFF" />
            <text x="21" y="30" textAnchor="middle" fill={pal.dark} fontSize="6.8" fontWeight="800" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              {shortLabel}
            </text>
            <text x="21" y="38" textAnchor="middle" fill="#64748B" fontSize="5" fontWeight="600" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              {pal.badge}
            </text>
            <path d="M0 52 Q21 46 42 54 L42 66 L0 66 Z" fill={pal.accent} opacity="0.35" />
          </g>

          {/* Dropper Bottle */}
          <g transform="translate(82, 14)">
            <path d="M13 0 L19 0 L21 12 L11 12 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="0.8" />
            <rect x="9" y="11" width="14" height="10" rx="2" fill={pal.dark} />
            <rect x="4" y="21" width="24" height="40" rx="5" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1" />
            <rect x="5" y="30" width="22" height="22" fill={pal.main} />
            <rect x="7" y="35" width="18" height="11" rx="1.5" fill="#FFFFFF" />
            <text x="16" y="42.5" textAnchor="middle" fill={pal.dark} fontSize="5.2" fontWeight="800" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              DROP
            </text>
          </g>
        </svg>
      </div>
    );
  }

  if (pal.shape === 'BOTTLE') {
    return (
      <div className="h-20 w-full flex items-center justify-center select-none" aria-hidden="true">
        <svg viewBox="0 0 140 86" className="h-20 w-28 drop-shadow-2xs">
          <ellipse cx="70" cy="76" rx="48" ry="5" fill="#CBD5E1" opacity="0.35" />
          <g transform="translate(12, 10)">
            <polygon points="0,10 14,3 60,3 46,10" fill={pal.light} stroke={pal.dark} strokeOpacity="0.2" strokeWidth="0.7" />
            <rect x="0" y="10" width="46" height="54" rx="2.5" fill={pal.main} />
            <polygon points="46,10 60,3 60,55 46,64" fill={pal.dark} />
            <rect x="4" y="20" width="38" height="21" rx="2" fill="#FFFFFF" />
            <text x="23" y="29.5" textAnchor="middle" fill={pal.dark} fontSize="6.8" fontWeight="800" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              {shortLabel}
            </text>
            <text x="23" y="37.5" textAnchor="middle" fill="#64748B" fontSize="5" fontWeight="600" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              {pal.badge}
            </text>
          </g>
          <g transform="translate(82, 14)">
            <rect x="7" y="2" width="20" height="9" rx="2" fill="#F1F5F9" stroke="#CBD5E1" strokeWidth="0.9" />
            <rect x="3" y="12" width="28" height="48" rx="5" fill={pal.dark} />
            <rect x="4" y="22" width="26" height="24" fill="#FFFFFF" />
            <rect x="4" y="22" width="26" height="7" fill={pal.accent} />
            <text x="17" y="39" textAnchor="middle" fill={pal.dark} fontSize="5.4" fontWeight="800" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
              {pal.badge}
            </text>
          </g>
        </svg>
      </div>
    );
  }

  return (
    <div className="h-20 w-full flex items-center justify-center select-none" aria-hidden="true">
      <svg viewBox="0 0 140 86" className="h-20 w-28 drop-shadow-2xs">
        <ellipse cx="70" cy="76" rx="48" ry="5" fill="#CBD5E1" opacity="0.35" />
        <g transform="translate(16, 12)">
          <polygon points="0,11 18,2 104,2 86,11" fill={pal.light} stroke={pal.dark} strokeOpacity="0.22" strokeWidth="0.8" />
          <rect x="0" y="11" width="86" height="50" rx="2.5" fill={pal.main} />
          <polygon points="86,11 104,2 104,50 86,61" fill={pal.dark} />
          <path d="M0 40 Q43 28 86 44 L86 61 L0 61 Z" fill={pal.accent} opacity="0.35" />
          <rect x="8" y="19" width="70" height="21" rx="2.5" fill="#FFFFFF" />
          <text x="43" y="31" textAnchor="middle" fill={pal.dark} fontSize="8.4" fontWeight="800" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
            {shortLabel}
          </text>
          <text x="43" y="37.5" textAnchor="middle" fill="#64748B" fontSize="5.2" fontWeight="600" fontFamily="Plus Jakarta Sans, system-ui, sans-serif">
            {pal.badge}
          </text>
          <rect x="7" y="49" width="20" height="5" rx="1.5" fill="#FFFFFF" fillOpacity="0.88" />
          <rect x="59" y="49" width="20" height="5" rx="1.5" fill="#FFFFFF" fillOpacity="0.35" />
        </g>
      </svg>
    </div>
  );
};
